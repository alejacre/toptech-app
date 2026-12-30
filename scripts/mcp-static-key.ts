/**
 * Print a new dated static staff MCP key. The key is valid for
 * STATIC_KEY_MAX_AGE_DAYS from today.
 *
 *   bun scripts/mcp-static-key.ts
 *
 * Prints only the key on stdout (pipe it straight into `vercel env add`), and
 * its expiry on stderr.
 */
import { generateStaticKey, staticKeyStatus } from '../src/lib/mcp/static-keys';

const key = generateStaticKey();
const status = staticKeyStatus(key);
process.stdout.write(`${key}\n`);
if (status.kind === 'dated') process.stderr.write(`expires ${status.expiresAt}\n`);
