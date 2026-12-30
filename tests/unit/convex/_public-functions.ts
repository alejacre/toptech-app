import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

/**
 * The public Convex functions (`export const x = query|mutation|action({...})`
 * in a top-level `convex/*.ts` module), parsed with the TypeScript compiler so
 * tests can check what each one accepts and which guards its handler calls.
 */

const CONVEX_DIR = join(resolve(__dirname, '../../..'), 'convex');
const PUBLIC_BUILDERS = new Set(['query', 'mutation', 'action']);

export interface PublicFunction {
  /** `module:export`, as Convex names it. */
  name: string;
  args: ts.ObjectLiteralExpression | undefined;
  handler: ts.Node | undefined;
}

function property(obj: ts.ObjectLiteralExpression, key: string): ts.ObjectLiteralElementLike | undefined {
  return obj.properties.find((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === key);
}

export function publicFunctions(): PublicFunction[] {
  const out: PublicFunction[] = [];
  for (const file of readdirSync(CONVEX_DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const source = ts.createSourceFile(
      file,
      readFileSync(join(CONVEX_DIR, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      if (!statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const decl of statement.declarationList.declarations) {
        const init = decl.initializer;
        if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression)) continue;
        if (!PUBLIC_BUILDERS.has(init.expression.text)) continue;
        const config = init.arguments[0];
        if (!config || !ts.isObjectLiteralExpression(config)) continue;
        const args = property(config, 'args');
        const handler = property(config, 'handler');
        out.push({
          name: `${file.replace(/\.ts$/, '')}:${decl.name.getText(source)}`,
          args:
            args && ts.isPropertyAssignment(args) && ts.isObjectLiteralExpression(args.initializer)
              ? args.initializer
              : undefined,
          handler,
        });
      }
    }
  }
  return out;
}

/** Every property name in the args validator, nested objects included. */
export function argNames(fn: PublicFunction): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)))
      names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  if (fn.args) visit(fn.args);
  return names;
}

/** Whether the args validator contains `v.id('<table>')` anywhere. */
export function argsUseId(fn: PublicFunction, table: string): boolean {
  let found = false;
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText() === 'v.id' &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === table
    ) {
      found = true;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  if (fn.args) visit(fn.args);
  return found;
}

/**
 * What the handler calls: callee names (`requireAdmin`) and the text of every
 * function reference it passes (`internal.transcriptionUsage.reserve`).
 */
export function handlerCalls(fn: PublicFunction): Set<string> {
  const calls = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      calls.add(ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText());
      for (const arg of node.arguments) if (ts.isPropertyAccessExpression(arg)) calls.add(arg.getText());
    }
    ts.forEachChild(node, visit);
  };
  if (fn.handler) visit(fn.handler);
  return calls;
}
