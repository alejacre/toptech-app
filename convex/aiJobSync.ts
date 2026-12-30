import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { syncPersistContextValidator } from './lib/aiJobPersistContext';
import { persistSyncResult } from './lib/aiJobPersistence';
import { salaryJobContextValidator } from './lib/validators';

/**
 * The persistence half of a synchronous user-MCP run (`aiJob.runSyncAndSave`):
 * the model's result is saved here, in the same mutation that admits the use,
 * so it never leaves Convex to come back as a save argument. Runs as the
 * token's user (the action's identity).
 */
export const persistResult = internalMutation({
  args: {
    persistContext: syncPersistContextValidator,
    salaryContext: v.optional(salaryJobContextValidator),
    result: v.any(),
    modelUsed: v.string(),
  },
  returns: v.object({
    resultId: v.string(),
    result: v.any(),
    jobApplicationId: v.optional(v.id('jobApplications')),
  }),
  handler: (ctx, args) => persistSyncResult(ctx, args),
});
