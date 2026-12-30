import { z } from 'zod';
import { ASSIST_TARGET_PATTERN } from './document-paths';

/**
 * The field path an assist rewrites (`experiences.0.bullets.2`), for every
 * zod boundary that takes one: /api/resume/assist and /questions, and the user
 * MCP tools. Lives apart from document-paths.ts because Convex bundles that
 * file and has no zod.
 */
export const assistTargetSchema = z.string().regex(ASSIST_TARGET_PATTERN, 'Unsupported target');
