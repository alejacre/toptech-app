// @vitest-environment node
import { describe, expect, it } from 'vitest';
import schema from '../../../convex/schema';
import { policyFor, type AccountTable } from '../../../convex/lib/accountData';
import {
  COUNTED_TABLES,
  PREP_TABLES,
  STORAGE_TABLES,
  TABLES,
  countKey,
  factsOf,
  storageIdsIn,
} from '../../../convex/lib/tables';
import type { TableNames } from '../../../convex/_generated/dataModel';

/**
 * The table registry (`convex/lib/tables.ts`) against the schema and the
 * account data policy, field by field: a new table, storage field or job link
 * fails here until its lifecycle is declared, so the orphan purge cannot miss a
 * referenced blob and the prep checklist cannot miss a linked tool.
 */

type FieldJson = { type: string; tableName?: string; value?: unknown };
type TableJson = {
  validator: { json: { value: Record<string, { fieldType: FieldJson }> } };
  indexes: { indexDescriptor: string; fields: string[] }[];
};
const tables = (schema as unknown as { tables: Record<string, TableJson> }).tables;
const tableNames = Object.keys(tables) as TableNames[];

/** Tables erased with the account, with their policy. */
const erasedTables = tableNames.flatMap((table) => {
  const policy = policyFor(table as AccountTable);
  return policy.kind === 'erase' ? [[table, policy] as const] : [];
});

function references(fieldType: FieldJson, target: string): boolean {
  if (fieldType.type === 'id') return fieldType.tableName === target;
  if (fieldType.type === 'array') return references(fieldType.value as FieldJson, target);
  if (fieldType.type === 'union') return (fieldType.value as FieldJson[]).some((m) => references(m, target));
  return false;
}

function fieldsReferencing(table: string, target: string): string[] {
  return Object.entries(tables[table].validator.json.value)
    .filter(([, { fieldType }]) => references(fieldType, target))
    .map(([name]) => name)
    .sort();
}

describe('table registry', () => {
  it('declares every schema table', () => {
    expect(Object.keys(TABLES).sort()).toEqual([...tableNames].sort());
  });

  it.each(tableNames)('%s: declares exactly the storage fields the schema has', (table) => {
    expect([...(factsOf(table).storageFields ?? [])].sort()).toEqual(fieldsReferencing(table, '_storage'));
  });

  it.each(erasedTables)('%s: storage fields and batch size match the account data policy', (table, policy) => {
    expect([...(factsOf(table).storageFields ?? [])].sort()).toEqual([...(policy.storageFields ?? [])].sort());
    expect(factsOf(table).batchSize).toBe(policy.batchSize);
  });

  it.each(tableNames)('%s: declares a job application link when the schema has one', (table) => {
    const linked = fieldsReferencing(table, 'jobApplications');
    expect(linked.filter((field) => field !== 'jobApplicationId')).toEqual([]);
    expect(factsOf(table).jobApplicationLink !== undefined).toBe(linked.includes('jobApplicationId'));
  });

  it('reads every storage field of a row, single ids and arrays', () => {
    for (const table of STORAGE_TABLES) {
      const fields = factsOf(table).storageFields ?? [];
      const row = Object.fromEntries(fields.map((field, i) => [field, i % 2 ? [`${field}-a`, `${field}-b`] : field]));
      const expected = fields.flatMap((field, i) => (i % 2 ? [`${field}-a`, `${field}-b`] : [field]));
      expect(storageIdsIn(table, row), table).toEqual(expected);
    }
    expect(storageIdsIn('aiJobs', { imageStorageIds: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(storageIdsIn('users', {})).toEqual([]);
  });

  it('only counts per user the tables whose rows have an owner', () => {
    const perUserTables = COUNTED_TABLES.filter((table) => factsOf(table).counted?.scope === 'perUser');
    expect(perUserTables.length).toBeGreaterThan(0);
    for (const table of perUserTables) expect(fieldsReferencing(table, 'users'), table).toContain('userId');
  });

  it('scans prep tables through their by_user index', () => {
    for (const table of PREP_TABLES) {
      const index = tables[table].indexes.find((entry) => entry.indexDescriptor === 'by_user');
      expect(index?.fields[0], table).toBe('userId');
    }
  });

  it('builds the counter keys the admin dashboards read', () => {
    expect(countKey('cvRoasts')).toBe('cvRoasts');
    expect(countKey('cvRoasts', 'user_1')).toBe('cvRoasts:user:user_1');
  });
});
