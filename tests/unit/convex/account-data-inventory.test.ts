// @vitest-environment node
import { describe, expect, it } from 'vitest';
import schema from '../../../convex/schema';
import { ACCOUNT_DATA_POLICY, ACCOUNT_TABLES, policyFor, type AccountTable } from '../../../convex/lib/accountData';

/**
 * Guard for GDPR erasure and export: every table, every field that can hold a
 * user ID or an email, and every storage field must be handled by the account
 * data inventory. A new table or field fails here until its delete/export
 * behaviour is decided in convex/lib/accountData.ts.
 */

type FieldJson = { type: string; tableName?: string; value?: unknown };
type ObjectJson = { type: 'object'; value: Record<string, { fieldType: FieldJson; optional: boolean }> };

const tables = (
  schema as unknown as {
    tables: Record<
      string,
      { validator: { json: ObjectJson }; indexes: { indexDescriptor: string; fields: string[] }[] }
    >;
  }
).tables;

function references(fieldType: FieldJson, tableName: string): boolean {
  if (fieldType.type === 'id') return fieldType.tableName === tableName;
  if (fieldType.type === 'array') return references(fieldType.value as FieldJson, tableName);
  if (fieldType.type === 'union')
    return (fieldType.value as FieldJson[]).some((member) => references(member, tableName));
  return false;
}

function fieldsOf(table: string) {
  return Object.entries(tables[table].validator.json.value);
}

function userFields(table: string): string[] {
  return fieldsOf(table)
    .filter(([name, { fieldType }]) => references(fieldType, 'users') || /^(email|identifier)$|Email$/.test(name))
    .map(([name]) => name);
}

function storageFields(table: string): string[] {
  return fieldsOf(table)
    .filter(([, { fieldType }]) => references(fieldType, '_storage'))
    .map(([name]) => name);
}

/** Tables whose rows are erased with the account, paired with their erase policy. */
const erasedTables = Object.keys(tables).flatMap((table) => {
  const policy = policyFor(table as AccountTable);
  return policy.kind === 'erase' ? [[table, policy] as const] : [];
});

describe('account data inventory', () => {
  it('gives every classified table a persisted traversal ordinal', () => {
    expect(ACCOUNT_TABLES.filter((table) => table !== null).sort()).toEqual(Object.keys(ACCOUNT_DATA_POLICY).sort());
  });

  it('lists every schema table', () => {
    expect(Object.keys(ACCOUNT_DATA_POLICY).sort()).toEqual(Object.keys(tables).sort());
  });

  it.each(Object.keys(tables))('%s: every user ID or email field is erased or explicitly retained', (table) => {
    const policy = policyFor(table as AccountTable);
    const handled = new Set<string>([
      ...(policy.kind === 'erase' ? policy.sources.map((source) => source.field) : []),
      ...(policy.kind === 'erase' || policy.kind === 'retain' ? Object.keys(policy.retainedRefs ?? {}) : []),
      ...(policy.kind === 'erase' ? (policy.emailOnOwnRow ?? []) : []),
    ]);
    const isUsersRow = table === 'users';
    const isCascade = policy.kind === 'cascade';
    const unhandled = userFields(table).filter((field) => !handled.has(field));
    expect(isUsersRow || isCascade ? [] : unhandled).toEqual([]);
  });

  it('has erased tables to check', () => {
    expect(erasedTables.length).toBeGreaterThan(0);
  });

  it.each(erasedTables)('%s: storage fields of erased rows are deleted with them', (table, policy) => {
    expect([...(policy.storageFields ?? [])].sort()).toEqual(storageFields(table).sort());
  });

  // The users row is erased last by id and has no lookup sources of its own.
  it.each(erasedTables.filter(([table]) => table !== 'users'))(
    '%s: sources use an existing index on the matched field',
    (table, policy) => {
      expect(policy.sources.length, `${table} erase sources`).toBeGreaterThan(0);
      for (const source of policy.sources) {
        const calls: { index: string; field: string }[] = [];
        const fakeDb = {
          query: () => ({
            withIndex: (index: string, build: (q: { eq: (field: string) => unknown }) => unknown) => {
              build({ eq: (field: string) => calls.push({ index, field }) });
              return { filter: () => ({}) };
            },
          }),
        };
        source.find(fakeDb as never, 'key', 'user' as never);
        const [call] = calls;
        const index = tables[table].indexes.find((entry) => entry.indexDescriptor === call.index);
        expect(index?.fields[0], `${table}.${call.index}`).toBe(source.field);
        expect(call.field).toBe(source.field);
      }
    },
  );

  it('documents why kept or unrelated tables are not erased', () => {
    for (const table of Object.keys(tables)) {
      const policy = policyFor(table as AccountTable);
      if (policy.kind === 'erase') continue;
      expect(policy.reason.length, table).toBeGreaterThan(10);
    }
  });
});
