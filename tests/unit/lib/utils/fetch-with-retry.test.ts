// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchWithRetry } from '@/lib/utils/fetch-with-retry';

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function response(status: number): Response {
  return new Response(null, { status });
}

describe('fetchWithRetry', () => {
  it('returns the response on first success without retrying', async () => {
    mockFetch.mockResolvedValueOnce(response(200));

    const res = await fetchWithRetry('https://api.test/x', {}, { baseDelay: 0 });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('retries retryable statuses (503) and returns the eventual success', async () => {
    mockFetch.mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200));

    const res = await fetchWithRetry('https://api.test/x', {}, { baseDelay: 0 });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-retryable statuses (400)  -  client errors are final', async () => {
    mockFetch.mockResolvedValueOnce(response(400));

    const res = await fetchWithRetry('https://api.test/x', {}, { baseDelay: 0 });

    expect(res.status).toBe(400);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('returns the last retryable response when retries are exhausted', async () => {
    mockFetch.mockResolvedValue(response(503));

    const res = await fetchWithRetry('https://api.test/x', {}, { maxRetries: 2, baseDelay: 0 });

    // After maxRetries the 503 is returned to the caller instead of looping forever
    expect(res.status).toBe(503);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('retries network errors and throws the last one when exhausted', async () => {
    mockFetch.mockRejectedValue(new Error('ECONNRESET'));

    await expect(fetchWithRetry('https://api.test/x', {}, { maxRetries: 1, baseDelay: 0 })).rejects.toThrow(
      'ECONNRESET',
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('recovers from a network error on a later attempt', async () => {
    mockFetch.mockRejectedValueOnce(new Error('ECONNRESET')).mockResolvedValueOnce(response(200));

    const res = await fetchWithRetry('https://api.test/x', {}, { baseDelay: 0 });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('honors custom retryableStatuses', async () => {
    mockFetch.mockResolvedValueOnce(response(429)).mockResolvedValueOnce(response(200));

    const res = await fetchWithRetry('https://api.test/x', {}, { baseDelay: 0, retryableStatuses: [429] });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
