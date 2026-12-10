import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeOutput, OutputError, sameGeneratedContent } from './write.js';
import { scanCss, scanUsage, collectVarNames, scanReferences, noFilesMatchedMessage, type FileReference } from './scanner.js';
import { generateCode, generateJs, generateCjs, generateDeclaration, generateTokens, warnOnCollisions, type NamingConvention, type GeneratorOptions } from './generator.js';
import { assertPruneCompatible, partitionUnused } from './prune.js';

export { parseVarNames, parseVarDeclarations, parsePropertyRules, parseThemedDeclarations, type PropertyRule, type ThemedDeclarations, type VarDoc, parseVarReferences, parseDeclaredNames, type VarReference } from './parser.js';
export { generateCode, generateJs, generateCjs, generateDeclaration, generateTokens } from './generator.js';
export { scanVarNames, scanVarDeclarations, scanCss, scanUsedKeys, scanReferences, type FileReference } from './scanner.js';
export type { NamingConvention, GeneratorOptions } from './generator.js';

export interface GenerateOptions {
  input: string | string[];
  /** `.ts`, `.js`/`.mjs`/`.cjs` (plus a matching `.d.ts`/`.d.mts`/`.d.cts`), `.d.ts` for the declarations alone, or `.json` for a W3C design tokens (DTCG) file. */
  output: string;
  exclude?: string | string[];
  prefix?: string;
  naming?: NamingConvention;
  selectors?: string[];
  /**
   * Theme name -> selector (`'[data-theme="dark"]'`) or `@media` prelude
   * (`'@media (prefers-color-scheme: dark)'`). Each theme's values are emitted as
   * `@theme <name> <value>` JSDoc tags, and kept out of the default value.
   */
  themes?: Record<string, string>;
  group?: boolean;
  /** Prune generated vars with no detected `cssVars.<key>` (or `cssVars.<group>.<key>`) usage. Requires `usage`. */
  prune?: boolean;
  /** Glob(s) of source files to scan for `cssVars` usage. Required when `prune` is true, or when calling `findUnusedVars`. */
  usage?: string | string[];
  usageExclude?: string | string[];
  /** Also emit the `CssVarRef` type and `getCssVar`/`setCssVar`/`withFallback`/`varName` helpers. */
  helpers?: boolean;
  /** Names (or `--prefix-*` patterns) that `findUndefinedRefs` shouldn't report, e.g. vars set from JS. */
  refsIgnore?: string[];
  /**
   * Glob(s) of source files (TS/JSX, Vue, HTML, ...) whose `var(--name)` references
   * (and Tailwind `bg-(--name)` shorthands) `findUndefinedRefs` also checks.
   */
  refsSource?: string | string[];
}

/** A CLI config file's options — like `GenerateOptions`, but anything may come from CLI flags instead. */
export type Config = Partial<GenerateOptions>;

/**
 * Types a config file's export (one target, or an array of targets):
 * `export default defineConfig({ input: 'src/styles/*.css', output: 'src/cssVars.ts' })`.
 */
export function defineConfig(config: Config): Config;
export function defineConfig(config: Config[]): Config[];
export function defineConfig(config: Config | Config[]): Config | Config[] {
  return config;
}

// Reports CSS variables with no detected `cssVars.<key>` usage in the given
// source files, without writing or pruning anything. Backs `--prune-check`.
export async function findUnusedVars(
  options: Pick<GenerateOptions, 'input' | 'exclude' | 'selectors' | 'themes' | 'prefix' | 'naming' | 'group' | 'usage' | 'usageExclude'>,
): Promise<string[]> {
  if (!options.usage) throw new Error('css-typed-vars: findUnusedVars requires "usage" (glob(s) of source files to scan).');
  const [scanned, usage] = await Promise.all([
    scanCss(options.input, options.exclude, options.selectors, options.themes),
    scanUsage(options.usage, options.usageExclude),
  ]);
  if (scanned.files.length === 0) throw new OutputError(noFilesMatchedMessage('input', options.input));
  if (usage.files.length === 0) throw new OutputError(noFilesMatchedMessage('usage', options.usage));
  const names = collectVarNames(scanned);
  return partitionUnused(names, usage, options).unused;
}

// A pattern ending in `*` matches by prefix (`--tw-*`); anything else exactly.
function matchesIgnore(name: string, patterns: string[]): boolean {
  return patterns.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern));
}

// Finds `var(--name)` references in the input CSS — and, with `refsSource`, in
// source files — whose `--name` isn't declared anywhere in the input (any block,
// or an `@property` rule) nor set by a source file itself. References with a
// fallback are included too, flagged with `hasFallback`. Backs `--lint-refs`.
export async function findUndefinedRefs(
  options: Pick<GenerateOptions, 'input' | 'exclude' | 'refsIgnore' | 'refsSource'>,
): Promise<FileReference[]> {
  const [css, source] = await Promise.all([
    scanReferences(options.input, options.exclude),
    options.refsSource ? scanReferences(options.refsSource, undefined, true) : null,
  ]);
  if (css.files.length === 0) throw new OutputError(noFilesMatchedMessage('input', options.input));
  if (source && source.files.length === 0) throw new OutputError(noFilesMatchedMessage('refsSource', options.refsSource!));
  const declared = new Set([...css.declared, ...(source?.declared ?? [])]);
  const ignore = options.refsIgnore ?? [];
  return [...css.references, ...(source?.references ?? [])]
    .filter((ref) => !declared.has(ref.name) && !matchesIgnore(ref.name, ignore));
}

interface ComputedOutput {
  outPath: string;
  content: string;
  dtsPath?: string;
  dtsContent?: string;
}

// Whether two paths point at the same file. Real paths are compared
// case-insensitively where the file system usually is (Windows, macOS) and
// strictly elsewhere; a path that doesn't exist yet (the output) falls back to
// `resolve`.
async function samePath(a: string, b: string): Promise<boolean> {
  const real = (path: string): Promise<string> => realpath(path).catch(() => resolve(path));
  const [left, right] = await Promise.all([real(a), real(b)]);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function computeOutputs(options: GenerateOptions): Promise<ComputedOutput> {
  assertPruneCompatible(options);
  const scanned = await scanCss(options.input, options.exclude, options.selectors, options.themes);
  // A glob that matched nothing is most likely a typo, and would otherwise read
  // as "no variables" and write an empty output.
  if (scanned.files.length === 0) throw new OutputError(noFilesMatchedMessage('input', options.input));
  const outPath = resolve(options.output);
  const jsExtMatch = /\.(m|c)?js$/i.exec(options.output);
  const ext = jsExtMatch?.[1]?.toLowerCase();
  const dtsPath = jsExtMatch
    ? outPath.slice(0, -jsExtMatch[0].length) + (ext === 'm' ? '.d.mts' : ext === 'c' ? '.d.cts' : '.d.ts')
    : undefined;
  // Generating would replace a stylesheet with code, losing it. Compare real
  // paths so a case variant or a symlink to an input is refused too, and check
  // the declaration sidecar written next to a JS output.
  const targets = dtsPath ? [outPath, dtsPath] : [outPath];
  for (const file of scanned.files) {
    for (const target of targets) {
      if (await samePath(file, target)) {
        throw new OutputError(`css-typed-vars: the output "${options.output}" is one of the input files — generating would overwrite it.`);
      }
    }
  }
  const { declarations, properties } = scanned;
  let names = collectVarNames(scanned);
  if (names.length === 0) {
    console.warn('css-typed-vars: no CSS custom properties found.');
  }
  warnOnCollisions(names, options.prefix, options.naming, options.group);

  if (options.prune) {
    const usage = await scanUsage(options.usage!, options.usageExclude);
    if (usage.files.length === 0) throw new OutputError(noFilesMatchedMessage('usage', options.usage!));
    const { used, unused } = partitionUnused(names, usage, options);
    if (unused.length > 0) {
      console.warn(`css-typed-vars: pruned ${unused.length} unused variable(s): ${unused.join(', ')}`);
    }
    names = used;
  }

  const generatorOptions: GeneratorOptions = {
    prefix: options.prefix,
    naming: options.naming,
    declarations,
    group: options.group,
    properties,
    helpers: options.helpers,
    themes: scanned.themes,
    docs: scanned.docs,
  };

  if (/\.json$/i.test(options.output)) {
    return { outPath, content: generateTokens(names, generatorOptions) };
  }

  // A declaration file can't hold the object itself, only its type — what's
  // written next to a JS output.
  if (/\.d\.[mc]?ts$/i.test(options.output)) {
    return { outPath, content: generateDeclaration(names, generatorOptions) };
  }

  if (jsExtMatch) {
    // `.cjs` gets CommonJS, `.mjs`/`.js` ESM; the declaration file a module
    // kind's own extension (`.d.mts`/`.d.cts`/`.d.ts`) so TypeScript pairs them.
    const content = ext === 'c' ? generateCjs(names, generatorOptions) : generateJs(names, generatorOptions);
    const dtsContent = generateDeclaration(names, generatorOptions);
    return { outPath, content, dtsPath, dtsContent };
  }
  return { outPath, content: generateCode(names, generatorOptions) };
}

// Writes the output (and its `.d.ts` for JS output). Files whose content
// wouldn't change are left untouched; resolves to whether anything was written.
export async function generate(options: GenerateOptions): Promise<boolean> {
  const { outPath, content, dtsPath, dtsContent } = await computeOutputs(options);
  let written = await writeOutput(outPath, content);
  if (dtsPath && dtsContent !== undefined) {
    if (await writeOutput(dtsPath, dtsContent)) written = true;
  }
  return written;
}

// Computes the output in-memory and compares it against what's already on
// disk, without writing. Returns true when everything is up to date. Line
// endings alone don't make an output stale: one saved with CRLF is the same
// content (see sameGeneratedContent).
export async function checkGenerated(options: GenerateOptions): Promise<boolean> {
  const { outPath, content, dtsPath, dtsContent } = await computeOutputs(options);
  const current = await readFile(outPath, 'utf8').catch(() => null);
  if (current === null || !sameGeneratedContent(current, content)) return false;
  if (dtsPath && dtsContent !== undefined) {
    const currentDts = await readFile(dtsPath, 'utf8').catch(() => null);
    if (currentDts === null || !sameGeneratedContent(currentDts, dtsContent)) return false;
  }
  return true;
}
