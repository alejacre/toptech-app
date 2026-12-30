// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAiDisabled } from '@/lib/ai/kill-switch';

describe('isAiDisabled', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['true', 'TRUE', ' True ', '1', 'yes', 'YES', 'on', ' On\n'])('disables AI for %j', (value) => {
    vi.stubEnv('AI_DISABLED', value);
    expect(isAiDisabled()).toBe(true);
  });

  it.each(['', 'false', '0', 'no', 'off', 'disabled', 'tru'])('leaves AI on for %j', (value) => {
    vi.stubEnv('AI_DISABLED', value);
    expect(isAiDisabled()).toBe(false);
  });

  it('leaves AI on when unset', () => {
    vi.stubEnv('AI_DISABLED', undefined);
    expect(isAiDisabled()).toBe(false);
  });
});
