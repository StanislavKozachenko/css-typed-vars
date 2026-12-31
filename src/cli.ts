#!/usr/bin/env node
import { existsSync, statSync, type Stats } from 'node:fs';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { watch } from 'chokidar';
import { glob } from 'tinyglobby';
import { createExcludedDirMatcher, createFileMatcher, findFiles, globWatchRoots, selectorOptionsError, type WatchRoot } from './scanner.js';
import { generate, checkGenerated, findUnusedVars, findUndefinedRefs, type Config, type FileReference } from './index.js';
import { computeKeyPath, VALID_NAMINGS, type NamingConvention } from './generator.js';
import { CONFIG_KEYS } from './config.js';
import { OutputError } from './write.js';

const args = process.argv.slice(2).flatMap((arg) => {
  const match = /^(--[\w-]+)=(.*)$/.exec(arg);
  return match ? [match[1], match[2]] : [arg];
});
const getArg = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i !== -1 ? args[i + 1] : undefined;
};
const getArgs = (flag: string): string[] => {
  const result: string[] = [];
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] === flag) result.push(args[i + 1]);
  }
  return result;
};
const watchMode = args.includes('--watch');
const checkMode = args.includes('--check');
const pruneCheckMode = args.includes('--prune-check');
const lintRefsMode = args.includes('--lint-refs');
const initMode = args.includes('--init');
const forceMode = args.includes('--force');

// Flags that set a target's options, as opposed to mode flags (--watch,
// --check, ...). They can't be used with an array config, since it's
// ambiguous which target they'd apply to.
const OPTION_FLAGS = [
  '--input', '--output', '--exclude', '--prefix', '--naming', '--selector', '--theme',
  '--group', '--prune', '--usage', '--usage-exclude', '--helpers', '--refs-ignore', '--refs-source',
];

const USAGE = 'Usage: css-typed-vars --input <glob> --output <file> [options]';

// Flags followed by a value; their value may itself start with `--`
// (`--refs-ignore --app-height`), so it's skipped when looking for unknown flags.
const VALUE_FLAGS = [
  '--input', '--output', '--exclude', '--prefix', '--naming', '--selector', '--theme',
  '--usage', '--usage-exclude', '--refs-ignore', '--refs-source', '--config', '--format',
];
const BOOLEAN_FLAGS = [
  '--group', '--prune', '--helpers', '--watch', '--check', '--prune-check', '--lint-refs',
  '--init', '--force', '--version', '-v', '--help', '-h',
];

const HELP = `${USAGE}

Generates typed constants for the CSS custom properties found in <glob>.
Options can also be set in css-typed-vars.config.{js,mjs,cjs,ts,mts,json}; flags take precedence.

Options:
  --config <file>         Config file to use instead of looking one up
  --input <glob>          CSS files to scan (repeatable; an empty match is an error)
  --output <file>         .ts, .js/.mjs/.cjs (plus a matching .d.ts/.d.mts/.d.cts), .d.ts, or .json
  --exclude <glob>        Files to skip (repeatable)
  --prefix <prefix>       Prefix every generated key
  --naming <convention>   camelCase (default), snake, kebab, constant or pascal
  --selector <selector>   Also scan this selector's blocks, not just :root/@theme (repeatable)
  --theme <name>=<sel>    Theme block, emitted as @theme JSDoc tags (repeatable)
  --group                 Nest keys by the first hyphen segment (cssVars.color.primary)
  --helpers               Also emit CssVarRef and getCssVar/setCssVar/withFallback/varName
  --prune                 Drop vars with no cssVars.<key> usage (needs --usage)
  --usage <glob>          Source files to scan for cssVars usage (repeatable; an empty match is an error)
  --usage-exclude <glob>  Source files to skip in the usage scan (repeatable)

Modes:
  --watch                 Regenerate when input (or, with --prune, usage) files change
  --check                 Exit 1 if the output is out of date, without writing
  --prune-check           Exit 1 if any var has no cssVars.<key> usage (needs --usage)
  --lint-refs             Exit 1 on var() references to undeclared variables
  --refs-ignore <name>    Name or --prefix-* pattern for --lint-refs to skip (repeatable)
  --refs-source <glob>    Source files whose var() references --lint-refs checks too (repeatable; an empty match is an error)
  --format <format>       Output of --check, --lint-refs and --prune-check: text (default), github or json

Setup:
  --init                  Write a config file, detecting your styles and output path
  --force                 Replace the config file --init finds already there

  --version, -v           Print the version
  --help, -h              Print this help

Docs: https://stanislavkozachenko.github.io/css-typed-vars/`;

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

// ` Did you mean <x>?` for the candidate closest to a likely typo, or ''.
function suggest(value: string, candidates: readonly string[]): string {
  const closest = candidates.reduce((best, candidate) => (editDistance(value, candidate) < editDistance(value, best) ? candidate : best));
  return editDistance(value, closest) <= 2 ? ` Did you mean ${closest}?` : '';
}

// ` Did you mean <x>?` for a naming convention written another way — in a
// different case or with a `case` suffix (`camel`, `snake_case`, `PascalCase`,
// `CONSTANT_CASE`) — or mistyped, or ''.
function suggestNaming(value: string): string {
  const bare = value.toLowerCase().replace(/[-_ ]?case$/, '');
  const match = VALID_NAMINGS.find((naming) => naming.toLowerCase().replace(/case$/, '') === bare);
  return match ? ` Did you mean ${match}?` : suggest(value, VALID_NAMINGS);
}

// Rejects unknown flags (with a suggestion for a likely typo) and stray
// positional arguments — typically an unquoted glob the shell expanded into
// several files, of which only the first would otherwise be used.
function validateArgs(): void {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (VALUE_FLAGS.includes(arg)) {
      if (i + 1 >= args.length) throw new CliError(`css-typed-vars: ${arg} requires a value.`);
      i++;
      continue;
    }
    if (BOOLEAN_FLAGS.includes(arg)) continue;
    if (arg.startsWith('-')) {
      const known = [...VALUE_FLAGS, ...BOOLEAN_FLAGS].filter((flag) => flag.startsWith('--'));
      throw new CliError(`css-typed-vars: unknown option "${arg}".${suggest(arg, known)} Run with --help to see all options.`);
    }
    throw new CliError(`css-typed-vars: unexpected argument "${arg}". If it's a glob, quote it so the shell doesn't expand it: --input "src/**/*.css".`);
  }
}

// Thrown for a usage error: printed as-is, then the CLI exits 1.
class CliError extends Error {}

// A usage error or an unusable output path explains itself: print the message, not a stack trace.
const report = (err: unknown): void => console.error(err instanceof CliError || err instanceof OutputError ? err.message : err);

// Looked up in the working directory, first match wins. A `.ts`/`.mts` config
// needs a Node.js version that strips types natively (22.18+, or 23.6+).
const CONFIG_FILES = [
  'css-typed-vars.config.js',
  'css-typed-vars.config.mjs',
  'css-typed-vars.config.cjs',
  'css-typed-vars.config.ts',
  'css-typed-vars.config.mts',
  'css-typed-vars.config.json',
];

// `JSON.parse` rejects the byte order mark that some Windows editors and
// PowerShell's `Out-File` start a UTF-8 file with.
const readJson = async (path: string): Promise<unknown> => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

async function importConfig(path: string): Promise<Config | Config[]> {
  if (/\.json$/i.test(path)) return await readJson(path) as Config | Config[];
  const mod = await import(pathToFileURL(path).href) as { default?: Config | Config[] };
  return mod.default ?? {};
}

async function loadConfig(): Promise<Config | Config[]> {
  const explicit = getArg('--config');
  if (explicit !== undefined) {
    const path = resolve(process.cwd(), explicit);
    if (!(await exists(path))) throw new CliError(`css-typed-vars: config file "${explicit}" not found.`);
    try {
      return await importConfig(path);
    } catch (err) {
      throw new CliError(`css-typed-vars: failed to load config "${explicit}": ${(err as Error).message}`);
    }
  }
  for (const file of CONFIG_FILES) {
    const path = resolve(process.cwd(), file);
    if (!(await exists(path))) continue;
    try {
      return await importConfig(path);
    } catch (err) {
      console.warn(`css-typed-vars: failed to load config "${file}": ${(err as Error).message}`);
    }
  }
  return {};
}

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

// --init writes a config file for a project that doesn't have one. It reads the
// working directory only: which styles are there, and whether `src` does.

// The config file's extension decides what is written: an ES module, a
// TypeScript one, CommonJS, or JSON (which gets the bundled $schema for editor
// completion).
type ConfigFormat = 'esm' | 'ts' | 'cjs' | 'cjs-ts' | 'json';
const CONFIG_FORMATS = new Map<string, ConfigFormat>([
  ['.js', 'esm'], ['.mjs', 'esm'], ['.ts', 'ts'], ['.mts', 'ts'], ['.cjs', 'cjs'], ['.json', 'json'],
]);

// The `type` of the package.json that decides how Node.js loads a `.js`/`.ts`
// file in `dir`: the nearest one. `undefined` when there is none (or it can't be
// read), `'none'` when it doesn't set one.
async function packageType(dir: string): Promise<string | undefined> {
  const path = resolve(dir, 'package.json');
  if (!(await exists(path))) return dirname(dir) === dir ? undefined : packageType(dirname(dir));
  try {
    const { type } = await readJson(path) as { type?: unknown };
    return typeof type === 'string' ? type : 'none';
  } catch {
    return undefined;
  }
}

// `export default` is a syntax error in a `.js` or `.ts` file of a package with
// `"type": "commonjs"`, as `npm init` writes it. Without a `type` Node.js loads
// it, but prints a warning about a `.js` one on every run, so that is written as
// CommonJS too. `.mjs`, `.mts` and `.cjs` don't depend on the package.
async function formatFor(target: string): Promise<ConfigFormat | undefined> {
  const ext = extname(target).toLowerCase();
  const format = CONFIG_FORMATS.get(ext);
  if (ext !== '.js' && ext !== '.ts') return format;
  const type = await packageType(dirname(target));
  if (ext === '.js') return type === 'commonjs' || type === 'none' ? 'cjs' : format;
  return type === 'commonjs' ? 'cjs-ts' : format;
}

// Narrow to broad: the first glob that matches a file is the one written, so a
// project keeps its own styles directory rather than getting src/**.
const INIT_INPUT_GLOBS = [
  'src/styles/**/*.{css,scss,less}',
  'styles/**/*.{css,scss,less}',
  'src/**/*.{css,scss,less}',
  'app/**/*.{css,scss,less}',
  '**/*.{css,scss,less}',
];
// Written to the config along with the glob for the whole project, which would
// otherwise read the stylesheets of every installed package.
const INIT_EXCLUDE = ['**/node_modules/**', '**/dist/**', '**/build/**'];
const INIT_IGNORE = [...INIT_EXCLUDE, '**/.git/**'];

interface DetectedInput {
  pattern: string;
  exclude?: string[];
  isFound: boolean;
}

async function detectInput(): Promise<DetectedInput> {
  for (const pattern of INIT_INPUT_GLOBS) {
    const files = await glob(pattern, { cwd: process.cwd(), ignore: INIT_IGNORE, expandDirectories: false });
    if (files.length > 0) return { pattern, exclude: pattern.startsWith('**/') ? INIT_EXCLUDE : undefined, isFound: true };
  }
  return { pattern: 'src/**/*.{css,scss,less}', isFound: false };
}

const detectOutput = async (): Promise<string> =>
  (await exists(resolve(process.cwd(), 'src'))) ? 'src/cssVars.ts' : 'cssVars.ts';

const quoteConfigString = (value: string): string => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// The file is typed without importing anything that has to resolve when it's
// loaded — a JSDoc type, or a type-only import that is erased — so it works
// when the CLI is run by a bare `npx css-typed-vars` in a project that doesn't
// have the package installed. `defineConfig` would need it to be.
function configSource(format: ConfigFormat, input: string, exclude: string[] | undefined, output: string): string {
  if (format === 'json') {
    return `${JSON.stringify({ $schema: './node_modules/css-typed-vars/schema.json', input, exclude, output }, null, 2)}\n`;
  }
  const excludeLine = exclude ? `\n  exclude: [${exclude.map(quoteConfigString).join(', ')}],` : '';
  const options = `{\n  input: ${quoteConfigString(input)},${excludeLine}\n  output: ${quoteConfigString(output)},\n}`;
  if (format === 'ts') return `import type { Config } from 'css-typed-vars';\n\nexport default ${options} satisfies Config;\n`;
  if (format === 'cjs-ts') return `module.exports = ${options} satisfies import('css-typed-vars').Config;\n`;
  const type = "/** @type {import('css-typed-vars').Config} */";
  return `${type}\n${format === 'cjs' ? 'module.exports =' : 'export default'} ${options};\n`;
}

// --init takes --input/--output (to skip detection) and --config (to choose the
// file); every other option belongs in the file it writes.
function validateInit(): void {
  const combined = [
    watchMode && '--watch', checkMode && '--check', pruneCheckMode && '--prune-check', lintRefsMode && '--lint-refs',
  ].filter(Boolean);
  if (combined.length > 0) throw new CliError(`css-typed-vars: --init cannot be combined with ${combined.join(', ')}.`);
  const unsupported = OPTION_FLAGS.filter((flag) => flag !== '--input' && flag !== '--output' && args.includes(flag));
  if (unsupported.length > 0) {
    throw new CliError(`css-typed-vars: --init writes --input and --output only; set ${unsupported.join(', ')} in the config file it writes.`);
  }
}

async function findConfig(): Promise<string | undefined> {
  for (const file of CONFIG_FILES) {
    if (await exists(resolve(process.cwd(), file))) return file;
  }
  return undefined;
}

async function init(): Promise<void> {
  const explicit = getArg('--config');
  const found = await findConfig();
  if (explicit !== undefined && found !== undefined && explicit !== found) {
    throw new CliError(`css-typed-vars: "${found}" already exists and would take precedence over "${explicit}". Remove it, or run --init --force without --config.`);
  }
  const path = explicit ?? found ?? 'css-typed-vars.config.js';
  const existing = explicit !== undefined && await exists(resolve(process.cwd(), explicit)) ? explicit : found;
  if (existing !== undefined && !forceMode) {
    throw new CliError(`css-typed-vars: "${existing}" already exists. Delete it first, or run --init --force to replace it.`);
  }
  const target = resolve(process.cwd(), path);
  const format = await formatFor(target);
  if (format === undefined) {
    throw new CliError(`css-typed-vars: "${path}" must end in ${[...CONFIG_FORMATS.keys()].join(', ')}.`);
  }

  const input = getArg('--input');
  const detected: DetectedInput = input === undefined ? await detectInput() : { pattern: input, isFound: true };
  const output = getArg('--output') ?? await detectOutput();
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, configSource(format, detected.pattern, detected.exclude, output), 'utf8');

  console.log(`Created ${path}`);
  console.log(`  input:  ${detected.pattern}`);
  if (detected.exclude) console.log(`  exclude: ${detected.exclude.join(', ')}`);
  console.log(`  output: ${output}`);
  if (!detected.isFound) console.warn(`css-typed-vars: no CSS files found; edit "${path}" to point at your styles.`);
  console.log('\nNext:\n  npx css-typed-vars            # generate once\n  npx css-typed-vars --watch    # keep it in sync');
}

// Warns about a key that isn't an option — most likely a typo, which would
// otherwise be silently ignored. `$schema` (for JSON configs) is allowed.
function warnUnknownKeys(config: Config, tag: string): void {
  if (typeof config !== 'object' || config === null) return;
  for (const key of Object.keys(config)) {
    if (key === '$schema' || (CONFIG_KEYS as readonly string[]).includes(key)) continue;
    console.warn(`${tag}: unknown option "${key}" in the config file.${suggest(key, CONFIG_KEYS)}`);
  }
}

// CLI flags take precedence over the config file.
function applyFlags(config: Config): Config {
  const inputArgs = getArgs('--input');
  const excludeArgs = getArgs('--exclude');
  const selectorArgs = getArgs('--selector');
  const themeArgs = getArgs('--theme');
  for (const arg of themeArgs) {
    if (!/^[^=]+=.+$/.test(arg)) {
      throw new CliError(`css-typed-vars: invalid --theme value "${arg}". Expected <name>=<selector or @media prelude>, e.g. dark=[data-theme="dark"].`);
    }
  }
  const usageArgs = getArgs('--usage');
  const usageExcludeArgs = getArgs('--usage-exclude');
  const refsIgnoreArgs = getArgs('--refs-ignore');
  const refsSourceArgs = getArgs('--refs-source');
  return {
    ...config,
    input: inputArgs.length > 0 ? inputArgs : config.input,
    output: getArg('--output') ?? config.output,
    exclude: excludeArgs.length > 0 ? excludeArgs : config.exclude,
    prefix: getArg('--prefix') ?? config.prefix,
    naming: (getArg('--naming') ?? config.naming) as NamingConvention | undefined,
    selectors: selectorArgs.length > 0 ? selectorArgs : config.selectors,
    themes: themeArgs.length > 0
      ? Object.fromEntries(themeArgs.map((arg) => [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]))
      : config.themes,
    group: args.includes('--group') || config.group,
    prune: args.includes('--prune') || config.prune,
    usage: usageArgs.length > 0 ? usageArgs : config.usage,
    usageExclude: usageExcludeArgs.length > 0 ? usageExcludeArgs : config.usageExclude,
    helpers: args.includes('--helpers') || config.helpers,
    refsIgnore: refsIgnoreArgs.length > 0 ? refsIgnoreArgs : config.refsIgnore,
    refsSource: refsSourceArgs.length > 0 ? refsSourceArgs : config.refsSource,
  };
}

interface Target {
  options: Config;
  /** Message prefix: `css-typed-vars` for a single target, `css-typed-vars [<target>]` for several. */
  tag: string;
}

const isString = (value: unknown): boolean => typeof value === 'string';
const isStringList = (value: unknown): boolean => Array.isArray(value) && value.every(isString);

// What each option of a config file has to be, and how to say so.
const OPTION_TYPES: Array<[keys: Array<keyof Config>, expected: string, matches: (value: unknown) => boolean]> = [
  [['input', 'exclude', 'usage', 'usageExclude', 'refsSource'], 'a string or an array of strings', (value) => isString(value) || isStringList(value)],
  [['output', 'prefix', 'naming'], 'a string', isString],
  [['selectors', 'refsIgnore'], 'an array of strings', isStringList],
  [['group', 'prune', 'helpers'], 'true or false', (value) => typeof value === 'boolean'],
  [['themes'], 'an object of theme name to selector', (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(isString)],
];

// Rejects a config that isn't an object, or an option of the wrong type — a
// JSON config isn't type-checked, and `"selectors": ".dark"` would otherwise
// be read as five one-character selectors.
function validateConfig(config: unknown, tag: string): void {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new CliError(`${tag}: the config file must export an object of options, or an array of them.`);
  }
  for (const [keys, expected, matches] of OPTION_TYPES) {
    for (const key of keys) {
      const value = (config as Config)[key];
      if (value !== undefined && !matches(value)) throw new CliError(`${tag}: "${key}" in the config file must be ${expected}.`);
    }
  }
  const problem = selectorOptionsError((config as Config).selectors, (config as Config).themes ?? {});
  if (problem) throw new CliError(`${tag}: ${problem}`);
}

function loadTargets(config: Config | Config[]): Target[] {
  if (!Array.isArray(config)) {
    validateConfig(config, 'css-typed-vars');
    warnUnknownKeys(config, 'css-typed-vars');
    return [{ options: applyFlags(config), tag: 'css-typed-vars' }];
  }
  if (config.length === 0) throw new CliError('css-typed-vars: the config file exports an empty array.');
  const used = OPTION_FLAGS.filter((flag) => args.includes(flag));
  if (used.length > 0) {
    throw new CliError(`css-typed-vars: ${used.join(', ')} can't be used with an array config — set options per target in the config file instead.`);
  }
  config.forEach((options, i) => validateConfig(options, `css-typed-vars [target ${i + 1}]`));
  const targets = config.map((options, i) => ({ options, tag: `css-typed-vars [${options.output ?? `target ${i + 1}`}]` }));
  for (const { options, tag } of targets) warnUnknownKeys(options, tag);
  return targets;
}

function validateModes(): void {
  if (lintRefsMode && (watchMode || checkMode || pruneCheckMode)) {
    throw new CliError('css-typed-vars: --lint-refs cannot be combined with --watch, --check or --prune-check.');
  }
  if (checkMode && watchMode) throw new CliError('css-typed-vars: --check cannot be combined with --watch.');
  if (pruneCheckMode && (watchMode || checkMode)) {
    throw new CliError('css-typed-vars: --prune-check cannot be combined with --watch or --check.');
  }
}

// Machine-readable output for the reporting modes; `text` is the output above.
type ReportFormat = 'text' | 'github' | 'json';
const REPORT_FORMATS: readonly ReportFormat[] = ['text', 'github', 'json'];

// --format only applies to the modes that report rather than write.
function validateFormat(): ReportFormat {
  const value = getArg('--format');
  if (value === undefined) return 'text';
  if (!(REPORT_FORMATS as readonly string[]).includes(value)) {
    throw new CliError(`css-typed-vars: invalid --format value "${value}".${suggest(value, REPORT_FORMATS)} Valid values: ${REPORT_FORMATS.join(', ')}`);
  }
  if (initMode) throw new CliError('css-typed-vars: --init cannot be combined with --format.');
  if (watchMode) throw new CliError('css-typed-vars: --format cannot be combined with --watch.');
  if (!checkMode && !pruneCheckMode && !lintRefsMode) {
    throw new CliError('css-typed-vars: --format only applies to --check, --lint-refs or --prune-check.');
  }
  return value as ReportFormat;
}

function validateTarget({ options, tag }: Target, single: boolean): void {
  const { input, output, naming, group, prefix, prune, usage } = options;
  // Selectors and theme selectors may come from flags, bypassing validateConfig.
  const problem = selectorOptionsError(options.selectors, options.themes ?? {});
  if (problem) throw new CliError(`${tag}: ${problem}`);
  if (naming !== undefined && !VALID_NAMINGS.includes(naming)) {
    throw new CliError(`${tag}: invalid --naming value "${naming}".${suggestNaming(String(naming))} Valid values: ${VALID_NAMINGS.join(', ')}`);
  }
  if (lintRefsMode) {
    if (!input) throw new CliError(`${tag}: --lint-refs requires --input <glob> (or "input" in the config file).`);
    return;
  }
  // --prune-check only reports, so it doesn't need an output file.
  if (pruneCheckMode && !input) {
    throw new CliError(`${tag}: --prune-check requires --input <glob> (or "input" in the config file).`);
  }
  if (!input || (!output && !pruneCheckMode)) {
    throw new CliError(single
      ? `${USAGE}\nOr add a css-typed-vars.config.js file with input and output fields. Run with --help to see all options.`
      : `${tag}: every target needs "input" and "output".`);
  }
  if (group && prefix) throw new CliError(`${tag}: --group cannot be combined with --prefix.`);
  if ((prune || pruneCheckMode) && !usage) {
    throw new CliError(`${tag}: --prune/--prune-check requires --usage <glob> (source files to scan for cssVars usage).`);
  }
}

// The declaration file written next to a JS output: `.d.mts` for `.mjs`,
// `.d.cts` for `.cjs`, `.d.ts` for `.js`.
function dtsPathFor(output: string): string | null {
  const jsExt = /\.(m|c)?js$/i.exec(output);
  if (!jsExt) return null;
  const ext = jsExt[1]?.toLowerCase();
  const dtsExt = ext === 'm' ? '.d.mts' : ext === 'c' ? '.d.cts' : '.d.ts';
  return output.slice(0, -jsExt[0].length) + dtsExt;
}

// The files a target writes, absolute: its output, plus the declaration file next to a JS output.
function outputPaths(output: string | undefined): Set<string> {
  if (!output) return new Set();
  const dts = dtsPathFor(output);
  return new Set([output, ...(dts ? [dts] : [])].map((path) => resolve(path)));
}

// What the reporting modes found, for --format json and --format github.
interface CheckTargetResult {
  output: string;
  status: 'current' | 'missing' | 'stale';
}

interface LintIssue {
  file: string;
  line: number;
  column: number;
  severity: 'error' | 'warning';
  name: string;
  message: string;
}

interface UnusedVar {
  /** The generated object key, as `computeKeyPath` makes it (`color.primary` with --group). */
  key: string;
  /** The CSS custom property name, e.g. `--color-primary`. */
  name: string;
}

// Every target's results, serialized once at the end for --format json.
interface Report {
  format: ReportFormat;
  checks: CheckTargetResult[];
  issues: LintIssue[];
  unused: UnusedVar[];
}

type JsonReport =
  | { mode: 'check'; ok: boolean; targets: CheckTargetResult[] }
  | { mode: 'lint-refs'; ok: boolean; issues: LintIssue[] }
  | { mode: 'prune-check'; ok: boolean; unused: UnusedVar[] };

// `%` and line breaks would otherwise be read as part of the workflow command.
const escapeWorkflowData = (value: string): string =>
  value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

// A property value also ends at `:` or `,`, and a Windows path travels well as `/`.
const escapeWorkflowProperty = (value: string): string =>
  escapeWorkflowData(value.replace(/\\/g, '/')).replace(/:/g, '%3A').replace(/,/g, '%2C');

// `::error file=<path>,line=<n>,col=<n>::<message>` for a lint issue.
function issueAnnotation(issue: LintIssue): string {
  const file = escapeWorkflowProperty(issue.file);
  return `::${issue.severity} file=${file},line=${issue.line},col=${issue.column}::${escapeWorkflowData(issue.message)}`;
}

// `::error file=<output>::<message>`, or `::error::<message>` for a target without an output.
function targetAnnotation(output: string | undefined, message: string): string {
  const text = escapeWorkflowData(message);
  return output === undefined ? `::error::${text}` : `::error file=${escapeWorkflowProperty(output)}::${text}`;
}

// The message of a lint issue, shared by the json and github formats.
const referenceMessage = (ref: { name: string; hasFallback: boolean }): string =>
  ref.hasFallback
    ? `var(${ref.name}) is not declared; the fallback value is used instead.`
    : `var(${ref.name}) is not declared.`;

// Whether every file a target writes is already there, which tells a missing
// output from a stale one.
async function outputsExist(output: string): Promise<boolean> {
  for (const path of outputPaths(output)) {
    if (!(await exists(path))) return false;
  }
  return true;
}

// Each mode runs for one target, collects its results in `report` and resolves
// to whether it passed.
async function lintRefs({ options, tag }: Target, report: Report): Promise<boolean> {
  const { input, exclude, refsIgnore, refsSource } = options;
  // A `refsSource` glob may match the generated file, whose references are only as fresh as its last run.
  const outputs = outputPaths(options.output);
  const refs = (await findUndefinedRefs({ input: input!, exclude, refsIgnore, refsSource }))
    .filter((ref) => !outputs.has(resolve(ref.file)));
  const format = (ref: FileReference) => `  ${relative(process.cwd(), ref.file).replace(/\\/g, '/')}:${ref.line}:${ref.column}  var(${ref.name}${ref.hasFallback ? ', …' : ''})`;
  const errors = refs.filter((ref) => !ref.hasFallback);
  if (report.format === 'text') {
    const warnings = refs.filter((ref) => ref.hasFallback);
    if (warnings.length > 0) {
      console.warn(`${tag}: ${warnings.length} reference(s) to undeclared variables with a fallback:`);
      for (const ref of warnings) console.warn(format(ref));
    }
    if (errors.length > 0) {
      console.error(`${tag}: ${errors.length} reference(s) to undeclared variables:`);
      for (const ref of errors) console.error(format(ref));
      return false;
    }
    console.log(`${tag}: no references to undeclared variables.`);
    return true;
  }
  const issues = refs.map((ref): LintIssue => ({
    file: relative(process.cwd(), ref.file).replace(/\\/g, '/'),
    line: ref.line,
    column: ref.column,
    severity: ref.hasFallback ? 'warning' : 'error',
    name: ref.name,
    message: referenceMessage(ref),
  }));
  // One at a time: `push(...issues)` overflows the stack at some 100k of them.
  for (const issue of issues) report.issues.push(issue);
  if (report.format === 'github') for (const issue of issues) console.log(issueAnnotation(issue));
  return errors.length === 0;
}

async function pruneCheck({ options, tag }: Target, report: Report): Promise<boolean> {
  const unused = await findUnusedVars({ ...options, input: options.input! });
  const message = `${unused.length} unused variable(s): ${unused.join(', ')}`;
  if (report.format === 'text') {
    if (unused.length > 0) {
      console.error(`${tag}: ${message}`);
      return false;
    }
    console.log(`${tag}: no unused variables.`);
    return true;
  }
  for (const name of unused) {
    report.unused.push({ key: computeKeyPath(name, options.prefix, options.naming, options.group).join('.'), name });
  }
  if (report.format === 'github' && unused.length > 0) console.log(targetAnnotation(options.output, message));
  return unused.length === 0;
}

async function check({ options, tag }: Target, report: Report): Promise<boolean> {
  const output = options.output!;
  const current = await checkGenerated({ ...options, input: options.input!, output });
  if (report.format === 'text') {
    if (!current) {
      console.error(`${tag}: "${output}" is out of date. Run without --check to regenerate.`);
      return false;
    }
    console.log(`${tag}: "${output}" is up to date.`);
    return true;
  }
  const status = current ? 'current' : (await outputsExist(output)) ? 'stale' : 'missing';
  report.checks.push({ output, status });
  if (report.format === 'github' && !current) {
    console.log(targetAnnotation(output, `"${output}" is out of date. Run without --check to regenerate.`));
  }
  return current;
}

// The single object --format json prints: see docs/guide/cli.md.
function jsonReport({ checks, issues, unused }: Report): JsonReport {
  if (lintRefsMode) return { mode: 'lint-refs', ok: !issues.some((issue) => issue.severity === 'error'), issues };
  if (pruneCheckMode) return { mode: 'prune-check', ok: unused.length === 0, unused };
  return { mode: 'check', ok: checks.every((target) => target.status === 'current'), targets: checks };
}

async function run({ options }: Target): Promise<void> {
  const written = await generate({ ...options, input: options.input!, output: options.output! });
  console.log(`${written ? 'Generated' : 'Up to date'} → ${options.output}`);
}

const toArray = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

// Whether `path` is `dir` or something in it.
function isWithin(path: string, dir: string): boolean {
  const fromDir = relative(dir, resolve(path));
  return fromDir === '' || !(/^\.\.(?:[\\/]|$)/.test(fromDir) || isAbsolute(fromDir));
}

// What tells a directory from another one created later at the same path. The
// inode number alone doesn't: a file system may give it to the next directory.
function dirIdentity(dir: string): string | undefined {
  try {
    const { ino, birthtimeMs } = statSync(dir);
    return `${ino}:${birthtimeMs}`;
  } catch {
    return undefined;
  }
}

// The files a target reads and the state they're in, to tell whether anything
// changed in between. The change time is there for a file that is moved in, or
// written with its old modification time.
async function inputState({ options }: Target): Promise<string> {
  const { input, exclude, output, prune, usage, usageExclude } = options;
  const outputs = outputPaths(output);
  const files = [...await findFiles(input!, exclude), ...(prune ? await findFiles(usage!, usageExclude) : [])]
    .filter((file) => !outputs.has(resolve(file)));
  const states = await Promise.all(files.map(async (file) => {
    const stats = await stat(file).catch(() => undefined);
    return `${file}:${stats?.size}:${stats?.mtimeMs}:${stats?.ctimeMs}`;
  }));
  return states.join('\n');
}

// Regenerates when an input file changes or, with --prune, a source file
// scanned for usage does. Bursts of events are debounced into one run, and
// runs never overlap, so an older run can't overwrite a newer one's output.
// `initialState` is the target's inputState from before its first run.
function watchTarget(target: Target, initialState: string): void {
  const { input, exclude, output, prune, usage, usageExclude } = target.options;
  // The generated files themselves: a `usage` glob may well match them (`src/**/*.ts`).
  const outputs = outputPaths(output);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let pending = false;
  const regenerate = async (): Promise<void> => {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    await run(target).catch(report);
    running = false;
    if (pending) {
      pending = false;
      await regenerate();
    }
  };
  // chokidar doesn't take globs: watch the directories they're rooted at, and
  // react only to the files a scan would read.
  const isInput = createFileMatcher(input!, exclude);
  const isUsage = prune ? createFileMatcher(usage!, usageExclude) : () => false;
  const isExcludedFromInput = createExcludedDirMatcher(input!, exclude);
  const isExcludedFromUsage = prune ? createExcludedDirMatcher(usage!, usageExclude) : () => true;
  const isWatched = (file: string) => !outputs.has(resolve(file)) && (isInput(file) || isUsage(file));
  const schedule = (label: string, file: string) => {
    console.log(`${label}: ${relative(process.cwd(), file).replace(/\\/g, '/')}`);
    scheduleRun();
  };
  const scheduleRun = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void regenerate();
    }, 100);
  };

  const roots = globWatchRoots([...toArray(input), ...(prune ? toArray(usage) : [])]);
  // A change is only reported once the watcher has walked the directories, which
  // takes a moment in a large project: what changed since the first run began and
  // until then is found by comparing the files.
  void Promise.all(roots.map((root) => new Promise<void>((ready) => watchRoot(root, false, ready))))
    .then(async () => {
      if (await inputState(target) !== initialState) scheduleRun();
    })
    .catch(report);

  // Watches a glob's directory, or while it doesn't exist the nearest parent
  // that does, to see it being created: chokidar doesn't report the files of a
  // directory that wasn't there when the watch started.
  function watchRoot({ dir, depth }: WatchRoot, isRestart: boolean, onReady?: () => void): void {
    let base = dir;
    let levels = 0;
    while (!existsSync(base) && dirname(base) !== base) {
      base = dirname(base);
      levels++;
    }
    // The directories being watched, to notice one that was replaced: removed and
    // created again at once, as a script does that writes its output anew. That
    // may be reported as no more than a change of a file, after which nothing in
    // the new directory is.
    const identities = new Map<string, string | undefined>();
    let isClosed = false;
    const restart = () => {
      isClosed = true;
      void watcher.close();
      watchRoot({ dir, depth }, true, onReady);
    };
    const makeHandler = (label: string) => (file: string) => {
      if (isClosed || !isWatched(file)) return;
      schedule(label, file);
      const parent = resolve(dirname(file));
      const current = dirIdentity(parent);
      if (current !== undefined && identities.has(parent) && identities.get(parent) !== current) restart();
    };
    // No need to watch a file that can't match, nor what is next to the way
    // down to `dir`; the directories below it are still traversed, unless
    // everything in them is excluded.
    const isIgnored = (path: string, stats?: Stats): boolean => (stats?.isFile() === true && !isWatched(path))
      || !(isWithin(path, dir) || isWithin(dir, path))
      || (isExcludedFromInput(path) && isExcludedFromUsage(path));
    const watcher = watch(base, {
      // After a restart the files already there are new.
      ignoreInitial: !isRestart,
      depth: depth === undefined ? undefined : depth + levels,
      ignored: (path, stats) => {
        if (isIgnored(path, stats)) return true;
        const key = resolve(path);
        if (stats?.isDirectory() && !identities.has(key)) identities.set(key, dirIdentity(key));
        return false;
      },
    })
      .on('ready', () => onReady?.())
      .on('change', makeHandler('Changed'))
      .on('add', makeHandler('Added'))
      .on('unlink', makeHandler('Removed'))
      // Once the directory itself is removed — by a clean build, or a switch to
      // a branch that doesn't have it — nothing in it is reported any more, even
      // after it's back: watch it anew. Its files may not have been reported yet.
      .on('unlinkDir', (path) => {
        identities.delete(resolve(path));
        if (isClosed || resolve(path) !== base) return;
        schedule('Removed', base);
        restart();
      })
      // Without a listener, a watcher error (a directory that can't be read, a
      // handle lost on Windows) is an uncaught exception that ends the watch.
      .on('error', (err) => console.error(`${target.tag}: watching "${relative(process.cwd(), dir).replace(/\\/g, '/') || '.'}" failed: ${(err as Error).message}`));
  }
}

async function main(): Promise<void> {
  validateArgs();
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    return;
  }
  if (args.includes('--version') || args.includes('-v')) {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    console.log(pkg.version);
    process.exit(0);
  }

  const format = validateFormat();
  if (forceMode && !initMode) throw new CliError('css-typed-vars: --force only applies to --init.');
  if (initMode) {
    validateInit();
    await init();
    return;
  }

  const targets = loadTargets(await loadConfig());
  validateModes();
  for (const target of targets) validateTarget(target, targets.length === 1);

  // Targets run one after another, so their output doesn't interleave; a
  // failing check doesn't stop the remaining targets from being checked.
  const mode = lintRefsMode ? lintRefs : pruneCheckMode ? pruneCheck : checkMode ? check : null;
  if (mode) {
    const report: Report = { format, checks: [], issues: [], unused: [] };
    let ok = true;
    for (const target of targets) {
      if (!(await mode(target, report))) ok = false;
    }
    if (format === 'json') console.log(JSON.stringify(jsonReport(report)));
    // Not process.exit(): it drops the output a pipe hasn't taken yet.
    if (!ok) process.exitCode = 1;
    return;
  }

  const initialStates: string[] = [];
  for (const target of targets) {
    if (watchMode) initialStates.push(await inputState(target));
    await run(target);
  }

  if (watchMode) {
    targets.forEach((target, i) => watchTarget(target, initialStates[i]));
    console.log('Watching for changes...');
  }
}

main().catch((err) => {
  report(err);
  process.exit(1);
});
