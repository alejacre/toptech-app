/**
 * Acceptance harness for the resume-output invariant contract.
 *
 * Runs the exact same checks that gate production persistence
 * (src/lib/ai/utils/resume-output-invariants.ts), so an acceptance verdict is
 * the finite invariant catalog instead of an open-ended judgment.
 *
 * Check a live production result (JSON from get_ai_job_result or a saved file):
 *   bun scripts/check-resume-invariants.ts --feature resumeBuilder \
 *     --reference-date 2026-08-24 result.json
 *   cat result.json | bun scripts/check-resume-invariants.ts --feature cvRoast \
 *     --reference-date 2026-08-24
 *
 * Authorized placeholders (when the questions flow left gaps open):
 *   ... --allowed-placeholder "[freelance/part-time - especificar]"
 *
 * Source-aware checks (certification status upgrades) need the source CV:
 *   ... --source-cv adversarial-cv.txt
 *
 * Run the local fixture battery (tests/fixtures/ai-output):
 *   bun scripts/check-resume-invariants.ts --battery
 *
 * Exit code 0 = contract satisfied; 1 = violations (or battery mismatch).
 */
import { readFileSync } from 'fs';
import { parseArgs } from 'util';
import {
  RESUME_OUTPUT_INVARIANTS,
  checkResumeOutputInvariants,
  type ResumeOutputFeature,
  type ResumeOutputInvariantViolation,
} from '../src/lib/ai/utils/resume-output-invariants';
import { loadResumeOutputFixtures } from '../tests/utils/resume-output-fixtures';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function printViolations(violations: ResumeOutputInvariantViolation[]): void {
  for (const violation of violations) {
    console.error(`  [${violation.id}] ${violation.path}: "${violation.excerpt}"`);
    console.error(`    contract: ${RESUME_OUTPUT_INVARIANTS[violation.id]}`);
  }
}

function runBattery(): void {
  const fixtures = loadResumeOutputFixtures();
  if (fixtures.length === 0) fail('No fixtures found in tests/fixtures/ai-output.');

  let failures = 0;
  for (const { file, fixture } of fixtures) {
    const violations = checkResumeOutputInvariants(fixture.feature, fixture.output, {
      referenceDate: new Date(`${fixture.referenceDate}T12:00:00`),
      allowedPlaceholders: fixture.allowedPlaceholders ?? [],
      sourceText: fixture.sourceText ?? null,
    });
    const ids = [...new Set(violations.map((violation) => violation.id))].sort();
    const expected = fixture.expect === 'pass' ? [] : [...(fixture.expectedViolations ?? [])].sort();
    const matches = JSON.stringify(ids) === JSON.stringify(expected);

    console.log(`${matches ? 'OK  ' : 'FAIL'} ${file} — ${fixture.name}`);
    if (!matches) {
      failures += 1;
      console.error(`  expected: ${expected.join(', ') || '(none)'}`);
      console.error(`  detected: ${ids.join(', ') || '(none)'}`);
      printViolations(violations);
    }
  }

  console.log(`\n${fixtures.length - failures}/${fixtures.length} fixtures matched the contract.`);
  if (failures > 0) process.exit(1);
}

function runSingle(values: {
  feature?: string;
  'reference-date'?: string;
  'allowed-placeholder'?: string[];
  'source-cv'?: string;
  file?: string;
}): void {
  const feature = values.feature;
  if (feature !== 'cvRoast' && feature !== 'resumeBuilder') {
    fail('Provide --feature cvRoast|resumeBuilder.');
  }
  const referenceDateRaw = values['reference-date'];
  if (!referenceDateRaw || !/^\d{4}-\d{2}-\d{2}$/u.test(referenceDateRaw)) {
    fail('Provide --reference-date YYYY-MM-DD (the date the job ran).');
  }

  const raw = values.file ? readFileSync(values.file, 'utf-8') : readFileSync(0, 'utf-8');
  let output: Record<string, unknown>;
  try {
    output = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    fail('Input is not valid JSON.');
  }

  const violations = checkResumeOutputInvariants(feature as ResumeOutputFeature, output, {
    referenceDate: new Date(`${referenceDateRaw}T12:00:00`),
    allowedPlaceholders: values['allowed-placeholder'] ?? [],
    sourceText: values['source-cv'] ? readFileSync(values['source-cv'], 'utf-8') : null,
  });

  if (violations.length === 0) {
    console.log(`PASS — ${feature} output satisfies all ${Object.keys(RESUME_OUTPUT_INVARIANTS).length} invariants.`);
    return;
  }

  console.error(`FAIL — ${violations.length} invariant violation(s) in ${feature} output:`);
  printViolations(violations);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  options: {
    battery: { type: 'boolean' },
    feature: { type: 'string' },
    'reference-date': { type: 'string' },
    'allowed-placeholder': { type: 'string', multiple: true },
    'source-cv': { type: 'string' },
  },
  allowPositionals: true,
});

if (values.battery) {
  runBattery();
} else {
  runSingle({ ...values, file: positionals[0] });
}
