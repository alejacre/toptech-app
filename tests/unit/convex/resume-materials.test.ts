// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';
import { RESUME_MATERIAL_LIMITS as L } from '../../../convex/lib/resumeDocumentValidators';

async function seed() {
  const t = makeConvexTest();
  const { a, b } = await t.run(async (ctx) => ({
    a: await ctx.db.insert('users', { email: 'a@example.com' }),
    b: await ctx.db.insert('users', { email: 'b@example.com' }),
  }));
  return { t, userA: t.withIdentity({ subject: a as string }), userB: t.withIdentity({ subject: b as string }) };
}

describe('resumeMaterials', () => {
  it('stores text for its owner only and lists it without the full text', async () => {
    const { userA, userB } = await seed();
    const text = '# BiciMAD\nModelo en Python que usaron 30 compañeros.';
    const id = await userA.mutation(api.resumeMaterials.add, { title: '  README del TFG.md ', format: 'md', text });
    const mine = await userA.query(api.resumeMaterials.listMine, {});
    expect(mine).toEqual([
      expect.objectContaining({
        id,
        title: 'README del TFG.md',
        format: 'md',
        chars: text.length,
        preview: expect.stringContaining('BiciMAD'),
      }),
    ]);
    expect(mine[0]).not.toHaveProperty('text');
    expect(await userB.query(api.resumeMaterials.listMine, {})).toEqual([]);
    expect((await userA.query(api.resumeMaterials.textsForAssist, {})).map((m) => m.text)).toEqual([text]);
    expect(await userB.query(api.resumeMaterials.textsForAssist, {})).toEqual([]);
  });

  it('refuses empty, oversized and over-quota material', async () => {
    const { userA } = await seed();
    await expect(userA.mutation(api.resumeMaterials.add, { title: 'x', format: 'txt', text: '   ' })).rejects.toThrow(
      /empty/i,
    );
    await expect(
      userA.mutation(api.resumeMaterials.add, { title: 'x', format: 'txt', text: 'a'.repeat(L.chars + 1) }),
    ).rejects.toThrow(/too long/i);
    for (let i = 0; i < 5; i++) {
      await userA.mutation(api.resumeMaterials.add, { title: `doc ${i}`, format: 'txt', text: 'b'.repeat(L.chars) });
    }
    await expect(
      userA.mutation(api.resumeMaterials.add, { title: 'more', format: 'txt', text: 'c'.repeat(100) }),
    ).rejects.toThrow(/limit/i);
  });

  it('keeps the same document once when it is added again', async () => {
    const { userA } = await seed();
    const first = await userA.mutation(api.resumeMaterials.add, { title: 'TFG.pdf', format: 'pdf', text: 'Proyecto' });
    const again = await userA.mutation(api.resumeMaterials.add, { title: 'TFG.pdf', format: 'pdf', text: 'Proyecto' });
    expect(again).toBe(first);
    expect(await userA.query(api.resumeMaterials.listMine, {})).toHaveLength(1);
  });

  it('lets only the owner remove an item', async () => {
    const { userA, userB } = await seed();
    const id = await userA.mutation(api.resumeMaterials.add, {
      title: 'Notas',
      format: 'note',
      text: 'Lideré 3 proyectos',
    });
    await expect(userB.mutation(api.resumeMaterials.remove, { id })).rejects.toThrow(/not found/i);
    await userA.mutation(api.resumeMaterials.remove, { id });
    expect(await userA.query(api.resumeMaterials.listMine, {})).toEqual([]);
  });
});
