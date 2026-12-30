// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The ADR index in docs/decisions/README.md lists every record with the status its own file declares. */

const DIR = join(resolve(__dirname, '../../..'), 'docs/decisions');
const RECORDS = readdirSync(DIR).filter((f) => /^\d{4}-.+\.md$/.test(f) && !f.startsWith('0000-'));
const INDEX = new Map(
  [...readFileSync(join(DIR, 'README.md'), 'utf8').matchAll(/^\|\s*\[\d{4}\]\(([^)]+)\)\s*\|\s*(\w+)\s*\|/gm)].map(
    ([, file, status]) => [file, status],
  ),
);

/** The first word of the record's `- Status:` line (`Accepted (amended …)` is `Accepted`). */
function fileStatus(file: string): string | undefined {
  return /^- Status:\s*(\w+)/m.exec(readFileSync(join(DIR, file), 'utf8'))?.[1];
}

describe('ADR index', () => {
  it('lists every decision record and nothing else', () => {
    expect([...INDEX.keys()].sort()).toEqual([...RECORDS].sort());
  });

  it('shows the status each record declares', () => {
    const mismatched = RECORDS.filter((file) => INDEX.get(file) !== fileStatus(file)).map(
      (file) => `${file}: index ${INDEX.get(file)}, file ${fileStatus(file)}`,
    );
    expect(mismatched).toEqual([]);
  });
});
