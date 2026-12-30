/**
 * Validate an AI payload against the Convex validator its save mutation uses.
 *
 * Nine of the thirteen LLM calls have no semantic output gate, but all of them
 * end at a strict `v.object`. Convex rejects an extra key and rejects `null`
 * where an optional is declared, so a payload that satisfies the model call and
 * fails here means the job reports success and the user still loses their
 * analysis.
 *
 * Used in two places, deliberately the same code: the A/B harness scores
 * candidate models against it, and `executeAiCall` runs it before returning, so a
 * payload that would not save re-enters the correction loop instead of dying at
 * the save mutation. Grammar-constrained sampling used to make that unlikely on
 * Anthropic; OpenAI has no equivalent we can use, so this check replaces it.
 *
 * Pure; its only runtime import is the import-free `type-guards`, so it is safe
 * to bundle into Convex.
 *
 * Walks the public shape of the `V*` classes (`kind`, `fields`, `element`,
 * `members`, `value`, `isOptional`) and returns path-level errors instead of
 * throwing, so one payload can report every problem at once.
 */
import type { GenericValidator } from 'convex/values';
import { isRecord } from '../../src/lib/utils/type-guards';

export interface ShapeError {
  path: string;
  problem: 'missing' | 'extra' | 'wrong-type' | 'bad-literal' | 'no-union-member';
  detail: string;
}

type AnyValidator = GenericValidator & {
  kind: string;
  isOptional?: 'optional' | 'required';
  fields?: Record<string, AnyValidator>;
  element?: AnyValidator;
  members?: AnyValidator[];
  value?: unknown;
  tableName?: string;
};

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * A model that loses the JSON structure can emit a whole paragraph as an object
 * key, and an untrimmed key turns one error into an unreadable wall of prose.
 */
function abbreviateKey(key: string): string {
  const flat = key.replace(/\s+/g, ' ').trim();
  return flat.length <= 48 ? flat : `${flat.slice(0, 45)}...`;
}

function walk(validator: AnyValidator, value: unknown, path: string, errors: ShapeError[]): void {
  const kind = validator.kind;

  if (kind === 'any') return;

  if (kind === 'null') {
    if (value !== null) errors.push({ path, problem: 'wrong-type', detail: `expected null, got ${describe(value)}` });
    return;
  }

  if (kind === 'string' || kind === 'id' || kind === 'bytes') {
    if (typeof value !== 'string') {
      errors.push({ path, problem: 'wrong-type', detail: `expected string, got ${describe(value)}` });
    }
    return;
  }

  if (kind === 'float64' || kind === 'int64') {
    if (typeof value !== 'number' && typeof value !== 'bigint') {
      errors.push({ path, problem: 'wrong-type', detail: `expected number, got ${describe(value)}` });
    }
    return;
  }

  if (kind === 'boolean') {
    if (typeof value !== 'boolean') {
      errors.push({ path, problem: 'wrong-type', detail: `expected boolean, got ${describe(value)}` });
    }
    return;
  }

  if (kind === 'literal') {
    if (value !== validator.value) {
      errors.push({
        path,
        problem: 'bad-literal',
        detail: `expected ${JSON.stringify(validator.value)}, got ${JSON.stringify(value)}`,
      });
    }
    return;
  }

  if (kind === 'array') {
    if (!Array.isArray(value)) {
      errors.push({ path, problem: 'wrong-type', detail: `expected array, got ${describe(value)}` });
      return;
    }
    value.forEach((item, index) => walk(validator.element as AnyValidator, item, `${path}[${index}]`, errors));
    return;
  }

  if (kind === 'record') {
    if (!isRecord(value)) {
      errors.push({ path, problem: 'wrong-type', detail: `expected object, got ${describe(value)}` });
    }
    return;
  }

  if (kind === 'union') {
    const members = validator.members ?? [];
    // A union passes if any member does. Report only that nothing matched: the
    // per-member errors are noise, since at most one branch was intended.
    const matched = members.some((member) => {
      const attempt: ShapeError[] = [];
      walk(member, value, path, attempt);
      return attempt.length === 0;
    });
    if (!matched) {
      errors.push({
        path,
        problem: 'no-union-member',
        detail: `no union member accepts ${JSON.stringify(value)?.slice(0, 80) ?? describe(value)}`,
      });
    }
    return;
  }

  if (kind === 'object') {
    if (!isRecord(value)) {
      errors.push({ path, problem: 'wrong-type', detail: `expected object, got ${describe(value)}` });
      return;
    }
    const fields = validator.fields ?? {};
    for (const [key, field] of Object.entries(fields)) {
      const child = `${path}${path ? '.' : ''}${key}`;
      const present = Object.prototype.hasOwnProperty.call(value, key);
      const optional = field.isOptional === 'optional';
      if (!present || value[key] === undefined) {
        if (!optional) errors.push({ path: child, problem: 'missing', detail: 'required field absent' });
        continue;
      }
      // Convex rejects an explicit null for `v.optional(...)`: it is not the same
      // as absent. This is the failure that produced bare "Server Error" in prod.
      if (value[key] === null && optional && field.kind !== 'null') {
        errors.push({ path: child, problem: 'wrong-type', detail: 'null where the field is optional, not nullable' });
        continue;
      }
      walk(field, value[key], child, errors);
    }
    for (const key of Object.keys(value)) {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) {
        errors.push({
          path: `${path}${path ? '.' : ''}${abbreviateKey(key)}`,
          problem: 'extra',
          detail: 'field not declared by the validator',
        });
      }
    }
    return;
  }

  // Unknown kinds are not silently accepted: an unhandled kind would otherwise
  // turn a real mismatch into a pass.
  errors.push({ path, problem: 'wrong-type', detail: `unsupported validator kind "${kind}"` });
}

/** Every way `payload` would be rejected by `validator`. Empty means Convex accepts it. */
export function validateAgainstConvex(validator: GenericValidator, payload: unknown): ShapeError[] {
  const errors: ShapeError[] = [];
  walk(validator as AnyValidator, payload, '', errors);
  return errors;
}

/** Compact one-line summary for the harness log. */
export function formatShapeErrors(errors: ShapeError[], limit = 4): string {
  const shown = errors.slice(0, limit).map((error) => `${error.path || '(root)'}: ${error.problem}`);
  return errors.length > limit ? `${shown.join('; ')} (+${errors.length - limit} more)` : shown.join('; ');
}
