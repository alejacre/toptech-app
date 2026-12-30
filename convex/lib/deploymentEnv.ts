import { env } from '../_generated/server';

/**
 * The Convex deployment's environment variables by name. They are not declared
 * in a `convex.config.ts` (the app has none yet), so the typed `env` object
 * does not list them.
 */
export const deploymentEnv = env as Readonly<Record<string, string | undefined>>;
