import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference, FunctionReturnType, OptionalRestArgs, UserIdentityAttributes } from 'convex/server';

/**
 * `setAdminAuth` is marked @internal in Convex's public types but is the
 * supported way for a trusted server to call Convex with the deploy key,
 * optionally acting as an identity. Convex resolves the impersonated userId
 * from the `subject` claim (getAuthUserId splits on '|').
 */
type DeployKeyAuthClient = ConvexHttpClient & {
  setAdminAuth(token: string, actingAsIdentity?: UserIdentityAttributes): void;
  setDebug(debug: boolean): void;
};

/**
 * A ConvexHttpClient authenticated with CONVEX_DEPLOY_KEY. Without `actingAs`
 * it is the system caller (internal functions that never read ctx.auth); with
 * it, Convex runs every function as that identity, so its auth, quota and
 * ownership checks apply. Not cached: callers own their caching policy.
 */
export function deployKeyClient(actingAs?: UserIdentityAttributes): ConvexHttpClient {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL;
  if (!convexUrl) throw new Error('NEXT_PUBLIC_CONVEX_URL (or CONVEX_URL) is not set');
  const deployKey = process.env.CONVEX_DEPLOY_KEY;
  if (!deployKey) throw new Error('CONVEX_DEPLOY_KEY is not set');

  const client = new ConvexHttpClient(convexUrl) as DeployKeyAuthClient;
  // ConvexHttpClient defaults debug=true, which echoes every Convex function's
  // server-side logLines into the route's stdout; these routes are no debug surface.
  client.setDebug(false);
  client.setAdminAuth(deployKey, actingAs);
  return client;
}

let systemClient: ConvexHttpClient | null = null;

function systemDeployClient(): ConvexHttpClient {
  systemClient ??= deployKeyClient();
  return systemClient;
}

type AnyQuery = FunctionReference<'query', 'internal'>;
type AnyMutation = FunctionReference<'mutation', 'internal'>;
type AnyAction = FunctionReference<'action', 'internal'>;

/**
 * ConvexHttpClient's public types only accept `'public'` refs, but a deploy-key
 * client may call internal functions at runtime. These three localize that cast.
 */
export function callInternalQuery<Q extends AnyQuery>(
  ref: Q,
  ...args: OptionalRestArgs<Q>
): Promise<FunctionReturnType<Q>> {
  const client = systemDeployClient() as unknown as {
    query: (r: Q, ...a: OptionalRestArgs<Q>) => Promise<FunctionReturnType<Q>>;
  };
  return client.query(ref, ...args);
}

export function callInternalMutation<M extends AnyMutation>(
  ref: M,
  ...args: OptionalRestArgs<M>
): Promise<FunctionReturnType<M>> {
  const client = systemDeployClient() as unknown as {
    mutation: (r: M, ...a: OptionalRestArgs<M>) => Promise<FunctionReturnType<M>>;
  };
  return client.mutation(ref, ...args);
}

/** An internal action through a given deploy-key client (the user MCP passes its impersonating one). */
export function callInternalAction<A extends AnyAction>(
  client: ConvexHttpClient,
  ref: A,
  ...args: OptionalRestArgs<A>
): Promise<FunctionReturnType<A>> {
  const c = client as unknown as {
    action: (r: A, ...a: OptionalRestArgs<A>) => Promise<FunctionReturnType<A>>;
  };
  return c.action(ref, ...args);
}
