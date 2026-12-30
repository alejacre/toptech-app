/**
 * The checks behind `bun run check:static-pages` (scripts/check-static-pages.ts), as
 * pure functions over file contents so tests can feed them webpack and Turbopack output.
 */

/** A string only Convex Auth's React client module (its auth context) contains. */
export const AUTH_CONTEXT_MARKER = '__convexAuthServerStateFetchTime';

/** What a page served to everyone must never contain. */
const SESSION_LEAKS: [string, RegExp][] = [
  ['a JWT', /eyJ[\w-]{8,}\.[\w-]{8,}\./],
  ['Convex Auth server state', /_timeFetched|"_state"\s*:/],
  ['a refresh token field', /"refreshToken"\s*:\s*"(?!dummy")/],
];

/** The leaks `content` holds, by name. */
export function sessionLeaks(content: string): string[] {
  return SESSION_LEAKS.filter(([, pattern]) => pattern.test(content)).map(([what]) => what);
}

// webpack: `{98614:(e,t,n)=>{` or `,98614:function(e){` inside the chunk's module map.
const WEBPACK_MODULE = /[{,](\d+):(?:function\s*\(|\()/g;
// Turbopack: `, 77777, e=>{` or `,"[project]/… [app-client] (ecmascript)",(ctx)=>{` in the
// chunk's flat push([...]) list of id, factory pairs.
const TURBOPACK_MODULE =
  /[[,]\s*(\d+|"(?:[^"\\]|\\.)*")\s*,\s*\(?\s*(?:function\s*\(|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g;

/**
 * The module id each copy of the auth context in a browser chunk is registered under:
 * the last module header before each marker. One id across every chunk means one
 * context at runtime (a chunk that repeats a module registers the same id).
 */
export function authContextModuleIds(source: string): string[] {
  const header = source.includes('TURBOPACK') ? TURBOPACK_MODULE : WEBPACK_MODULE;
  const ids: string[] = [];
  for (let at = source.indexOf(AUTH_CONTEXT_MARKER); at !== -1; at = source.indexOf(AUTH_CONTEXT_MARKER, at + 1)) {
    const id = [...source.slice(0, at).matchAll(header)].at(-1)?.[1];
    ids.push(id === undefined ? 'unknown' : id.startsWith('"') ? (JSON.parse(id) as string) : id);
  }
  return ids;
}
