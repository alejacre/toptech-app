// @vitest-environment node
import { readdirSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

// B2B authorization derives the caller, its role and consent on the server.
// A public B2B function that accepted any of them as an argument would let the
// client claim its own authority, so this pins the argument names of every
// public query, mutation and action in the tenant modules.

const CONVEX_DIR = resolve(process.cwd(), 'convex');
const B2B_MODULES = readdirSync(CONVEX_DIR)
  .filter(
    (file) => /^(organization|cohort)[A-Za-z]*\.ts$/.test(file) || file === 'b2bMcp.ts' || file === 'milestones.ts',
  )
  .sort();

const FORBIDDEN_ARG = /^(userId|callerUserId|role|organizationRole|readerRole|consent[A-Za-z]*)$/;

// `<module>.<function>.<arg>` -> why the name is not a caller claim.
const ALLOWED: Record<string, string> = {
  'organizationMemberships.invite.role': 'role being granted to the invited address; the caller must be org_admin',
  'organizationMemberships.updateRole.role': "new role of the target membership; the caller's role is derived",
};

type ExportedArgs = { type: string; value?: Record<string, { fieldType: ExportedArgs }> | ExportedArgs[] };

function argNames(node: ExportedArgs, prefix = ''): string[] {
  if (node.type === 'object' && node.value && !Array.isArray(node.value)) {
    return Object.entries(node.value).flatMap(([key, field]) => [
      prefix + key,
      ...argNames(field.fieldType, `${prefix}${key}.`),
    ]);
  }
  if (node.type === 'union' && Array.isArray(node.value)) return node.value.flatMap((m) => argNames(m, prefix));
  if (node.type === 'array' && node.value && !Array.isArray(node.value)) return argNames(node.value as never, prefix);
  return [];
}

type RegisteredFunction = { isPublic?: boolean; exportArgs?: () => string };

async function publicFunctionsOf(file: string): Promise<Array<[string, RegisteredFunction]>> {
  const mod = (await import(resolve(CONVEX_DIR, file))) as Record<string, unknown>;
  return Object.entries(mod).filter(
    (entry): entry is [string, RegisteredFunction] =>
      typeof entry[1] === 'function' &&
      typeof (entry[1] as RegisteredFunction).exportArgs === 'function' &&
      (entry[1] as RegisteredFunction).isPublic === true,
  );
}

function clientIdentityArgs(moduleName: string, functions: Array<[string, RegisteredFunction]>): string[] {
  return functions.flatMap(([name, fn]) =>
    argNames(JSON.parse(fn.exportArgs!()) as ExportedArgs)
      .filter((arg) => FORBIDDEN_ARG.test(arg.split('.').pop() ?? arg))
      .map((arg) => `${moduleName}.${name}.${arg}`)
      .filter((key) => !ALLOWED[key]),
  );
}

// Imports every B2B module: slow under load, so a longer timeout than the 10 s default.
describe('B2B public functions accept no client identity', { timeout: 60_000 }, () => {
  it('finds the tenant modules and their public functions', async () => {
    expect(B2B_MODULES).toEqual(expect.arrayContaining(['organizations.ts', 'cohorts.ts', 'b2bMcp.ts']));
    for (const file of ['organizations.ts', 'organizationMemberships.ts', 'cohorts.ts', 'b2bMcp.ts']) {
      expect((await publicFunctionsOf(file)).length, file).toBeGreaterThan(0);
    }
  });

  it.each(B2B_MODULES)('%s', async (file) => {
    const functions = await publicFunctionsOf(file);
    expect(clientIdentityArgs(file.replace(/\.ts$/, ''), functions)).toEqual([]);
  });

  it('keeps every allowlist entry live', async () => {
    for (const key of Object.keys(ALLOWED)) {
      const [moduleName, fnName, arg] = key.split('.');
      const mod = (await import(resolve(CONVEX_DIR, `${moduleName}.ts`))) as Record<string, RegisteredFunction>;
      const fn = mod[fnName];
      expect(fn?.isPublic, key).toBe(true);
      expect(argNames(JSON.parse(fn.exportArgs!()) as ExportedArgs), key).toContain(arg);
    }
  });
});
