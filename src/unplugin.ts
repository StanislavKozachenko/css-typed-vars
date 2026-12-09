import { createUnplugin } from 'unplugin';
import { writeOutput } from './write.js';
import { join, resolve } from 'node:path';
import { scanCss, scanUsage, collectVarNames, createFileMatcher, globBaseDirs, noFilesMatchedMessage, type ScannedCss } from './scanner.js';
import { generateJs, generateDeclaration, generateTokens, warnOnCollisions, type NamingConvention, type GeneratorOptions } from './generator.js';
import { assertPruneCompatible, partitionUnused } from './prune.js';

export interface Options {
  input: string | string[];
  /**
   * Where to write the TypeScript declaration file for `css-typed-vars/vars`.
   * - `undefined` (default): write to the package's own dist directory inside node_modules
   * - `string`: write to the specified path relative to project root
   * - `false`: skip writing
   */
  dts?: string | false;
  /** Also write a W3C design tokens (DTCG) JSON file to this path, relative to project root. */
  tokens?: string;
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
  /** Glob(s) of source files to scan for `cssVars` usage. Required when `prune` is true. */
  usage?: string | string[];
  usageExclude?: string | string[];
  /** Also emit the `CssVarRef` type and `getCssVar`/`setCssVar`/`withFallback`/`varName` helpers. */
  helpers?: boolean;
}

const toArray = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const VIRTUAL_ID = 'css-typed-vars/vars';
const RESOLVED_ID = '\0css-typed-vars/vars';

// __dirname is injected by tsup (shims: true) for ESM; native in CJS
declare const __dirname: string;

// Where the declarations go: the file `dts` names, or by default the types of
// `css-typed-vars/vars` in this package — one file for an ES module importer
// and one for a CommonJS one, as the package's `exports` map them.
function getDtsPaths(options: Options): string[] {
  if (options.dts === false) return [];
  return options.dts
    ? [resolve(process.cwd(), options.dts)]
    : [join(__dirname, 'generated.d.ts'), join(__dirname, 'generated.d.cts')];
}

// The files to write for a scan: the declaration file (unless `dts: false`)
// and, when `tokens` is set, the design tokens JSON.
function outputFiles(options: Options, names: string[], generatorOptions: GeneratorOptions): Array<[path: string, content: string]> {
  const files: Array<[string, string]> = [];
  const dtsPaths = getDtsPaths(options);
  if (dtsPaths.length > 0) {
    const declaration = generateDeclaration(names, generatorOptions);
    for (const path of dtsPaths) files.push([path, declaration]);
  }
  if (options.tokens) files.push([resolve(process.cwd(), options.tokens), generateTokens(names, generatorOptions)]);
  return files;
}

interface ResolvedNames {
  names: string[];
  /** The source files scanned for usage with `prune` — the names depend on them too. */
  usageFiles: string[];
}

export default createUnplugin((options: Options, meta) => {
  assertPruneCompatible(options);

  let cachedScan: Promise<ScannedCss> | null = null;
  // The Vite dev server rescans through its own watcher (see configureServer).
  let devServer = false;

  const scan = () => scanCss(options.input, options.exclude, options.selectors, options.themes);

  // When `prune` is set, drops names with no detected `cssVars.<key>` usage
  // (warning about it). A no-op otherwise.
  const applyPrune = async (names: string[]): Promise<ResolvedNames> => {
    if (!options.prune) return { names, usageFiles: [] };
    const usage = await scanUsage(options.usage!, options.usageExclude);
    // An empty usage glob would prune everything: treat it as the typo it is.
    if (usage.files.length === 0) throw new Error(noFilesMatchedMessage('usage', options.usage!));
    const { used, unused } = partitionUnused(names, usage, options);
    if (unused.length > 0) {
      console.warn(`css-typed-vars: pruned ${unused.length} unused variable(s): ${unused.join(', ')}`);
    }
    return { names: used, usageFiles: usage.files };
  };

  // The scanned files aren't in the module graph, so a watch build wouldn't
  // rerun when one changes — unless it's told to watch them.
  const watchFiles = (context: { addWatchFile: (id: string) => void }, scanned: ScannedCss, usageFiles: string[]) => {
    if (devServer) return;
    for (const file of [...scanned.files, ...usageFiles]) context.addWatchFile(resolve(file));
  };

  const generatorOptions = ({ declarations, properties, themes, docs }: ScannedCss): GeneratorOptions => ({
    prefix: options.prefix,
    naming: options.naming,
    declarations,
    group: options.group,
    properties,
    helpers: options.helpers,
    themes,
    docs,
  });

  // Sorts the scanned names, warns on key collisions, and applies pruning.
  const resolveNames = async (scanned: ScannedCss): Promise<ResolvedNames> => {
    const names = collectVarNames(scanned);
    warnOnCollisions(names, options.prefix, options.naming, options.group);
    return applyPrune(names);
  };

  return {
    name: 'css-typed-vars',

    vite: {
      enforce: 'pre' as const,

      configResolved(config) {
        devServer = config.command === 'serve';
      },

      configureServer(server: any) {
        let generation = 0;
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;
        let writeQueue: Promise<void> = Promise.resolve();

        const rescan = async () => {
          const myGeneration = ++generation;
          const scanPromise = scan();
          cachedScan = scanPromise;
          const scanned = await scanPromise;
          if (myGeneration !== generation) return;
          if (scanned.files.length === 0) throw new Error(noFilesMatchedMessage('input', options.input));
          const { names } = await resolveNames(scanned);
          if (myGeneration !== generation) return;

          const files = outputFiles(options, names, generatorOptions(scanned));
          if (files.length > 0) {
            // Writes are serialized (not just generation-gated before starting) so a slower
            // write for an older generation can never complete after a newer one's and clobber it.
            writeQueue = writeQueue.then(async () => {
              for (const [path, content] of files) {
                if (myGeneration !== generation) return;
                await writeOutput(path, content);
              }
            }).catch(console.error);
            await writeQueue;
          }
          if (myGeneration !== generation) return;

          const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
            server.ws.send({ type: 'full-reload' });
          }
        };

        // Rescan for a change to a scanned CSS file or, with `prune`, to a source
        // file scanned for usage — but never for the plugin's own output files,
        // which a `usage` glob may well match (a `.d.ts` under `src/`).
        const isInput = createFileMatcher(options.input, options.exclude);
        const isUsage = options.prune ? createFileMatcher(options.usage!, options.usageExclude) : () => false;
        const outputs = new Set([...getDtsPaths(options), options.tokens && resolve(process.cwd(), options.tokens)]
          .filter((path): path is string => !!path)
          .map((path) => resolve(path)));
        const handle = (file: string) => {
          if (outputs.has(resolve(file))) return;
          if (!isInput(file) && !isUsage(file)) return;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            rescan().catch(console.error);
          }, 100);
        };

        server.watcher.on('change', handle);
        server.watcher.on('add', handle);
        server.watcher.on('unlink', handle);
        // Vite only watches its root; make sure files scanned from outside it
        // (`../shared/*.css` in a monorepo) are watched too.
        server.watcher.add(globBaseDirs([...toArray(options.input), ...(options.prune ? toArray(options.usage) : [])]));
      },
    },

    async buildStart() {
      cachedScan = scan();
      const scanned = await cachedScan;
      if (scanned.files.length === 0) throw new Error(noFilesMatchedMessage('input', options.input));
      const { names, usageFiles } = await resolveNames(scanned);
      // esbuild only allows addWatchFile in resolveId/load/transform; `load` covers it.
      if (meta.framework !== 'esbuild') watchFiles(this, scanned, usageFiles);
      for (const [path, content] of outputFiles(options, names, generatorOptions(scanned))) {
        await writeOutput(path, content);
      }
    },

    resolveId(id: string) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },

    async load(id: string) {
      if (id === RESOLVED_ID) {
        const scanned = await (cachedScan ?? scan());
        if (scanned.files.length === 0) throw new Error(noFilesMatchedMessage('input', options.input));
        const { names, usageFiles } = await applyPrune(collectVarNames(scanned));
        watchFiles(this, scanned, usageFiles);
        return generateJs(names, generatorOptions(scanned));
      }
    },
  };
});
