// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { makeConvexTest, seedSignedInUser } from '../_convex-test-setup';

type PdfReservation = FunctionReturnType<typeof api.aiUsageReservations.reservePdfRender>;

/** Asserts a PDF render was reserved and returns its id. */
function reservedPdfId(reservation: PdfReservation, what = 'a PDF reservation') {
  expect(reservation.status, what).toBe('reserved');
  if (reservation.status !== 'reserved') throw new Error(`Expected ${what}`);
  return reservation.reservationId;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('aiUsageReservations', () => {
  it('allows only one reservation for a free plan final slot', async () => {
    const { asUser } = await seedSignedInUser(makeConvexTest());

    const first = await asUser.mutation(api.aiUsageReservations.reserve, { feature: 'salary' });
    expect(first.reservationId).toBeTruthy();
    expect(first.modelTier).toBe('haiku');

    await expect(asUser.mutation(api.aiUsageReservations.reserve, { feature: 'salary' })).rejects.toThrow(/límite/);
  });

  it('refuses to reserve the minutes-metered mock interview, which no AI call spends as a use', async () => {
    const { asUser } = await seedSignedInUser(makeConvexTest());
    await expect(asUser.mutation(api.aiUsageReservations.reserve, { feature: 'mockInterview' })).rejects.toThrow(
      /No AI call spends a use of mockInterview/,
    );
  });

  it('releases a reservation so the slot can be reserved again', async () => {
    const { asUser } = await seedSignedInUser(makeConvexTest());
    const first = await asUser.mutation(api.aiUsageReservations.reserve, { feature: 'salary' });

    await asUser.mutation(api.aiUsageReservations.release, { reservationId: first.reservationId! });
    const second = await asUser.mutation(api.aiUsageReservations.reserve, { feature: 'salary' });

    expect(second.reservationId).toBeTruthy();
    expect(second.reservationId).not.toBe(first.reservationId);
  });

  it('ignores expired reservations when checking availability', async () => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);
    await t.run((ctx) =>
      ctx.db.insert('aiUsageReservations', {
        userId,
        feature: 'salary',
        createdAt: Date.now() - 10_000,
        expiresAt: Date.now() - 1,
      }),
    );

    const reservation = await asUser.mutation(api.aiUsageReservations.reserve, { feature: 'salary' });
    expect(reservation.reservationId).toBeTruthy();
  });

  it('serializes concurrent PDF reservations so only one render starts for the same user', async () => {
    const { asUser } = await seedSignedInUser(makeConvexTest());

    const results = await Promise.all([
      asUser.mutation(api.aiUsageReservations.reservePdfRender, {}),
      asUser.mutation(api.aiUsageReservations.reservePdfRender, {}),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['denied', 'reserved']);
  });

  it('keeps PDF concurrency isolated between authenticated users', async () => {
    const t = makeConvexTest();
    const firstUser = await seedSignedInUser(t, { email: 'first-pdf-user@test.com' });
    const secondUser = await seedSignedInUser(t, { email: 'second-pdf-user@test.com' });

    const [first, second] = await Promise.all([
      firstUser.asUser.mutation(api.aiUsageReservations.reservePdfRender, {}),
      secondUser.asUser.mutation(api.aiUsageReservations.reservePdfRender, {}),
    ]);

    expect(first.status).toBe('reserved');
    expect(second.status).toBe('reserved');
  });

  it('releases a PDF reservation so the same user can render again immediately', async () => {
    const { asUser } = await seedSignedInUser(makeConvexTest());
    const first = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    await asUser.mutation(api.aiUsageReservations.releasePdfRender, { reservationId: reservedPdfId(first) });
    const second = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});

    expect(second.status).toBe('reserved');
  });

  // The one-at-a-time PDF lock is released only by releasePdfRender, after the render.
  it('does not let the AI release free a PDF render lock', async () => {
    const { asUser } = await seedSignedInUser(makeConvexTest());
    const first = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    await asUser.mutation(api.aiUsageReservations.release, { reservationId: reservedPdfId(first) });

    const second = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    expect(second.status).toBe('denied');
  });

  it('self-heals an abandoned PDF reservation after its TTL and remains cleanup-compatible', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 31, 12, 0, 0));
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    const first = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    expect(first.status).toBe('reserved');

    vi.advanceTimersByTime(2 * 60 * 1000 + 1);
    const recovered = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    expect(recovered.status).toBe('reserved');

    const cleanup = await t.mutation(internal.aiUsageReservations.cleanupExpired, {});
    expect(cleanup.deleted).toBe(1);
  });

  it('caps successful PDF render starts at 12 per user per fixed hour and resets in the next window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 31, 12, 0, 0));
    const { asUser } = await seedSignedInUser(makeConvexTest());

    for (let attempt = 0; attempt < 12; attempt++) {
      const reservation = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
      await asUser.mutation(api.aiUsageReservations.releasePdfRender, {
        reservationId: reservedPdfId(reservation, `reservation ${attempt + 1}`),
      });
    }

    const denied = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    expect(denied).toEqual({ status: 'denied', retryAt: Date.UTC(2026, 7, 31, 13, 0, 0) });

    vi.advanceTimersByTime(60 * 60 * 1000 + 1);
    const nextWindow = await asUser.mutation(api.aiUsageReservations.reservePdfRender, {});
    expect(nextWindow.status).toBe('reserved');
  });
});
