import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import type { ResumeOutputFeature, ResumeOutputInvariantId } from '@/lib/ai/utils/resume-output-invariants';

/**
 * Captured output battery for the resume-output invariant contract.
 *
 * Each fixture is a persisted-shape CV Roast or Resume Builder result:
 * `expect: "violations"` fixtures reproduce defects observed in production
 * acceptance and must keep being detected; `expect: "pass"` fixtures pin
 * legitimate edge content that must never trip the gate. New acceptance
 * findings land here first, as a new fixture, before any sanitizer fix.
 */
export interface ResumeOutputFixture {
  feature: ResumeOutputFeature;
  name: string;
  referenceDate: string;
  allowedPlaceholders?: string[];
  /** Source material (original CV + confirmed facts) for source-aware invariants. */
  sourceText?: string;
  expect: 'pass' | 'violations';
  expectedViolations?: ResumeOutputInvariantId[];
  output: Record<string, unknown>;
}

const RESUME_OUTPUT_FIXTURES_DIR = path.join(process.cwd(), 'tests', 'fixtures', 'ai-output');

export function loadResumeOutputFixtures(): Array<{ file: string; fixture: ResumeOutputFixture }> {
  return readdirSync(RESUME_OUTPUT_FIXTURES_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ({
      file,
      fixture: JSON.parse(readFileSync(path.join(RESUME_OUTPUT_FIXTURES_DIR, file), 'utf-8')) as ResumeOutputFixture,
    }));
}
