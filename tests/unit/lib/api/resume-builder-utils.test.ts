// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { buildRoastData, fetchJobContext } from '@/lib/api/resume-builder-utils';

vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    jobApplications: { getById: 'jobApplications:getById' },
  },
}));

describe('buildRoastData', () => {
  const mockRoast = {
    cvContent: 'Full CV text here',
    analysis: {
      sections: [{ name: 'Experience', score: 8, verdict: 'Needs improvement', current: 'Basic list' }],
      quickWins: [{ action: 'Add metrics', after: 'Led team of 5', impact: 'high' }],
      hardTruths: ['Too many buzzwords'],
      atsScore: { score: 72, keywordsFound: ['React'], keywordsMissing: ['AWS'] },
      overallScore: 65,
    },
    targetRole: 'Senior SWE',
  };

  it('should extract sections from analysis', () => {
    const result = buildRoastData(mockRoast);
    expect(result.sections).toEqual(mockRoast.analysis.sections);
  });

  it('should extract quickWins from analysis', () => {
    const result = buildRoastData(mockRoast);
    expect(result.quickWins).toEqual([{ action: 'Add metrics', after: 'Led team of 5', impact: 'high' }]);
  });

  it('should extract hardTruths from analysis', () => {
    const result = buildRoastData(mockRoast);
    expect(result.hardTruths).toEqual(['Too many buzzwords']);
  });

  it('should extract atsScore from analysis', () => {
    const result = buildRoastData(mockRoast);
    expect(result.atsScore).toEqual({ score: 72, keywordsFound: ['React'], keywordsMissing: ['AWS'] });
  });

  it('should extract overallScore from analysis', () => {
    const result = buildRoastData(mockRoast);
    expect(result.overallScore).toBe(65);
  });

  it('should include targetRole when present', () => {
    const result = buildRoastData(mockRoast);
    expect(result.targetRole).toBe('Senior SWE');
  });

  it('should have undefined targetRole when not present', () => {
    const { targetRole: _, ...noRole } = mockRoast;
    const result = buildRoastData(noRole as typeof mockRoast);
    expect(result.targetRole).toBeUndefined();
  });

  it('should not include cvContent in result', () => {
    const result = buildRoastData(mockRoast);
    expect(result).not.toHaveProperty('cvContent');
  });
});

describe('fetchJobContext', () => {
  it('should return undefined when jobApplicationId is undefined', async () => {
    const auth = { convex: { query: vi.fn() }, email: 'test@example.com' };
    const result = await fetchJobContext(auth as never, undefined);
    expect(result).toBeUndefined();
    expect(auth.convex.query).not.toHaveBeenCalled();
  });

  it('should return undefined when jobApplicationId is empty string', async () => {
    const auth = { convex: { query: vi.fn() }, email: 'test@example.com' };
    const result = await fetchJobContext(auth as never, '');
    expect(result).toBeUndefined();
  });

  it('should return undefined when job not found', async () => {
    const auth = { convex: { query: vi.fn().mockResolvedValue(null) }, email: 'test@example.com' };
    const result = await fetchJobContext(auth as never, 'app_123');
    expect(result).toBeUndefined();
    expect(auth.convex.query).toHaveBeenCalled();
  });

  it('should return job context when job found', async () => {
    const mockJob = { company: 'Google', role: 'SWE', jobDescription: 'Build APIs' };
    const auth = { convex: { query: vi.fn().mockResolvedValue(mockJob) }, email: 'test@example.com' };
    const result = await fetchJobContext(auth as never, 'app_123');
    expect(result).toEqual({ company: 'Google', role: 'SWE', jobDescription: 'Build APIs' });
  });

  it('should omit jobDescription when not present in job', async () => {
    const mockJob = { company: 'Meta', role: 'PM', jobDescription: undefined };
    const auth = { convex: { query: vi.fn().mockResolvedValue(mockJob) }, email: 'test@example.com' };
    const result = await fetchJobContext(auth as never, 'app_456');
    expect(result).toEqual({ company: 'Meta', role: 'PM' });
    expect(result).not.toHaveProperty('jobDescription');
  });

  it('should omit jobDescription when empty string', async () => {
    const mockJob = { company: 'Meta', role: 'PM', jobDescription: '' };
    const auth = { convex: { query: vi.fn().mockResolvedValue(mockJob) }, email: 'test@example.com' };
    const result = await fetchJobContext(auth as never, 'app_456');
    expect(result).not.toHaveProperty('jobDescription');
  });
});
