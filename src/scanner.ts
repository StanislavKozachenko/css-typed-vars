import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import picomatch from 'picomatch';
import { escapePath, glob } from 'tinyglobby';
import { parseThemedDeclarations, type ThemedDeclarations, Rank, parsePropertyRules, parseVarReferences, parseDeclaredNames, parseSourceVarReferences, parseSourceDeclaredNames, type CssSyntax, type PropertyRule, type VarDoc, type VarReference } from './parser.js';

// An absolute glob is usually put together from a real directory
// (`join(__dirname, 'src/**/*.css')`), whose name isn't meant as a pattern:
// escapes the leading directories that exist as they're written, so that the
// parentheses of `/projects/my (app)/src/**/*.css` match themselves.
function escapeRealDirs(pattern: string): string {
  const [, negation, path] = /^(!?)(.*)$/s.exec(pattern)!;
  if (!/^(?:[A-Za-z]:)?\//.test(path)) return pattern;
  let end = 0;
  for (let slash = path.indexOf('/', 1); slash !== -1; slash = path.indexOf('/', slash + 1)) {
    const dir = path.slice(0, slash);
    if (/[^\w\s./:-]/.test(dir.slice(end)) && !existsSync(dir)) break;
    end = slash;
  }
  return negation + escapePath(path.slice(0, end)) + path.slice(end);
}

export const normalizePattern = (pattern: string): string => escapeRealDirs(pattern.replace(/\\/g, '/'));

// The static directory a normalized glob is rooted at (or the path, when it's no
// glob), and the rest of it. The escapes of escapeRealDirs, the only backslashes
// there are, end in that directory: they're removed here, and not left to
// picomatch, which takes an escaped brace (`/a\{b\}/*.css`) for the end of it.
export function scanGlob(pattern: string): { base: string; glob: string; isGlob: boolean } {
  const lastEscape = pattern.lastIndexOf('\\');
  if (lastEscape === -1) return picomatch.scan(pattern);
  const restAt = pattern.indexOf('/', lastEscape);
  const { base, glob, isGlob } = picomatch.scan(pattern.slice(restAt));
  return { base: posix.join(pattern.slice(0, restAt).replace(/\\(.)/g, '$1'), base), glob, isGlob };
}

function normalizePatterns(patterns: string | string[]): string[] {
  return (Array.isArray(patterns) ? patterns : [patterns]).map(normalizePattern);
}

// A blank selector (or theme selector) is not "no selector": an empty selector
// pattern matches every rule, so it would silently read variables from the
// whole stylesheet — or put them all in one theme. Likewise a blank theme name
// would name a theme that can't be selected. Reject both, wherever the options
// come from (API, plugin or CLI), instead of scanning the wrong blocks.
export function selectorOptionsError(selectors: string[] | undefined, themes: Record<string, string>): string | null {
  if (selectors?.some((selector) => selector.trim() === '')) {
    return '"selectors" must not contain an empty selector.';
  }
  for (const [name, selector] of Object.entries(themes)) {
    if (name.trim() === '') return '"themes" must not contain an empty theme name.';
    if (selector.trim() === '') return `"themes" must not contain an empty selector (theme ${JSON.stringify(name)}).`;
  }
  return null;
}

// A negated glob (`!vendor/**`) excludes; `!(...)` is an extglob, whose `!` is
// part of the pattern, not a negation. A leading `!` in `exclude` is no
// re-include: the scan's own globber reads such a pattern as no exclusion at
// all, so it's dropped here too — picomatch would instead read it as "match
// everything but this", flipping the exclude into its opposite.
export const isNegatedGlob = (pattern: string): boolean => pattern.startsWith('!') && pattern[1] !== '(';

// The syntax a file is written in, from its extension. Anything unrecognized
// is read as SCSS: `//` is a line comment there, as it has always been.
export function syntaxFor(file: string): CssSyntax {
  const lower = file.toLowerCase();
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.less')) return 'less';
  return 'scss';
}

// Orders a glob's matches: a directory's files before its subdirectories',
// each alphabetically — so `styles/tokens.css` comes before `styles/themes/dark.css`.
function comparePaths(a: string, b: string): number {
  const as = a.split('/');
  const bs = b.split('/');
  for (let i = 0; i < Math.min(as.length, bs.length); i++) {
    if (as[i] === bs[i]) continue;
    const aIsFile = i === as.length - 1;
    const bIsFile = i === bs.length - 1;
    if (aIsFile !== bIsFile) return aIsFile ? -1 : 1;
    return as[i] < bs[i] ? -1 : 1;
  }
  return as.length - bs.length;
}

// The ignore globs for files outside the working directory: `**/vendor/**` has
// to exclude from `../ui/**/*.css` too, but `**` doesn't match the `..` of a
// relative path, so it's repeated after each number of `../` up to what `path`
// (a file or a glob) starts with. A glob without a leading `**/` is left as it is: `vendor/**`
// is the working directory's own.
export function ignoreFor(path: string, ignore: string[]): string[] {
  const anywhere = ignore.filter((glob) => glob.startsWith('**/'));
  const result = [...ignore];
  const parents = /^(?:\.\.\/)*/.exec(posix.normalize(path))![0];
  for (let prefix = '../'; prefix.length <= parents.length; prefix += '../') result.push(...anywhere.map((glob) => prefix + glob));
  return result;
}

// Ignore globs are matched against a path in the same form as the glob that
// found it: relative to the working directory, or absolute for an absolute
// glob — so `**/vendor/**` excludes from `/abs/styles/**/*.css` too.
async function globFiles(pattern: string, ignore: string[]): Promise<string[]> {
  if (!/^(?:[A-Za-z]:)?\//.test(pattern)) {
    return glob(pattern, { absolute: true, ignore: ignoreFor(pattern, ignore), expandDirectories: false });
  }
  // tinyglobby would walk from the working directory and match the absolute
  // glob against real directory names, missing one written through a Windows
  // 8.3 short name (`C:/Users/LONGNA~1/...`, as os.tmpdir() returns): walk
  // from the glob's static base instead, and apply the ignore globs here.
  const { base, glob: rest, isGlob } = scanGlob(pattern);
  const [cwd, relativeGlob] = isGlob ? [base, rest] : [posix.dirname(base), posix.basename(base)];
  const matches = await glob(relativeGlob, { cwd, absolute: true, expandDirectories: false });
  if (ignore.length === 0) return matches;
  const isIgnored = picomatch(ignore, { dot: true });
  return matches.filter((file) => !isIgnored(file));
}

// The files the globs match, absolute, in the order they're read — which
// decides the value that wins for a variable declared in several files: globs
// in the given order (a file matched again by a later glob moves there), and
// each glob's matches ordered by comparePaths. Negated globs (`!vendor/**`)
// exclude files from all of them, like `exclude`.
export async function findFiles(patterns: string | string[], exclude?: string | string[]): Promise<string[]> {
  const normalized = normalizePatterns(patterns);
  const ignore = [
    // A leading `!` in `exclude` is no re-include (see isNegatedGlob): such a
    // pattern is read as no exclusion at all — for a relative glob, which the
    // globber itself drops, and for an absolute one, whose ignores picomatch
    // would otherwise read as a negation.
    ...(exclude ? normalizePatterns(exclude).filter((p) => !isNegatedGlob(p)) : []),
    ...normalized.filter((p) => p.startsWith('!')).map((p) => p.slice(1)),
  ];
  const perGlob = await Promise.all(normalized.filter((p) => !p.startsWith('!')).map((p) => globFiles(p, ignore)));
  const files = perGlob.flatMap((matches) => matches.sort(comparePaths));
  // Keep each file's last occurrence.
  return [...new Set(files.reverse())].reverse();
}

// A one-line message for a glob that matched no file: most likely a mistyped
// glob, or one that's relative to another directory than the working one.
export function noFilesMatchedMessage(option: string, patterns: string | string[], cwd = process.cwd()): string {
  const globs = (Array.isArray(patterns) ? patterns : [patterns]).map((p) => `"${p.replace(/\\/g, '/')}"`).join(', ');
  return `css-typed-vars: no files matched ${option} ${globs} (relative to ${cwd.replace(/\\/g, '/')}).`;
}

interface CompiledGlobs {
  /** Relative globs, as `relativeGlob` writes them. */
  relative: string[];
  absolute: string[];
  /** Whether a path is excluded from the relative globs. */
  isIgnored: (fromCwd: string, absolute: string) => boolean;
  /** Whether a path is excluded from the absolute globs. */
  isIgnoredAbsolute: (absolute: string) => boolean;
}

// The include and ignore globs of a scan. Each glob is matched against a path in
// its own form, and so are the ignore globs, as globFiles does: `**/dist/**`
// mustn't exclude the files of `src/**/*.css` because the project itself is
// somewhere below a `dist`.
function compileGlobs(patterns: string | string[], exclude: string | string[] | undefined, cwd: string, keepIgnore = (_glob: string) => true): CompiledGlobs {
  const normalized = normalizePatterns(patterns);
  // A negated glob (`!vendor/**`) excludes, as in findFiles — picomatch would
  // read it as "anything but vendor/**", matching every other file. A leading
  // `!` in `exclude` is no re-include, here as there: such a pattern excludes
  // nothing, instead of flipping picomatch's check into a match-everything-else
  // that rejects every file.
  const ignore = [
    ...(exclude ? normalizePatterns(exclude).filter((p) => !isNegatedGlob(p)) : []),
    ...normalized.filter((p) => p.startsWith('!')).map((p) => p.slice(1)),
  ].map((p) => posix.normalize(p)).filter(keepIgnore);
  const include = normalized.filter((p) => !p.startsWith('!'));
  const matchesAny = picomatch(ignore, { dot: true });
  const matchesAbsolute = picomatch(ignore.filter((p) => isAbsolute(p)), { dot: true });
  // Compiled once per number of leading `../`, not once per file.
  const matchers = new Map<string, (path: string) => boolean>();
  const matchesRelative = (path: string): boolean => {
    const parents = /^(?:\.\.\/)*/.exec(path)![0];
    let matcher = matchers.get(parents);
    if (!matcher) matchers.set(parents, matcher = picomatch(ignoreFor(path, ignore), { dot: true }));
    return matcher(path);
  };
  return {
    relative: include.filter((p) => !isAbsolute(p)).map((p) => relativeGlob(p, cwd)),
    absolute: include.filter((p) => isAbsolute(p)).map((p) => posix.normalize(p)),
    isIgnored: (fromCwd, absolute) => matchesRelative(fromCwd) || matchesAbsolute(absolute),
    isIgnoredAbsolute: matchesAny,
  };
}

// Builds a predicate telling whether a file (absolute, or relative to `cwd`)
// is one the given globs would scan — so a watcher can react to exactly the
// files a scan reads. Patterns are relative to `cwd`, like the scans' globs.
export function createFileMatcher(
  patterns: string | string[],
  exclude?: string | string[],
  cwd: string = process.cwd(),
): (file: string) => boolean {
  const globs = compileGlobs(patterns, exclude, cwd);
  const isIncluded = picomatch(globs.relative);
  const isIncludedAbsolute = picomatch(globs.absolute);
  return (file) => {
    const absolute = resolve(cwd, file).replace(/\\/g, '/');
    const fromCwd = relative(cwd, absolute).replace(/\\/g, '/');
    return (isIncluded(fromCwd) && !globs.isIgnored(fromCwd, absolute))
      || (isIncludedAbsolute(absolute) && !globs.isIgnoredAbsolute(absolute));
  };
}

// Builds a predicate telling whether everything below a directory is excluded
// (`**/node_modules/**`), so a watcher needn't go into it.
export function createExcludedDirMatcher(
  patterns: string | string[],
  exclude?: string | string[],
  cwd: string = process.cwd(),
): (dir: string) => boolean {
  // `vendor/**` matches `vendor` itself too; `vendor/*.css` says nothing about its subdirectories.
  const globs = compileGlobs(patterns, exclude, cwd, (glob) => glob.endsWith('/**'));
  return (dir) => {
    const absolute = resolve(cwd, dir).replace(/\\/g, '/');
    const fromCwd = relative(cwd, absolute).replace(/\\/g, '/');
    return (globs.relative.length === 0 || globs.isIgnored(fromCwd, absolute))
      && (globs.absolute.length === 0 || globs.isIgnoredAbsolute(absolute));
  };
}

// A relative glob as `path.relative` would write the files it matches, since
// that's what it's compared with: `./styles//*.css` is `styles/*.css`, and
// `../../packages/ui/*.css` in `packages/app` is `../ui/*.css`.
function relativeGlob(pattern: string, cwd: string): string {
  const normalized = posix.normalize(pattern);
  if (!normalized.startsWith('../')) return normalized;
  const { base, glob, isGlob } = picomatch.scan(normalized);
  const dir = relative(cwd, resolve(cwd, isGlob ? base : normalized)).replace(/\\/g, '/');
  return isGlob ? posix.join(dir, glob) : dir;
}

export interface WatchRoot {
  /** Absolute directory a glob is rooted at. */
  dir: string;
  /** How many directory levels below `dir` a match can be (0: directly inside), or undefined for any. */
  depth?: number;
}

// The static directory each glob is rooted at (`../shared/**/*.css` -> `../shared`),
// absolute and deduplicated — what a watcher needs to cover to see every file
// the globs can match, without relying on it supporting glob patterns — and
// how deep below it a match can be (`styles/*.css` -> 0, `src/**/*.css` -> any),
// so a watcher doesn't descend into directories that can't hold one (node_modules).
export function globWatchRoots(patterns: string | string[], cwd: string = process.cwd()): WatchRoot[] {
  const roots = new Map<string, number | undefined>();
  for (const pattern of normalizePatterns(patterns)) {
    // A negated glob only excludes: there's nothing to watch for it.
    if (pattern.startsWith('!')) continue;
    const { base, glob, isGlob } = scanGlob(pattern);
    // A plain file path: watch its directory, so the file is seen even when it's created later.
    const dir = resolve(cwd, isGlob ? base || '.' : dirname(base));
    // `**`, or a brace spanning directories (`{a/b,c}`), can match at any depth.
    const depth = !isGlob ? 0 : /\*\*|\{[^}]*\//.test(glob) ? undefined : glob.split('/').length - 1;
    const previous = roots.get(dir);
    const unlimited = (roots.has(dir) && previous === undefined) || depth === undefined;
    roots.set(dir, unlimited ? undefined : Math.max(previous ?? 0, depth));
  }
  return [...roots].map(([dir, depth]) => (depth === undefined ? { dir } : { dir, depth }));
}

export function globBaseDirs(patterns: string | string[], cwd: string = process.cwd()): string[] {
  return globWatchRoots(patterns, cwd).map((root) => root.dir);
}

export interface ScannedCss {
  declarations: Map<string, string>;
  properties: Map<string, PropertyRule>;
  /** Per theme name (from the `themes` option), the values declared for it. Empty without `themes`. */
  themes: Map<string, Map<string, string>>;
  /** `/** ... *\/` doc comments placed directly before a declaration. */
  docs: Map<string, VarDoc>;
  /** Every file the globs matched, absolute — what the scan's result depends on. */
  files: string[];
}

// Every var name found, sorted — base declarations plus any declared only
// inside a theme block, or registered by an `@property` rule alone.
export function collectVarNames(scanned: ScannedCss): string[] {
  const names = new Set(scanned.declarations.keys());
  for (const values of scanned.themes.values()) {
    for (const name of values.keys()) names.add(name);
  }
  for (const name of scanned.properties.keys()) names.add(name);
  return [...names].sort();
}

type ParsedFile = ThemedDeclarations & { properties: Map<string, PropertyRule> };

// What each file was last parsed to. A watcher rescans every file whenever one
// changes; a file whose content and options are the same as last time doesn't
// need parsing again, which is most of a rescan's time on a large project.
const parsedFiles = new Map<string, { css: string; options: string; parsed: ParsedFile }>();

function parseFile(file: string, css: string, selectors: string[] | undefined, themes: Record<string, string>): ParsedFile {
  const syntax = syntaxFor(file);
  const options = JSON.stringify([selectors ?? [], Object.entries(themes), syntax]);
  const cached = parsedFiles.get(file);
  if (cached && cached.css === css && cached.options === options) return cached.parsed;
  const parsed = { ...parseThemedDeclarations(css, selectors, themes, syntax), properties: parsePropertyRules(css, syntax) };
  parsedFiles.set(file, { css, options, parsed });
  return parsed;
}

// Reads are run concurrently for speed, but merged sequentially in findFiles'
// order, so a name declared in multiple files always resolves to the same
// "last file wins" value regardless of I/O timing — short of a value of a
// lower rank (see Rank), which doesn't replace one from an earlier file: a
// conditional one, or one in a cascade layer against an unlayered one. Each
// matched file is read exactly once and parsed for both declarations and
// @property rules, so callers needing both never double up on file I/O.
export async function scanCss(
  patterns: string | string[],
  exclude?: string | string[],
  selectors?: string[],
  themes: Record<string, string> = {},
): Promise<ScannedCss> {
  const problem = selectorOptionsError(selectors, themes);
  if (problem) throw new Error(`css-typed-vars: ${problem}`);
  const files = await findFiles(patterns, exclude);
  const perFile = await Promise.all(
    files.map(async (file) => {
      let css: string;
      try {
        css = await readFile(file, 'utf8');
      } catch (err) {
        console.warn(`css-typed-vars: skipping "${file}": ${(err as Error).message}`);
        return null;
      }
      const parsed = parseFile(file, css, selectors, themes);
      for (const name of parsed.skipped) {
        console.warn(`css-typed-vars: skipping "${name}" in "${file}": a name that needs an escape isn't supported.`);
      }
      return parsed;
    }),
  );
  const declarations = new Map<string, string>();
  const ranks = new Map<string, Rank>();
  const properties = new Map<string, PropertyRule>();
  const themeValues = new Map(Object.keys(themes).map((theme) => [theme, new Map<string, string>()]));
  const docs = new Map<string, VarDoc>();
  // The rank of the declaration each kept doc came from, to drop a doc that a
  // higher-ranked (but docless) winner outranks.
  const docRanks = new Map<string, Rank>();
  // Names that have a base declaration in some file. A name found only in
  // theme blocks gets its doc from the theme block; every other name's doc
  // follows whichever base declaration wins the merge below.
  const declaredNames = new Set<string>();
  for (const result of perFile) {
    if (!result) continue;
    for (const name of result.declarations.keys()) declaredNames.add(name);
  }
  for (const result of perFile) {
    if (!result) continue;
    for (const [name, value] of result.declarations) {
      const rank = result.ranks.get(name) ?? Rank.Plain;
      if ((ranks.get(name) ?? Rank.Conditional) > rank) continue;
      declarations.set(name, value);
      ranks.set(name, rank);
      // The doc has to describe the declaration that won: a losing
      // declaration's doc (an earlier file's, or a theme block's) is dropped.
      // A docless winner keeps the nearest earlier winner's doc when it's of
      // the same rank, so a plain override with no comment doesn't erase the
      // documentation — but a lower-ranked (conditional) doc doesn't survive a
      // higher-ranked winner.
      const doc = result.docs.get(name);
      if (doc) {
        docs.set(name, doc);
        docRanks.set(name, rank);
      } else if ((docRanks.get(name) ?? Rank.Conditional) < rank) {
        docs.delete(name);
        docRanks.delete(name);
      }
    }
    for (const [name, rule] of result.properties) properties.set(name, rule);
    for (const [theme, values] of result.themes) {
      for (const [name, value] of values) themeValues.get(theme)!.set(name, value);
    }
  }
  // A name declared only in theme blocks keeps the theme block's doc; the last
  // file read wins, as for the values themselves.
  for (const result of perFile) {
    if (!result) continue;
    for (const [name, doc] of result.docs) {
      if (!declaredNames.has(name)) docs.set(name, doc);
    }
  }
  return { declarations, properties, themes: themeValues, docs, files };
}

export async function scanVarDeclarations(
  patterns: string | string[],
  exclude?: string | string[],
  selectors?: string[],
): Promise<Map<string, string>> {
  return (await scanCss(patterns, exclude, selectors)).declarations;
}

export async function scanVarNames(
  patterns: string | string[],
  exclude?: string | string[],
  selectors?: string[],
): Promise<string[]> {
  return collectVarNames(await scanCss(patterns, exclude, selectors));
}

// Matches `cssVars.foo` (dot access) and `cssVars['foo']`/`cssVars["foo"]` (bracket
// access) in source text, also through a renamed import in the same file
// (`import { cssVars as vars } ...` -> `vars.foo`), optional chaining
// (`cssVars?.foo`) and destructuring (`const { foo } = cssVars`). Textual, not AST-based — like
// the rest of this scanner — so it doesn't distinguish a real reference from one
// inside a comment or string, nor follow a re-export under another name.
const ROOT_RE = /\bcssVars\b/g;
// `import { a, cssVars as vars } from` / `import type { ... } from` / `import def, { ... } from`.
const IMPORT_RE = /\bimport\s+(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^}]*)\}\s*from\b/g;
const ALIAS_RE = /(?:^|,)\s*(?:type\s+)?cssVars\s+as\s+([A-Za-z_$][\w$]*)\s*(?=,|$)/g;

// `cssVars`, plus any local name it's imported under in this file.
function rootPattern(text: string): RegExp {
  const aliases = new Set<string>();
  for (const [, specifiers] of text.matchAll(IMPORT_RE)) {
    for (const [, alias] of specifiers.matchAll(ALIAS_RE)) aliases.add(alias);
  }
  if (aliases.size === 0) return ROOT_RE;
  // An alias must stand on its own: not part of a longer name, nor a property
  // (`obj.vars`) — a spread (`...vars`) isn't one.
  const names = [...aliases].map((alias) => alias.replace(/\$/g, '\\$')).join('|');
  return new RegExp(`${ROOT_RE.source}|(?<![\\w$]|(?<!\\.\\.)\\.)(?:${names})(?![\\w$])`, 'g');
}

// `.key`, `['key']`, or either through optional chaining (`?.key`, `?.['key']`).
const ACCESS_RE = /\s*(?:\??\.\s*([\p{ID_Start}_$][\p{ID_Continue}$]*)|(?:\?\.\s*)?\[\s*(['"`])((?:(?!\2).)*)\2\s*\])/uy;

function readAccess(text: string, from: number): { key: string; end: number } | null {
  ACCESS_RE.lastIndex = from;
  const match = ACCESS_RE.exec(text);
  if (!match) return null;
  // A template literal with an interpolation (`cssVars[\`color${name}\`]`) names no single key.
  if (match[2] === '`' && match[3].includes('${')) return null;
  return { key: match[1] ?? match[3], end: ACCESS_RE.lastIndex };
}

// `typeof cssVars[K]` / `typeof cssVars` is a type, not a use.
const TYPE_QUERY_RE = /\btypeof\s+$/;
// A declaration whose binding is the object itself (`export const cssVars =`,
// `export declare const cssVars:`) — not a use of it.
const DECLARATION_BEFORE_RE = /(?:^|[;{}\n])\s*(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+$/;

// Whether the mention at `[start, end)` is the binding of an import/export
// clause (`import { cssVars }`, `export { cssVars as x }`, `export type { ... }`,
// or `import cssVars from`), which doesn't use the object.
function isSpecifier(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start);
  const openBrace = before.lastIndexOf('{');
  if (openBrace !== -1 && !before.slice(openBrace).includes('}')) {
    // `import [default, ] {` / `export [type] {` — not `export default { ... }`.
    if (/(?:^|[;{}\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?$/.test(before.slice(0, openBrace))) return true;
  }
  return /(?:^|[;{}\n])\s*import\s+(?:type\s+)?$/.test(before) && /^\s*(?:,|\bfrom\b)/.test(text.slice(end));
}

function isDeclaration(text: string, start: number, end: number): boolean {
  return DECLARATION_BEFORE_RE.test(text.slice(0, start)) && /^\s*[:=]/.test(text.slice(end));
}

// Text with the content of quoted strings and comments blanked out (positions
// kept), so a `cssVars` that only appears there — a module path (`'./cssVars'`),
// a log message, a comment — isn't read as a whole-object use of the binding.
// Comments are blanked too so an apostrophe in one (`// don't`) can't be taken
// for the start of a string and hide the code after it.
function maskStringContent(text: string): string {
  const parts: string[] = [];
  let keptFrom = 0;
  const blank = (start: number, end: number): void => {
    if (start > keptFrom) parts.push(text.slice(keptFrom, start));
    parts.push(' '.repeat(Math.max(0, end - start)));
    keptFrom = end;
  };
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '/' && text[i + 1] === '/') {
      const newline = text.indexOf('\n', i);
      const end = newline === -1 ? text.length : newline;
      blank(i, end);
      i = end;
    } else if (char === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close === -1 ? text.length : close + 2;
      blank(i, end);
      i = end;
    } else if (char === '"' || char === "'" || char === '`') {
      let end = i + 1;
      while (end < text.length) {
        if (text[end] === '\\') {
          end += 2;
          continue;
        }
        if (text[end] === char) break;
        end++;
      }
      blank(i + 1, Math.min(end, text.length));
      i = end + 1;
    } else {
      i++;
    }
  }
  if (keptFrom < text.length) parts.push(text.slice(keptFrom));
  return parts.join('');
}

export interface CssVarsUsage {
  /** Every first-level key accessed (`cssVars.<key>`), with or without further access. */
  keys: Set<string>;
  /** First-level keys referenced as a whole, with no second-level access after them. */
  wholeKeys: Set<string>;
  /** Second-level accesses (`cssVars.<key>.<leaf>`), as `[key, leaf]` joined with `\0`. */
  paths: Set<string>;
  /**
   * Whether the object is used as a whole somewhere — `cssVars[key]`,
   * `Object.keys(cssVars)`, `{ ...cssVars }` — so that any key may be in use.
   */
  whole: boolean;
  /** Every source file the globs matched, absolute. */
  files: string[];
}

// One property of an object pattern: `key`, `key: alias`, `key = fallback` or `'quoted-key': alias`.
const PATTERN_KEY_RE = /^\s*(?:([\p{ID_Start}_$][\p{ID_Continue}$]*)|(['"`])((?:(?!\2).)*)\2)\s*(?:[:=]|$)/u;

// The keys of the object pattern that the expression starting at `at` is
// assigned to: `a` and `b` for the `cssVars` of `const { a, b: alias } = cssVars`.
// Empty when it isn't assigned to one. A nested pattern (`{ color: { primary } }`)
// and a `...rest` element aren't read.
function readPatternKeys(text: string, at: number): string[] {
  let i = at - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  // An assignment, not `==`, `!=`, `<=` or `>=`.
  if (text[i] !== '=' || '=!<>'.includes(text[i - 1])) return [];
  i--;
  while (i >= 0 && /\s/.test(text[i])) i--;
  if (text[i] !== '}') {
    // A type annotation may sit between the pattern and `=`:
    // `const { a }: Props = cssVars`. Step back over it, without crossing a
    // statement boundary, to the pattern's closing brace.
    let j = i;
    while (j >= 0 && !/[;{}\n]/.test(text[j]) && text[j] !== ':') j--;
    if (j < 0 || text[j] !== ':') return [];
    j--;
    while (j >= 0 && /\s/.test(text[j])) j--;
    if (text[j] !== '}') return [];
    i = j;
  }
  const open = text.lastIndexOf('{', i);
  if (open === -1) return [];
  // A type literal (`: { x: number }`) is preceded by `:`, not a binding keyword.
  let before = open - 1;
  while (before >= 0 && /\s/.test(text[before])) before--;
  if (before >= 0 && (text[before] === ':' || text[before] === '<')) return [];
  const body = text.slice(open + 1, i);
  if (body.includes('}')) return [];
  const keys: string[] = [];
  for (const part of body.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').split(',')) {
    const match = PATTERN_KEY_RE.exec(part);
    if (match) keys.push(match[1] ?? match[3]);
  }
  return keys;
}

function extractUsage(text: string, into: CssVarsUsage): void {
  const masked = maskStringContent(text);
  for (const root of text.matchAll(rootPattern(text))) {
    const first = readAccess(text, root.index + root[0].length);
    const second = first && readAccess(text, first.end);
    // Destructured from the object (`const { a } = cssVars`): like `cssVars.a`.
    // From one of its groups (`const { a } = cssVars.color`): like `cssVars.color.a`.
    const destructured = second ? [] : readPatternKeys(text, root.index);
    if (!first) {
      // A bare mention uses the object as a whole (`console.log(cssVars)`,
      // `const x = cssVars`, `cssVars[key]`) — unless it's only a binding (an
      // import/export specifier or a declaration), a `typeof` type query, or
      // part of a string.
      if (destructured.length === 0 && masked[root.index] !== ' '
        && !TYPE_QUERY_RE.test(text.slice(Math.max(0, root.index - 40), root.index))
        && !isSpecifier(text, root.index, root.index + root[0].length)
        && !isDeclaration(text, root.index, root.index + root[0].length)) {
        into.whole = true;
      }
      for (const key of destructured) {
        into.keys.add(key);
        into.wholeKeys.add(key);
      }
      continue;
    }
    into.keys.add(first.key);
    if (second) into.paths.add(`${first.key}\0${second.key}`);
    else if (destructured.length > 0) for (const leaf of destructured) into.paths.add(`${first.key}\0${leaf}`);
    else into.wholeKeys.add(first.key);
  }
}

// Scans source files (not CSS) for references to the generated `cssVars` object,
// one and two levels deep (the latter for grouped output). Backs the
// `prune`/`pruneCheck` unused-variable features.
export async function scanUsage(patterns: string | string[], exclude?: string | string[]): Promise<CssVarsUsage> {
  const files = await findFiles(patterns, exclude);
  const usage: CssVarsUsage = { keys: new Set(), wholeKeys: new Set(), paths: new Set(), whole: false, files };
  const texts = await Promise.all(
    files.map(async (file) => {
      try {
        return await readFile(file, 'utf8');
      } catch (err) {
        console.warn(`css-typed-vars: skipping "${file}": ${(err as Error).message}`);
        return '';
      }
    }),
  );
  for (const text of texts) extractUsage(text, usage);
  return usage;
}


export interface FileReference extends VarReference {
  file: string;
}

// Reads every matched CSS file once, returning all `var()` references (with
// their file), every custom property name declared across the files, and every
// file the globs matched. With `source`, the files are source code (TS/JSX,
// Vue, HTML, ...) instead, read with parseSourceVarReferences /
// parseSourceDeclaredNames.
export async function scanReferences(
  patterns: string | string[],
  exclude?: string | string[],
  source = false,
): Promise<{ references: FileReference[]; declared: Set<string>; files: string[] }> {
  const files = (await findFiles(patterns, exclude)).sort();
  const perFile = await Promise.all(
    files.map(async (file) => {
      try {
        return { file, css: await readFile(file, 'utf8') };
      } catch (err) {
        console.warn(`css-typed-vars: skipping "${file}": ${(err as Error).message}`);
        return null;
      }
    }),
  );
  const references: FileReference[] = [];
  const declared = new Set<string>();
  for (const result of perFile) {
    if (!result) continue;
    const syntax = syntaxFor(result.file);
    const refs = source ? parseSourceVarReferences(result.css) : parseVarReferences(result.css, syntax);
    const names = source ? parseSourceDeclaredNames(result.css) : parseDeclaredNames(result.css, syntax);
    for (const ref of refs) references.push({ ...ref, file: result.file });
    for (const name of names) declared.add(name);
  }
  return { references, declared, files };
}

// The set of first-level keys found to be in use.
export async function scanUsedKeys(patterns: string | string[], exclude?: string | string[]): Promise<Set<string>> {
  return (await scanUsage(patterns, exclude)).keys;
}
