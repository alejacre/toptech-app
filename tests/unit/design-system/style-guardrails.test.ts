// Guardrails for the visual identity. They scan the
// UI source so a stray palette colour, gradient or ad-hoc size fails CI
// instead of slowly eroding the three-colour identity.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import ts from 'typescript';

const SRC = path.resolve(__dirname, '../../../src');

// Files that legitimately need literal colours: third-party brand marks, and
// renderers that cannot use CSS variables (react-pdf, email clients).
const ALLOWED_PATHS = [
  'lib/icons/company-logos.tsx',
  'components/shared/google-icon.tsx',
  'lib/constants/design-tokens.ts',
  'lib/pdf/',
  'emails/',
];

const PALETTE =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone';
const UTILITY = 'bg|text|border|ring|from|to|via|fill|stroke|outline|divide|decoration|shadow|caret|placeholder|accent';

const RULES: { name: string; pattern: RegExp; fix: string }[] = [
  {
    name: 'raw Tailwind palette colour',
    pattern: new RegExp(`(?<![\\w-])(?:[\\w-]+:)*(?:${UTILITY})-(?:${PALETTE})-\\d{2,3}\\b`, 'g'),
    fix: 'use a token: foreground, muted-foreground, accent, accent-link, success, warning, destructive',
  },
  {
    name: 'hex colour in a class',
    pattern: /(?<![\w-])(?:[\w-]+:)*[\w-]+-\[#[0-9a-fA-F]{3,8}\]/g,
    fix: 'use a theme token instead of a literal colour',
  },
  {
    name: 'gradient',
    pattern: /(?<![\w-])(?:[\w-]+:)*bg-(?:gradient|linear|radial|conic)-[\w-]+/g,
    fix: 'the identity keeps surfaces flat: use bg-card, bg-muted or bg-accent/10',
  },
  {
    name: 'ad-hoc pixel font size',
    pattern: /(?<![\w-])(?:[\w-]+:)*text-\[\d+(?:\.\d+)?px\]/g,
    fix: 'use the type scale (text-2xs … text-5xl) or clamp() for display sizes',
  },
  {
    name: 'arbitrary shadow',
    pattern: /(?<![\w-])(?:[\w-]+:)*shadow-\[[^\]]+\]/g,
    fix: 'use shadow-sm, shadow-md, shadow-lg or the shadow-accent utilities',
  },
  {
    name: 'font weight outside the identity',
    pattern: /(?<![\w-])(?:[\w-]+:)*font-(?:thin|extralight|light|medium|semibold|black)(?![\w-])/g,
    fix: 'Aspekta ships 400/700/800: use font-normal, font-bold or font-extrabold',
  },
  {
    name: 'retired per-tool colour variable',
    pattern: /--feature-[A-Za-z]+/g,
    fix: 'every tool uses the accent: reference --accent / accent utilities directly',
  },
  {
    name: 'retired typeface',
    pattern: /Montserrat|Open Sauce/g,
    fix: 'the web uses Aspekta through font-sans/font-display',
  },
  {
    name: 'retired accent buttonVariants variant',
    pattern: /buttonVariants\(\{[^}]*variant: ?["']accent["']/g,
    fix: 'the default Button variant is the accent fill: drop the accent variant',
  },
];

// Sizing a <Button> by hand is how two "small" buttons end up 28px and 32px
// tall. Height, padding, type size, weight and radius come from the size prop;
// className keeps layout (w-full, justify-*, gap, h-auto + whitespace-normal,
// positioning) and colour. rounded-full stays allowed for round controls.
const BUTTON_SIZING =
  /(?<![\w\-:\]])(?:[\w-]+:)*(?:(?:h|size)-(?:\d[\w.]*|\[[^\]]*\])|p[xy]-[\w.[\]]+|text-(?:2xs|xs|sm|base|lg|[2-9]?xl|\[[^\]]*\])|font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)|rounded(?!-full)(?:-[\w.[\]]+)?)(?![\w-])/g;

/** Text of one attribute on every opening tag of `tags` in a TSX file, with its line. */
function jsxAttributes(
  file: string,
  source: string,
  name: string,
  tags: readonly string[] = ['Button'],
): { line: number; tag: string; text: string | undefined }[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { line: number; tag: string; text: string | undefined }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && tags.includes(node.tagName.getText())) {
      const attribute = node.attributes.properties.find(
        (property) => ts.isJsxAttribute(property) && property.name.getText() === name,
      );
      const { line } = sourceFile.getLineAndCharacterOfPosition((attribute ?? node).getStart());
      const text = attribute && ts.isJsxAttribute(attribute) ? attribute.initializer?.getText() : undefined;
      found.push({ line: line + 1, tag: node.tagName.getText(), text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** Text of one attribute on every `<Button` opening tag in a TSX file, with its line. */
function buttonAttributes(file: string, source: string, name: string): { line: number; text: string }[] {
  return jsxAttributes(file, source, name).flatMap(({ line, text }) => (text === undefined ? [] : [{ line, text }]));
}

// Fields (Input, NativeSelect, Textarea) take their height, padding and type
// size from the size prop, like Button. In the admin every field is the dense
// `sm` size, so filters, forms and the buttons next to them line up.
const FIELD_TAGS = ['Input', 'NativeSelect', 'Textarea'] as const;
const FIELD_SIZING =
  /(?<![\w\-:\]])(?:[\w-]+:)*(?:h-(?:\d[\w.]*|\[[^\]]*\])|p[xy]-[\w.[\]]+|text-(?:2xs|xs|sm|base|lg|[2-9]?xl|\[[^\]]*\]))(?![\w-])/g;
const ADMIN_PATHS = ['components/admin/', 'app/[locale]/admin/'];
// StatusSelect is the one pill-shaped select: it sizes itself as a StatusPill, not as a field.
const RAW_FIELD_ALLOWED = ['components/admin/status-pill.tsx'];

// Plain `accent` is a fill colour: a 2px glyph stroked in it reads at about 2:1 on
// the cream background, under the 3:1 non-text minimum. Glyphs take accent-link.
// Also catches opacity variants (`text-accent/80`).
const ACCENT_GLYPH = /(?<![\w\-:\]])(?:[\w-]+:)*text-accent(?![\w-])/g;

/**
 * className text of every JSX element that can paint a glyph in its text colour,
 * with its line: a lucide import, any component or icon passed as a value
 * (`<Icon>`, `<step.icon>`, `<m.div>`), or any element whose direct child is a
 * glyph: a lucide icon, an icon passed as a value or an inline `<svg>` (the
 * glyph inherits `currentColor`).
 */
function glyphClassNames(file: string, source: string): { line: number; text: string }[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const icons = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === 'lucide-react'
    ) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) bindings.elements.forEach((el) => icons.add(el.name.text));
    }
  }
  const isComponentTag = (tag: ts.JsxTagNameExpression) =>
    ts.isPropertyAccessExpression(tag) || (ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text));
  const isLucide = (tag: ts.JsxTagNameExpression) => icons.has(tag.getText());
  const opening = (node: ts.JsxChild) =>
    ts.isJsxSelfClosingElement(node) ? node : ts.isJsxElement(node) ? node.openingElement : undefined;
  const found: { line: number; text: string }[] = [];
  const collect = (element: ts.JsxOpeningElement | ts.JsxSelfClosingElement) => {
    for (const attribute of element.attributes.properties) {
      if (ts.isJsxAttribute(attribute) && attribute.name.getText() === 'className' && attribute.initializer) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(attribute.getStart());
        found.push({ line: line + 1, text: attribute.initializer.getText() });
      }
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && isComponentTag(node.tagName)) collect(node);
    if (ts.isJsxElement(node)) {
      const parentOfGlyph = node.children.some((child) => {
        const tag = opening(child)?.tagName;
        return tag !== undefined && (isLucide(tag) || isComponentTag(tag) || tag.getText() === 'svg');
      });
      if (isComponentTag(node.openingElement.tagName) || parentOfGlyph) collect(node.openingElement);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return listSourceFiles(full);
    return /\.(tsx?|css)$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry) ? [full] : [];
  });
}

const files = listSourceFiles(SRC)
  .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
  .filter((file) => !ALLOWED_PATHS.some((allowed) => file.startsWith(allowed)));

const adminFiles = files.filter((file) => file.endsWith('.tsx') && ADMIN_PATHS.some((admin) => file.startsWith(admin)));

// Whole-tree scans: under a loaded machine they outlast the 10 s default (seen in the 2026-12-04 ablation).
describe('design-system guardrails', { timeout: 60_000 }, () => {
  it.each(RULES)('no $name in src', ({ pattern, fix }) => {
    const violations = files.flatMap((file) => {
      const lines = readFileSync(path.join(SRC, file), 'utf8').split('\n');
      return lines.flatMap((line, index) =>
        [...line.matchAll(pattern)].map((match) => `${file}:${index + 1}  ${match[0]}`),
      );
    });

    expect(violations, `Fix: ${fix}\n${violations.join('\n')}`).toEqual([]);
  });

  it('no hand-sized <Button> className in src', () => {
    const violations = files
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) =>
        buttonAttributes(file, readFileSync(path.join(SRC, file), 'utf8'), 'className').flatMap(({ line, text }) =>
          [...text.matchAll(BUTTON_SIZING)].map((match) => `${file}:${line}  ${match[0]}`),
        ),
      );

    expect(
      violations,
      `Fix: size the Button with its size prop (xs, sm, default, lg, xl, icon-sm, icon, icon-lg, icon-xl) instead of className\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  it('no hand-sized Input, NativeSelect or Textarea className in the admin', () => {
    const violations = adminFiles
      .filter((file) => !RAW_FIELD_ALLOWED.includes(file))
      .flatMap((file) =>
        jsxAttributes(file, readFileSync(path.join(SRC, file), 'utf8'), 'className', FIELD_TAGS).flatMap(
          ({ line, tag, text }) =>
            [...(text ?? '').matchAll(FIELD_SIZING)].map((match) => `${file}:${line}  <${tag}> ${match[0]}`),
        ),
      );

    expect(
      violations,
      `Fix: size the field with its size prop (size="sm" in the admin) instead of className\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  it('every admin field uses size="sm"', () => {
    const violations = adminFiles
      .filter((file) => !RAW_FIELD_ALLOWED.includes(file))
      .flatMap((file) =>
        jsxAttributes(file, readFileSync(path.join(SRC, file), 'utf8'), 'size', FIELD_TAGS)
          .filter(({ text }) => !/^["']sm["']$/.test(text ?? ''))
          .map(({ line, tag }) => `${file}:${line}  <${tag}>`),
      );

    expect(violations, `Fix: add size="sm" to every admin field\n${violations.join('\n')}`).toEqual([]);
  });

  it('no raw <select> or <textarea> in the admin', () => {
    const violations = adminFiles
      .filter((file) => !RAW_FIELD_ALLOWED.includes(file))
      .flatMap((file) =>
        jsxAttributes(file, readFileSync(path.join(SRC, file), 'utf8'), 'className', ['select', 'textarea']).map(
          ({ line, tag }) => `${file}:${line}  <${tag}>`,
        ),
      );

    expect(violations, `Fix: use NativeSelect or Textarea from src/components/ui\n${violations.join('\n')}`).toEqual(
      [],
    );
  });

  it('no icon glyph or component in plain text-accent in src', () => {
    const violations = files
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) =>
        glyphClassNames(file, readFileSync(path.join(SRC, file), 'utf8')).flatMap(({ line, text }) =>
          [...text.matchAll(ACCENT_GLYPH)].map((match) => `${file}:${line}  ${match[0]}`),
        ),
      );

    expect(
      violations,
      `Fix: tint icon glyphs (and the parent they inherit from) with text-accent-link (3:1 on every surface); keep accent for fills\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  it('no <Button variant="accent"> in src', () => {
    const violations = files
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) =>
        buttonAttributes(file, readFileSync(path.join(SRC, file), 'utf8'), 'variant')
          .filter(({ text }) => /["']accent["']/.test(text))
          .map(({ line, text }) => `${file}:${line}  variant=${text}`),
      );

    expect(
      violations,
      `Fix: the default Button variant is the accent fill: drop variant="accent"\n${violations.join('\n')}`,
    ).toEqual([]);
  });
});
