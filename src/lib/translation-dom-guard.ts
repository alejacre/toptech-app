/**
 * Keeps React from crashing when a browser translator rewrites the DOM.
 *
 * Chrome/Edge auto-translate (and some extensions) replace text nodes that
 * React owns with their own `<font>` wrappers. When React later removes or
 * inserts next to one of those original nodes, the browser throws
 * `NotFoundError: Failed to execute 'removeChild' on 'Node'` and the whole
 * route falls into its error boundary. Only React's bookkeeping is out of date,
 * so we skip the stale operation instead of throwing. This is the workaround
 * recommended by the React team: https://github.com/facebook/react/issues/11538
 */
const INSTALLED = Symbol.for('toptech.translationDomGuard');

export function installTranslationDomGuard(): void {
  if (typeof Node === 'undefined') return;
  const proto = Node.prototype as Node & { [INSTALLED]?: true };
  if (proto[INSTALLED]) return;
  proto[INSTALLED] = true;

  const removeChild = proto.removeChild;
  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) return child;
    return removeChild.call(this, child) as T;
  };

  const insertBefore = proto.insertBefore;
  proto.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) return node;
    return insertBefore.call(this, node, ref) as T;
  };
}
