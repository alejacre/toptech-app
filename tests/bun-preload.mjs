import { createRequire } from 'node:module';
import path from 'node:path';
import { plugin } from 'bun';

// Convex Auth's React AuthProvider, resolved as in next.config.ts (tsconfig.json points at its types).
const convexAuthReactClient = path.join(
  path.dirname(createRequire(import.meta.url).resolve('@convex-dev/auth/react')),
  'client.js',
);

plugin({
  name: 'convex-auth-react-client',
  setup(build) {
    build.onResolve({ filter: /^convex-auth-internal\/react-client$/ }, () => ({ path: convexAuthReactClient }));
  },
});
