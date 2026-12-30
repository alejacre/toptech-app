interface RetryOptions {
  maxRetries?: number;
  baseDelay?: number;
  retryableStatuses?: number[];
  timeoutMs?: number;
}

const DEFAULT_RETRYABLE_STATUSES = [502, 503, 504];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch with backoff retries on network errors, 502/503/504 and its own
 * timeout. Only for requests that are safe to repeat (today the profile photo
 * upload: a duplicate blob is purged unreferenced). Never for a call that
 * creates an aiJob: the server may have created it, and spent a use, before
 * the response was lost; the job lifecycle finds it again instead.
 */
export async function fetchWithRetry(
  url: string,
  options: RequestInit,
  retryOptions: RetryOptions = {},
): Promise<Response> {
  const {
    maxRetries = 2,
    baseDelay = 1000,
    retryableStatuses = DEFAULT_RETRYABLE_STATUSES,
    timeoutMs = 120_000,
  } = retryOptions;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      // Check if we should retry based on status code
      const isRetryableStatus = retryableStatuses.includes(response.status);
      const hasRetriesLeft = attempt < maxRetries;

      if (isRetryableStatus && hasRetriesLeft) {
        await delay(baseDelay * (attempt + 1));
        continue;
      }

      return response;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      const hasRetriesLeft = attempt < maxRetries;
      if (hasRetriesLeft) {
        await delay(baseDelay * (attempt + 1));
        continue;
      }
    }
  }

  throw lastError ?? new Error('Request failed after retries');
}
