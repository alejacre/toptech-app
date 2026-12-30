// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  JOB_STATUSES,
  PIPELINE_STATUSES,
  STATUS_BADGE_COLORS,
  STATUS_BADGE_COLORS_WITH_BORDER,
  normalizeJobStatus,
  type JobStatus,
} from '@/lib/types/job-tracker';

// These maps drive the list badges and detail sheets; a status missing from
// either of them renders an unstyled/broken badge, so every status must be covered.
const ALL: JobStatus[] = ['wishlist', 'saved', 'preparing', 'applied', 'interview', 'interviewing', 'offer', 'closed'];

describe('job-tracker status maps', () => {
  it('every status has badge and bordered-badge colors', () => {
    for (const status of ALL) {
      expect(STATUS_BADGE_COLORS[status]).toBeTruthy();
      expect(STATUS_BADGE_COLORS_WITH_BORDER[status]).toBeTruthy();
    }
  });

  it('pipeline statuses exclude the terminal closed state', () => {
    expect(PIPELINE_STATUSES).not.toContain('closed');
    for (const status of PIPELINE_STATUSES) {
      expect(JOB_STATUSES).toContain(status);
    }
  });

  it('shows wishlist as saved: a five-step pipeline with no wishlist option', () => {
    expect(PIPELINE_STATUSES).toEqual(['saved', 'preparing', 'applied', 'interviewing', 'offer']);
    expect(JOB_STATUSES).not.toContain('wishlist');
    expect(normalizeJobStatus('wishlist')).toBe('saved');
    expect(normalizeJobStatus('applied')).toBe('applied');
  });

  it('shows the legacy "interview" status as interviewing, so it lands in the pipeline', () => {
    expect(normalizeJobStatus('interview')).toBe('interviewing');
    expect(PIPELINE_STATUSES).toContain(normalizeJobStatus('interview'));
  });
});
