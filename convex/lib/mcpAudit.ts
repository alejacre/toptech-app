import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

const ARGS_SUMMARY_MAX = 500;

/** The one writer of `mcpAuditLog` rows: stamps `at` and bounds the args summary. */
export function insertAuditRow(
  ctx: Pick<MutationCtx, 'db'>,
  row: Omit<Doc<'mcpAuditLog'>, '_id' | '_creationTime' | 'at'>,
): Promise<Id<'mcpAuditLog'>> {
  return ctx.db.insert('mcpAuditLog', {
    ...row,
    argsSummary: row.argsSummary.slice(0, ARGS_SUMMARY_MAX),
    at: Date.now(),
  });
}
