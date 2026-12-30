// The OAuth routes and the MCP server reach the origin and internal Convex
// functions through this module, which is the seam their tests mock.
export { publicOrigin, resourceIdentifier } from './origin';
export { callInternalAction, callInternalMutation, callInternalQuery } from '@/lib/server/convex-deploy-client';
