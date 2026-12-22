import { NAME, type PropertyRule, type VarDoc } from './parser.js';

export type NamingConvention = 'camelCase' | 'snake' | 'kebab' | 'constant' | 'pascal';

export const VALID_NAMINGS: NamingConvention[] = ['camelCase', 'snake', 'kebab', 'constant', 'pascal'];

function convertCase(value: string, naming: NamingConvention): string {
  if (!VALID_NAMINGS.includes(naming)) {
    throw new Error(`css-typed-vars: invalid naming "${naming}". Valid values: ${VALID_NAMINGS.join(', ')}`);
  }
  if (naming === 'kebab') return value;
  if (naming === 'snake') return value.replace(/-+/g, '_');
  if (naming === 'constant') return value.replace(/-+/g, '_').toUpperCase();
  if (naming === 'pascal') return value.replace(/(^|-+)([\p{L}\p{N}])/gu, (_, __, c: string) => c.toUpperCase()).replace(/-/g, '');
  return value.replace(/-+([\p{L}\p{N}])/gu, (_, c: string) => c.toUpperCase()).replace(/-/g, '');
}

function toKeyFragment(fragment: string, naming: NamingConvention = 'camelCase'): string {
  const key = convertCase(fragment, naming);
  return naming !== 'kebab' && /^\d/.test(key) ? `_${key}` : key;
}

function toKey(cssVarName: string, naming: NamingConvention = 'camelCase'): string {
  return toKeyFragment(cssVarName.replace(/^--/, ''), naming);
}

// A var name splits into a group (its first hyphen-delimited segment) and the
// rest, e.g. `--color-primary` -> group "color", rest "primary". A name with
// no hyphen (e.g. `--color`) has nothing to group by.
function splitGroupKey(cssVarName: string): { group: string; rest: string } | null {
  const stripped = cssVarName.replace(/^--/, '');
  const dashIndex = stripped.indexOf('-');
  if (dashIndex === -1) return null;
  return { group: stripped.slice(0, dashIndex), rest: stripped.slice(dashIndex + 1) };
}

const LINE_SEPARATOR_CHAR = String.fromCharCode(8232);
const PARAGRAPH_SEPARATOR_CHAR = String.fromCharCode(8233);

const SINGLE_QUOTE_ESCAPES: Record<string, string> = {};
SINGLE_QUOTE_ESCAPES['\\'] = '\\\\';
SINGLE_QUOTE_ESCAPES["'"] = "\\'";
SINGLE_QUOTE_ESCAPES['\n'] = '\\n';
SINGLE_QUOTE_ESCAPES['\r'] = '\\r';
SINGLE_QUOTE_ESCAPES[LINE_SEPARATOR_CHAR] = '\\u2028';
SINGLE_QUOTE_ESCAPES[PARAGRAPH_SEPARATOR_CHAR] = '\\u2029';

function escapeSingleQuoted(value: string): string {
  let result = '';
  for (const char of value) {
    result += SINGLE_QUOTE_ESCAPES[char] ?? char;
  }
  return result;
}

function applyPrefix(key: string, prefix: string | undefined, naming: NamingConvention = 'camelCase'): string {
  if (!prefix) return key;
  let normalizedPrefix = convertCase(prefix, naming);
  if (naming === 'kebab') {
    normalizedPrefix = escapeSingleQuoted(normalizedPrefix);
    return `${normalizedPrefix}-${key}`;
  }
  normalizedPrefix = normalizedPrefix.replace(/[^A-Za-z0-9_$]/g, '');
  if (/^\d/.test(normalizedPrefix)) normalizedPrefix = `_${normalizedPrefix}`;
  if (naming === 'snake' || naming === 'constant') return `${normalizedPrefix}_${key}`;
  return normalizedPrefix + key.charAt(0).toUpperCase() + key.slice(1);
}

const IDENTIFIER_RE = /^[\p{ID_Start}_$][\p{ID_Continue}$\u200c\u200d]*$/u;

// A key is written bare when it's an identifier, and quoted otherwise: a kebab
// one, or one from a name with characters an identifier can't have (`--🎨`).
function formatKey(key: string, naming: NamingConvention = 'camelCase'): string {
  // A computed key: `__proto__: value` (bare or quoted) is the special
  // prototype-setter form in an object literal, so the literal would get no
  // own property. `['__proto__']` does create one. Other names that also live
  // on `Object.prototype` (`constructor`, `toString`) are ordinary keys.
  if (key === '__proto__') return `['__proto__']`;
  if (naming === 'kebab') return `'${key}'`;
  return IDENTIFIER_RE.test(key) ? key : `'${escapeSingleQuoted(key)}'`;
}

// The unquoted object key a CSS var name would get in flat (non-grouped) output —
// what a consumer actually writes as `cssVars.<key>` or `cssVars['<key>']`. Used by
// the unused-variable scan to match a declared var against its usage in source.
export function computeKey(cssVarName: string, prefix?: string, naming?: NamingConvention): string {
  return applyPrefix(toKey(cssVarName, naming), prefix, naming);
}

// The unquoted access path a CSS var name gets in the generated object:
// `[key]` in flat output, `[groupKey, leafKey]` in grouped output (or `[key]`
// for a name with no hyphen to group by).
export function computeKeyPath(
  cssVarName: string,
  prefix?: string,
  naming?: NamingConvention,
  group?: boolean,
): string[] {
  if (!group) return [computeKey(cssVarName, prefix, naming)];
  const split = splitGroupKey(cssVarName);
  if (!split) return [toKey(cssVarName, naming)];
  return [toKeyFragment(split.group, naming), toKeyFragment(split.rest, naming)];
}

export function findKeyCollisions(
  varNames: string[],
  prefix?: string,
  naming?: NamingConvention,
): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  for (const name of varNames) {
    const key = applyPrefix(toKey(name, naming), prefix, naming);
    const existing = byKey.get(key);
    if (existing) existing.push(name);
    else byKey.set(key, [name]);
  }
  for (const [key, names] of byKey) {
    if (names.length < 2) byKey.delete(key);
  }
  return byKey;
}

// Warns about every variable that won't make it into the generated object:
// those sharing a key with a later one and, in grouped output, a standalone
// one (`--color`) whose key is also a group's (`--color-primary`).
export function warnOnCollisions(varNames: string[], prefix?: string, naming?: NamingConvention, group?: boolean): void {
  if (!group) {
    for (const [key, vars] of findKeyCollisions(varNames, prefix, naming)) {
      console.warn(`css-typed-vars: multiple CSS variables map to the same key "${key}" (${vars.join(', ')}) — only the last one will be kept.`);
    }
    return;
  }
  const byPath = new Map<string, string[]>();
  const groups = new Map<string, string[]>();
  for (const name of varNames) {
    const path = computeKeyPath(name, undefined, naming, true);
    const key = path.join('.');
    const collect = (lists: Map<string, string[]>, at: string): void => {
      const list = lists.get(at);
      if (list) list.push(name);
      else lists.set(at, [name]);
    };
    collect(byPath, key);
    if (path.length > 1) collect(groups, path[0]);
  }
  for (const [key, vars] of byPath) {
    const members = groups.get(key);
    if (members) {
      console.warn(`css-typed-vars: ${vars.join(', ')} is left out: its key "${key}" is the group of ${members.join(', ')}.`);
    } else if (vars.length > 1) {
      console.warn(`css-typed-vars: multiple CSS variables map to the same key "${key}" (${vars.join(', ')}) — only the last one will be kept.`);
    }
  }
}

type EntryMeta = {
  name: string;
  value?: string;
  syntax?: string;
  themes?: Array<[theme: string, value: string]>;
  doc?: VarDoc;
};
type Entry = EntryMeta & { key: string };

function entryMeta(name: string, options: GeneratorOptions): EntryMeta {
  const themes: Array<[string, string]> = [];
  for (const [theme, values] of options.themes ?? []) {
    const value = values.get(name);
    if (value !== undefined) themes.push([theme, value]);
  }
  return {
    name,
    // A variable registered only by `@property` has no declaration: its
    // initial-value is its default.
    value: options.declarations?.get(name) ?? options.properties?.get(name)?.initialValue,
    syntax: options.properties?.get(name)?.syntax,
    ...(themes.length > 0 ? { themes } : {}),
    ...(options.docs?.has(name) ? { doc: options.docs.get(name) } : {}),
  };
}

function buildEntries(varNames: string[], options: GeneratorOptions): Entry[] {
  const { prefix, naming } = options;
  const byKey = new Map<string, EntryMeta>();
  for (const name of varNames) {
    const key = formatKey(applyPrefix(toKey(name, naming), prefix, naming), naming);
    byKey.set(key, entryMeta(name, options));
  }
  return [...byKey].map(([key, entry]) => ({ key, ...entry }));
}

function buildGroupedEntries(
  varNames: string[],
  options: GeneratorOptions,
): { groups: Array<{ key: string; entries: Entry[] }>; ungrouped: Entry[] } {
  const { naming } = options;
  const groupMap = new Map<string, Map<string, EntryMeta>>();
  const ungroupedMap = new Map<string, EntryMeta>();
  for (const name of varNames) {
    const meta = entryMeta(name, options);
    const split = splitGroupKey(name);
    if (!split) {
      ungroupedMap.set(formatKey(toKey(name, naming), naming), meta);
      continue;
    }
    const groupKey = formatKey(toKeyFragment(split.group, naming), naming);
    const leafKey = formatKey(toKeyFragment(split.rest, naming), naming);
    let leafMap = groupMap.get(groupKey);
    if (!leafMap) {
      leafMap = new Map();
      groupMap.set(groupKey, leafMap);
    }
    leafMap.set(leafKey, meta);
  }
  // A standalone variable (e.g. `--color`) whose key collides with a group's
  // key (e.g. from `--color-primary`) can't coexist with that group as a
  // sibling property — the group wins and the standalone entry is dropped.
  for (const groupKey of groupMap.keys()) ungroupedMap.delete(groupKey);
  const groups = [...groupMap].map(([key, leafMap]) => ({
    key,
    entries: [...leafMap].map(([key, entry]) => ({ key, ...entry })),
  }));
  const ungrouped = [...ungroupedMap].map(([key, entry]) => ({ key, ...entry }));
  return { groups, ungrouped };
}

// A value containing `*/` would otherwise prematurely close the comment.
const escapeComment = (text: string) => text.replace(/\*\//g, '*\\/');

// One single-line part renders as `/** ... */`. Anything more renders as one
// multi-line block: TypeScript's quick info only reads the last JSDoc block
// before a property, so separate blocks would hide all but the last part.
function renderJsDoc(tags: string[], indent: string): string[] {
  if (tags.length === 0) return [];
  if (tags.length === 1 && !tags[0].includes('\n')) return [`${indent}/** ${escapeComment(tags[0])} */`];
  const body = tags.flatMap((tag) => escapeComment(tag).split('\n')).map((line) => `${indent} * ${line}`.trimEnd());
  return [`${indent}/**`, ...body, `${indent} */`];
}

// `@property`'s `syntax` descriptor is always a quoted string, e.g. "'<color>'"
// or '"small | medium | large"' — strip the outer quotes for display.
function unquoteCssString(value: string): string {
  const quote = value[0];
  if ((quote === '"' || quote === "'") && value[value.length - 1] === quote) {
    return value.slice(1, -1);
  }
  return value;
}

// The JSDoc parts for an entry: the CSS doc comment's description first (as
// JSDoc's free text), then the tags.
function entryTags({ value, syntax, themes, doc }: EntryMeta): string[] {
  const deprecated = doc?.deprecated;
  return [
    ...(doc?.description ? [doc.description] : []),
    ...(value ? [`@default ${value}`] : []),
    ...(themes ?? []).map(([theme, themeValue]) => `@theme ${theme} ${themeValue}`),
    ...(syntax ? [`@syntax ${unquoteCssString(syntax)}`] : []),
    ...(deprecated ? [deprecated === true ? '@deprecated' : `@deprecated ${deprecated}`] : []),
  ];
}

// Matches a `syntax` descriptor that's a pipe-separated list of custom idents,
// e.g. "small | medium | large" — the one case where `@property` constrains a
// variable to a closed set of values we can turn into a TS union type. Generic
// data types like `<color>` or `<length>+` (and the universal `*`) don't match.
const ENUM_SYNTAX_RE = /^[\w-]+(?:\s*\|\s*[\w-]+)+$/;

function parseEnumSyntax(syntax: string): string[] | null {
  const unquoted = unquoteCssString(syntax).trim();
  if (!ENUM_SYNTAX_RE.test(unquoted)) return null;
  return unquoted.split('|').map((v) => v.trim());
}

function syntaxTypeName(cssVarName: string): string {
  const pascal = convertCase(cssVarName.replace(/^--/, ''), 'pascal');
  return (/^\d/.test(pascal) ? `_${pascal}` : pascal) + 'Syntax';
}

// One exported union type per variable whose @property syntax is an enum-like
// custom-ident list, e.g. `export type ThemeModeSyntax = 'light' | 'dark';`.
// Not grouped/prefixed — these are TS type names, not object keys.
function buildSyntaxTypes(
  varNames: string[],
  properties: Map<string, PropertyRule> | undefined,
): Array<{ name: string; values: string[] }> {
  if (!properties) return [];
  const byName = new Map<string, string[]>();
  for (const name of varNames) {
    const values = parseEnumSyntax(properties.get(name)?.syntax ?? '');
    // No type for a name that doesn't make an identifier (`--🎨`).
    if (values && IDENTIFIER_RE.test(syntaxTypeName(name))) byName.set(syntaxTypeName(name), values);
  }
  return [...byName].map(([name, values]) => ({ name, values }));
}

function renderSyntaxTypeLines(types: Array<{ name: string; values: string[] }>): string[] {
  return types.map(({ name, values }) => `export type ${name} = ${values.map((v) => `'${escapeSingleQuoted(v)}'`).join(' | ')};`);
}

// Builds the trailing `export type` blocks (CssVarName, then syntax enum
// types) as separate blocks, so callers can join them with the blank-line
// convention that fits their output (generateCode vs generateDeclaration).
function buildTailBlocks(
  varNames: string[],
  group: boolean | undefined,
  properties: Map<string, PropertyRule> | undefined,
): string[][] {
  const blocks: string[][] = [];
  if (!group) blocks.push(['export type CssVarName = keyof typeof cssVars;']);
  const syntaxLines = renderSyntaxTypeLines(buildSyntaxTypes(varNames, properties));
  if (syntaxLines.length > 0) blocks.push(syntaxLines);
  return blocks;
}

function renderEntryLines(
  entries: Entry[],
  indent: string,
  lineFor: (key: string, name: string) => string,
): string[] {
  return entries.flatMap((entry) => [
    ...renderJsDoc(entryTags(entry), indent),
    `${indent}${lineFor(entry.key, entry.name)}`,
  ]);
}

function renderGroupedBlock(
  varNames: string[],
  options: GeneratorOptions,
  indent: string,
  closeSuffix: string,
  lineFor: (key: string, name: string) => string,
): string[] {
  const { groups, ungrouped } = buildGroupedEntries(varNames, options);
  // Not `lines.push(...entries)`: a call's arguments go on the stack, which
  // overflows at some 100k lines.
  return [
    ...groups.flatMap((group) => [
      `${indent}${group.key}: {`,
      ...renderEntryLines(group.entries, indent + '  ', lineFor),
      `${indent}}${closeSuffix}`,
    ]),
    ...renderEntryLines(ungrouped, indent, lineFor),
  ];
}

function assertGroupPrefixCompatible(prefix: string | undefined, group: boolean | undefined): void {
  if (group && prefix) {
    throw new Error('css-typed-vars: the "group" option cannot be combined with "prefix".');
  }
}

const codeLineFor = (key: string, name: string) => `${key}: 'var(${name})',`;
const declarationLineFor = (key: string, name: string) => `${key}: 'var(${name})';`;

export interface GeneratorOptions {
  prefix?: string;
  naming?: NamingConvention;
  /** Declared value per var name, emitted as a `@default` JSDoc tag. */
  declarations?: Map<string, string>;
  group?: boolean;
  /** `@property` rules per var name, emitted as `@syntax` JSDoc tags and enum union types. */
  properties?: Map<string, PropertyRule>;
  /** Also emit the `CssVarRef` type and `getCssVar`/`setCssVar`/`withFallback`/`varName` helpers. */
  helpers?: boolean;
  /** Per theme name, the values declared for it, emitted as `@theme <name> <value>` JSDoc tags. */
  themes?: Map<string, Map<string, string>>;
  /** CSS doc comments per var name, emitted as the JSDoc description and `@deprecated` tag. */
  docs?: Map<string, VarDoc>;
}

type LegacyArgs = [
  prefix?: string,
  naming?: NamingConvention,
  declarations?: Map<string, string>,
  group?: boolean,
  properties?: Map<string, PropertyRule>,
];

// Accepts both the options object and the legacy positional arguments
// (`prefix, naming, declarations, group, properties`).
function normalizeOptions(args: [GeneratorOptions?] | LegacyArgs): GeneratorOptions {
  const [first] = args;
  if (first !== null && typeof first === 'object') return first;
  const [prefix, naming, declarations, group, properties] = args as LegacyArgs;
  return { prefix, naming, declarations, group, properties };
}

function renderEntries(
  varNames: string[],
  options: GeneratorOptions,
  closeSuffix: string,
  lineFor: (key: string, name: string) => string,
): string[] {
  assertGroupPrefixCompatible(options.prefix, options.group);
  return options.group
    ? renderGroupedBlock(varNames, options, '  ', closeSuffix, lineFor)
    : renderEntryLines(buildEntries(varNames, options), '  ', lineFor);
}

// The var names that actually end up in the generated object, in output
// order — key collisions and group/standalone conflicts drop some.
function emittedNames(varNames: string[], options: GeneratorOptions): string[] {
  if (!options.group) return buildEntries(varNames, options).map((e) => e.name);
  const { groups, ungrouped } = buildGroupedEntries(varNames, options);
  return [...groups.flatMap((g) => g.entries), ...ungrouped].map((e) => e.name);
}

// `CssVarRef` is the union of every generated `'var(--name)'` value, so the
// helpers accept `cssVars.<key>` directly regardless of naming/prefix/group.
function renderRefType(varNames: string[], options: GeneratorOptions): string {
  const refs = emittedNames(varNames, options).map((name) => `'var(${name})'`);
  return `export type CssVarRef = ${refs.length > 0 ? refs.join(' | ') : 'never'};`;
}

// `ref.slice(4, -1)` turns `var(--name)` back into `--name`; `withFallback`
// inserts `, <fallback>` before the closing paren, keeping a literal type, and
// `varName` returns that `--name` typed as the exact literal.
const HELPERS_TS = [
  'export function getCssVar(ref: CssVarRef, el: Element = document.documentElement): string {',
  '  return getComputedStyle(el).getPropertyValue(ref.slice(4, -1)).trim();',
  '}',
  '',
  'export function setCssVar(ref: CssVarRef, value: string, el: HTMLElement = document.documentElement): void {',
  '  el.style.setProperty(ref.slice(4, -1), value);',
  '}',
  '',
  'export type CssVarWithFallback<R extends CssVarRef, F extends string | number> = R extends `var(${infer N})` ? `var(${N}, ${F})` : never;',
  '',
  'export function withFallback<R extends CssVarRef, F extends string | number>(ref: R, fallback: F): CssVarWithFallback<R, F> {',
  '  return `${ref.slice(0, -1)}, ${fallback})` as CssVarWithFallback<R, F>;',
  '}',
  '',
  'export type CssVarProperty<R extends CssVarRef> = R extends `var(${infer N})` ? N : never;',
  '',
  'export function varName<R extends CssVarRef>(ref: R): CssVarProperty<R> {',
  '  return ref.slice(4, -1) as CssVarProperty<R>;',
  '}',
];

const HELPERS_JS = [
  'export function getCssVar(ref, el = document.documentElement) {',
  '  return getComputedStyle(el).getPropertyValue(ref.slice(4, -1)).trim();',
  '}',
  '',
  'export function setCssVar(ref, value, el = document.documentElement) {',
  '  el.style.setProperty(ref.slice(4, -1), value);',
  '}',
  '',
  'export function withFallback(ref, fallback) {',
  '  return `${ref.slice(0, -1)}, ${fallback})`;',
  '}',
  '',
  'export function varName(ref) {',
  '  return ref.slice(4, -1);',
  '}',
];

// The same helpers without an `export`, for a CommonJS output.
const HELPERS_CJS = HELPERS_JS.map((line) => line.replace(/^export function /, 'function '));

const HELPERS_DTS = [
  'export declare function getCssVar(ref: CssVarRef, el?: Element): string;',
  'export declare function setCssVar(ref: CssVarRef, value: string, el?: HTMLElement): void;',
  'export type CssVarWithFallback<R extends CssVarRef, F extends string | number> = R extends `var(${infer N})` ? `var(${N}, ${F})` : never;',
  'export declare function withFallback<R extends CssVarRef, F extends string | number>(ref: R, fallback: F): CssVarWithFallback<R, F>;',
  'export type CssVarProperty<R extends CssVarRef> = R extends `var(${infer N})` ? N : never;',
  'export declare function varName<R extends CssVarRef>(ref: R): CssVarProperty<R>;',
];

export function generateCode(varNames: string[], options?: GeneratorOptions): string;
/** @deprecated Pass a `GeneratorOptions` object as the second argument instead. */
export function generateCode(varNames: string[], ...args: LegacyArgs): string;
export function generateCode(varNames: string[], ...args: [GeneratorOptions?] | LegacyArgs): string {
  const options = normalizeOptions(args);
  const entries = renderEntries(varNames, options, ',', codeLineFor);
  const blocks = buildTailBlocks(varNames, options.group, options.properties);
  if (options.helpers) blocks.push([renderRefType(varNames, options)], HELPERS_TS);
  const tailBody = blocks.flatMap((block, i) => (i === 0 ? block : ['', ...block]));
  return [
    '// generated — do not edit',
    'export const cssVars = {',
    ...entries,
    '} as const;',
    ...(tailBody.length > 0 ? ['', ...tailBody] : []),
    '',
  ].join('\n');
}

export function generateJs(varNames: string[], options?: GeneratorOptions): string;
/** @deprecated Pass a `GeneratorOptions` object as the second argument instead. */
export function generateJs(varNames: string[], ...args: LegacyArgs): string;
export function generateJs(varNames: string[], ...args: [GeneratorOptions?] | LegacyArgs): string {
  const options = normalizeOptions(args);
  const entries = renderEntries(varNames, options, ',', codeLineFor);
  return [
    '// generated — do not edit',
    'export const cssVars = {',
    ...entries,
    '};',
    ...(options.helpers ? ['', ...HELPERS_JS] : []),
    '',
  ].join('\n');
}

// A CommonJS output for a `.cjs` target: the same object, but with
// `module.exports` rather than ESM `export`, so `require()` can load it.
export function generateCjs(varNames: string[], options?: GeneratorOptions): string;
/** @deprecated Pass a `GeneratorOptions` object as the second argument instead. */
export function generateCjs(varNames: string[], ...args: LegacyArgs): string;
export function generateCjs(varNames: string[], ...args: [GeneratorOptions?] | LegacyArgs): string {
  const options = normalizeOptions(args);
  const entries = renderEntries(varNames, options, ',', codeLineFor);
  const helperNames = options.helpers ? ['getCssVar', 'setCssVar', 'withFallback', 'varName'] : [];
  const exported = ['cssVars', ...helperNames].join(', ');
  return [
    '// generated — do not edit',
    "'use strict';",
    'const cssVars = {',
    ...entries,
    '};',
    ...(options.helpers ? ['', ...HELPERS_CJS] : []),
    '',
    `module.exports = { ${exported} };`,
    '',
  ].join('\n');
}

export function generateDeclaration(varNames: string[], options?: GeneratorOptions): string;
/** @deprecated Pass a `GeneratorOptions` object as the second argument instead. */
export function generateDeclaration(varNames: string[], ...args: LegacyArgs): string;
export function generateDeclaration(varNames: string[], ...args: [GeneratorOptions?] | LegacyArgs): string {
  const options = normalizeOptions(args);
  const entries = renderEntries(varNames, options, ';', declarationLineFor);
  const blocks = buildTailBlocks(varNames, options.group, options.properties);
  if (options.helpers) blocks.push([renderRefType(varNames, options)], HELPERS_DTS);
  const tailBody = blocks.flatMap((block, i) => (i === 0 ? block : ['', ...block]));
  return [
    'export declare const cssVars: {',
    ...entries,
    '};',
    ...tailBody,
    '',
  ].join('\n');
}

// `@property` syntax -> DTCG `$type`, for the syntaxes with a direct counterpart.
const TOKEN_TYPES: Record<string, string> = {
  '<color>': 'color',
  '<length>': 'dimension',
  '<length-percentage>': 'dimension',
  '<number>': 'number',
  '<integer>': 'number',
  '<time>': 'duration',
};

const VAR_REF_RE = new RegExp(`^var\\(\\s*(${NAME})\\s*\\)$`);

interface DesignToken {
  $value: string;
  $type?: string;
  $description?: string;
  $deprecated?: string | true;
  $extensions?: { 'css-typed-vars': { themes: Record<string, string> } };
}

// Emits a W3C Design Tokens (DTCG) JSON document. Token keys follow the same
// naming/prefix/group rules as the generated object. A var's `$value` is its
// declared value, falling back to its `@property` initial-value; a var with
// neither (declared only inside a theme) has no default and is left out.
export function generateTokens(varNames: string[], options: GeneratorOptions = {}): string {
  assertGroupPrefixCompatible(options.prefix, options.group);
  const tokens = emittedNames(varNames, options).flatMap((name) => {
    const meta = entryMeta(name, options);
    const value = meta.value ?? options.properties?.get(name)?.initialValue;
    return value === undefined ? [] : [{ meta, value, path: computeKeyPath(name, options.prefix, options.naming, options.group) }];
  });
  const paths = new Map(tokens.map(({ meta, path }) => [meta.name, path]));
  // A value that's exactly `var(--other)` becomes a DTCG alias (`{path.to.other}`)
  // when --other is itself a token in this document.
  const resolve = (value: string): string => {
    const target = paths.get(VAR_REF_RE.exec(value.trim())?.[1] ?? '');
    return target ? `{${target.join('.')}}` : value;
  };

  // A null-prototype object, so an own key like `__proto__` (or an inherited
  // name such as `constructor`) is written as a plain own property rather than
  // reaching `Object.prototype` — no prototype pollution.
  const root: Record<string, DesignToken | Record<string, DesignToken>> = Object.create(null);
  for (const { meta, value, path } of tokens) {
    const token: DesignToken = { $value: resolve(value) };
    const type = meta.syntax && TOKEN_TYPES[unquoteCssString(meta.syntax).trim()];
    if (type) token.$type = type;
    if (meta.doc?.description) token.$description = meta.doc.description;
    if (meta.doc?.deprecated) token.$deprecated = meta.doc.deprecated;
    if (meta.themes) {
      const themes = Object.fromEntries(meta.themes.map(([theme, themeValue]) => [theme, resolve(themeValue)]));
      token.$extensions = { 'css-typed-vars': { themes } };
    }
    const [key, leaf] = path;
    if (leaf === undefined) {
      root[key] = token;
    } else {
      // Only an own key is a group: an inherited name (`__proto__`,
      // `constructor`) must start a null-prototype group of its own.
      const existing = Object.prototype.hasOwnProperty.call(root, key) ? root[key] : null;
      const group = (existing ?? (root[key] = Object.create(null))) as Record<string, DesignToken>;
      group[leaf] = token;
    }
  }
  return JSON.stringify(root, null, 2) + '\n';
}
