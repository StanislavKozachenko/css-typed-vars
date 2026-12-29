import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createServer, type PluginOption } from 'vite';
import plugin, { ambientDeclaration, writeOutputs, type Options } from '../unplugin.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-plugin-'));
  await writeFile(join(dir, 'a.css'), ':root { --color-primary: red; }');
});

afterAll(async () => {
  await rm(dir, { recursive: true });
});

interface Hooks {
  buildStart: (this: Context) => Promise<void>;
  load: (this: Context, id: string) => Promise<string | undefined>;
  vite: {
    configResolved: (config: { command: string }) => void;
    configureServer: (server: ViteServer) => void;
  };
}
interface Context {
  addWatchFile: (id: string) => void;
}

// The parts of Vite's dev server the plugin touches: the watcher it subscribes to,
// the module graph it invalidates, and the websocket it asks for a reload on.
interface ViteServer {
  watcher: { on: (event: string, listener: (file: string) => void) => void; add: (dirs: string | string[]) => void };
  moduleGraph: { getModuleById: (id: string) => unknown; invalidateModule: (mod: unknown) => void };
  ws: { send: (message: unknown) => void };
}

// A dev server that records what the plugin does to it, and lets a test fire
// watcher events by hand.
function viteServer({ module = {} as unknown } = {}) {
  const listeners = new Map<string, ((file: string) => void)[]>();
  const record = { added: [] as string[], invalidated: [] as unknown[], sent: [] as unknown[] };
  const server: ViteServer = {
    watcher: {
      on: (event, listener) => void listeners.set(event, [...(listeners.get(event) ?? []), listener]),
      add: (dirs) => void record.added.push(...(Array.isArray(dirs) ? dirs : [dirs])),
    },
    moduleGraph: { getModuleById: () => module, invalidateModule: (mod) => void record.invalidated.push(mod) },
    ws: { send: (message) => void record.sent.push(message) },
  };
  return {
    server,
    record,
    emit: (event: string, file: string) => {
      for (const listener of listeners.get(event) ?? []) listener(file);
    },
  };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Retries an assertion about what a change leads to: the rescan behind it takes
// longer than any fixed wait on a loaded machine.
const eventually = (assertion: () => void | Promise<void>): Promise<void> => vi.waitFor(assertion, { timeout: 4000, interval: 20 });

// A bundler context that records the files the plugin asks to watch.
function context(): Context & { watched: string[] } {
  const watched: string[] = [];
  return { watched, addWatchFile: (id) => watched.push(id) };
}

// Runs the plugin's buildStart hook, as a bundler would at the start of a build.
async function buildStart(options: Options, ctx: Context = context()): Promise<void> {
  const hooks = plugin.raw(options, { framework: 'rollup' }) as unknown as Hooks;
  await hooks.buildStart.call(ctx);
}

describe('plugin buildStart', () => {
  it('creates missing directories for dts and tokens', async () => {
    const dts = join(dir, 'types', 'nested', 'vars.d.ts');
    const tokens = join(dir, 'tokens', 'vars.json');
    await buildStart({ input: join(dir, '*.css').replace(/\\/g, '/'), dts, tokens });
    expect(await readFile(dts, 'utf8')).toContain("colorPrimary: 'var(--color-primary)'");
    expect(JSON.parse(await readFile(tokens, 'utf8'))).toHaveProperty('colorPrimary');
  });

  it('fails when the input or the prune usage glob matches no files', async () => {
    await expect(buildStart({ input: join(dir, 'missing', '*.css').replace(/\\/g, '/'), dts: false }))
      .rejects.toThrow(/no files matched input/);
    await expect(buildStart({
      input: join(dir, '*.css').replace(/\\/g, '/'),
      dts: false,
      prune: true,
      usage: join(dir, 'missing', '*.ts').replace(/\\/g, '/'),
    })).rejects.toThrow(/no files matched usage/);
  });
});

describe('plugin buildStart with unchanged output', () => {
  it('writes the types of css-typed-vars/vars for both module kinds by default', async () => {
    // Next to the plugin's own file, which is `dist` once built.
    const files = ['generated.d.ts', 'generated.d.cts'].map((name) => fileURLToPath(new URL(`../${name}`, import.meta.url)));
    try {
      await buildStart({ input: join(dir, '*.css').replace(/\\/g, '/') });
      for (const file of files) expect(await readFile(file, 'utf8')).toContain("colorPrimary: 'var(--color-primary)'");
    } finally {
      for (const file of files) await rm(file, { force: true });
    }
  });

  it('leaves an up-to-date dts file untouched', async () => {
    const { stat, utimes } = await import('node:fs/promises');
    const dts = join(dir, 'same', 'vars.d.ts');
    const input = join(dir, '*.css').replace(/\\/g, '/');
    await buildStart({ input, dts });
    const past = new Date('2020-01-01');
    await utimes(dts, past, past);
    await buildStart({ input, dts });
    expect((await stat(dts)).mtime.getTime()).toBe(past.getTime());
  });
});

describe('plugin watch files', () => {
  const input = () => join(dir, '*.css').replace(/\\/g, '/');

  it('watches the scanned files from buildStart', async () => {
    const ctx = context();
    await buildStart({ input: input(), dts: false }, ctx);
    expect(ctx.watched).toEqual([join(dir, 'a.css')]);
  });

  it('watches the usage files too with prune', async () => {
    await writeFile(join(dir, 'app.ts'), 'cssVars.colorPrimary;');
    const ctx = context();
    await buildStart({ input: input(), dts: false, prune: true, usage: join(dir, '*.ts').replace(/\\/g, '/') }, ctx);
    expect(ctx.watched).toEqual([join(dir, 'a.css'), join(dir, 'app.ts')]);
  });

  it('watches the scanned files when loading the virtual module', async () => {
    const hooks = plugin.raw({ input: input(), dts: false }, { framework: 'esbuild' }) as unknown as Hooks;
    const ctx = context();
    expect(await hooks.load.call(ctx, '\0css-typed-vars/vars')).toContain('colorPrimary');
    expect(ctx.watched).toEqual([join(dir, 'a.css')]);
  });

  it("doesn't call addWatchFile from buildStart with esbuild, which doesn't allow it there", async () => {
    const hooks = plugin.raw({ input: input(), dts: false }, { framework: 'esbuild' }) as unknown as Hooks;
    const ctx = context();
    await hooks.buildStart.call(ctx);
    expect(ctx.watched).toEqual([]);
  });

  it('has webpack load the virtual module again in every build', async () => {
    // Otherwise it's reused while the watched files are the same: a new stylesheet isn't one of them.
    const hooks = plugin.raw({ input: input(), dts: false }, { framework: 'webpack' } as never) as unknown as Hooks;
    const cacheable = vi.fn();
    const ctx = Object.assign(context(), { getNativeBuildContext: () => ({ framework: 'webpack', loaderContext: { cacheable } }) });
    await hooks.load.call(ctx, '/src/app.js');
    expect(cacheable).not.toHaveBeenCalled();
    await hooks.load.call(ctx, '\0css-typed-vars/vars');
    expect(cacheable).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('leaves watching to the Vite dev server', async () => {
    const hooks = plugin.raw({ input: input(), dts: false }, { framework: 'vite' }) as unknown as Hooks;
    hooks.vite.configResolved({ command: 'serve' });
    const ctx = context();
    await hooks.buildStart.call(ctx);
    await hooks.load.call(ctx, '\0css-typed-vars/vars');
    expect(ctx.watched).toEqual([]);
  });
});

describe('plugin in esbuild', () => {
  it('bundles the variables, and has esbuild call it for nothing but them', async () => {
    const filters: RegExp[] = [];
    const cssTypedVars = plugin.esbuild({ input: join(dir, 'a.css').replace(/\\/g, '/'), dts: false });
    const result = await build({
      stdin: { contents: "import { cssVars } from 'css-typed-vars/vars'; console.log(cssVars.colorPrimary);", resolveDir: dir },
      bundle: true,
      write: false,
      logLevel: 'silent',
      plugins: [{
        name: 'record-filters',
        setup: (esbuild) => cssTypedVars.setup({
          ...esbuild,
          onResolve: (options, callback) => { filters.push(options.filter); esbuild.onResolve(options, callback); },
          onLoad: (options, callback) => { filters.push(options.filter); esbuild.onLoad(options, callback); },
        }),
      }],
    });
    expect(result.outputFiles[0].text).toContain('var(--color-primary)');
    expect(filters).toHaveLength(2);
    // Each call crosses from esbuild to Node.js, which a large bundle feels.
    for (const filter of filters) {
      for (const other of ['react', './cssVars', '/project/src/app.js', '/project/node_modules/css-typed-vars/dist/vars.js']) {
        expect(filter.test(other)).toBe(false);
      }
    }
  });
});

describe('plugin Vite dev server', () => {
  // A directory of its own, so a test that adds a variable cannot change the file
  // the other tests scan.
  const devInput = () => join(dir, 'dev', '*.css').replace(/\\/g, '/');

  // Mounts the plugin as Vite does in development: `configResolved` says `serve`,
  // then `buildStart`, then `configureServer` with the dev server.
  async function mount(options: Options, module: unknown = {}) {
    const dev = viteServer({ module });
    const hooks = plugin.raw(options, { framework: 'vite' }) as unknown as Hooks;
    hooks.vite.configResolved({ command: 'serve' });
    await hooks.buildStart.call(context());
    hooks.vite.configureServer(dev.server);
    return dev;
  }

  it('regenerates the output and asks for a reload when an input file changes', async () => {
    await mkdir(join(dir, 'dev'), { recursive: true });
    await writeFile(join(dir, 'dev', 'a.css'), ':root { --color-primary: red; }');
    const dts = join(dir, 'dev', 'types', 'vars.d.ts');
    const dev = await mount({ input: devInput(), dts });

    await writeFile(join(dir, 'dev', 'a.css'), ':root { --color-primary: red; --color-accent: blue; }');
    dev.emit('change', join(dir, 'dev', 'a.css'));
    await eventually(() => expect(dev.record.sent).toEqual([{ type: 'full-reload' }]));

    expect(await readFile(dts, 'utf8')).toContain("colorAccent: 'var(--color-accent)'");
    expect(dev.record.invalidated).toHaveLength(1);
  });

  it('coalesces a burst of changes into one regeneration and one reload', async () => {
    const dts = join(dir, 'dev', 'types', 'vars.d.ts');
    const dev = await mount({ input: devInput(), dts });

    await writeFile(join(dir, 'dev', 'a.css'), ':root { --color-primary: green; }');
    dev.emit('change', join(dir, 'dev', 'a.css'));
    await wait(20);
    dev.emit('change', join(dir, 'dev', 'a.css'));
    await eventually(() => expect(dev.record.sent).not.toEqual([]));
    // Long enough for a second regeneration, if there were one.
    await wait(200);

    expect(dev.record.sent).toEqual([{ type: 'full-reload' }]);
  });

  it('ignores a change to a file outside the input, the usage files and the output', async () => {
    const dts = join(dir, 'dev', 'types', 'vars.d.ts');
    const dev = await mount({ input: devInput(), dts });
    dev.emit('change', join(dir, 'dev', 'notes.txt'));
    await wait(200);
    expect(dev.record.sent).toEqual([]);
  });

  it('ignores its own output even when the usage glob matches it', async () => {
    const dts = join(dir, 'dev', 'src', 'vars.d.ts');
    await mkdir(join(dir, 'dev', 'src'), { recursive: true });
    await writeFile(join(dir, 'dev', 'src', 'app.ts'), 'cssVars.colorPrimary;');
    const dev = await mount({
      input: devInput(),
      dts,
      prune: true,
      usage: join(dir, 'dev', 'src', '*.ts').replace(/\\/g, '/'),
    });
    const before = await readFile(dts, 'utf8');
    dev.emit('change', dts);
    await wait(200);
    expect(dev.record.sent).toEqual([]);
    expect(await readFile(dts, 'utf8')).toBe(before);
  });

  it('regenerates without a reload when the virtual module is not in the graph', async () => {
    const dts = join(dir, 'dev', 'types', 'vars.d.ts');
    const dev = await mount({ input: devInput(), dts }, null);
    await writeFile(join(dir, 'dev', 'a.css'), ':root { --color-primary: purple; --color-muted: grey; }');
    dev.emit('change', join(dir, 'dev', 'a.css'));
    await eventually(async () => expect(await readFile(dts, 'utf8')).toContain('colorMuted'));
    // The reload, if there were one, comes right after the write.
    await wait(50);
    expect(dev.record.invalidated).toEqual([]);
    expect(dev.record.sent).toEqual([]);
  });

  it('reloads every environment that has loaded the virtual module', async () => {
    const dts = join(dir, 'dev', 'types', 'vars.d.ts');
    const dev = viteServer();
    const environment = (module: unknown) => {
      const { server, record } = viteServer({ module });
      return { record, moduleGraph: server.moduleGraph, hot: server.ws };
    };
    const environments = { client: environment({}), ssr: environment(null), rsc: environment({}) };
    const hooks = plugin.raw({ input: devInput(), dts }, { framework: 'vite' }) as unknown as Hooks;
    hooks.vite.configResolved({ command: 'serve' });
    hooks.vite.configureServer(Object.assign(dev.server, { environments }));

    await writeFile(join(dir, 'dev', 'a.css'), ':root { --color-primary: orange; }');
    dev.emit('change', join(dir, 'dev', 'a.css'));
    await eventually(() => expect(environments.rsc.record.sent).not.toEqual([]));

    for (const { record } of [environments.client, environments.rsc]) {
      expect(record.invalidated).toHaveLength(1);
      expect(record.sent).toEqual([{ type: 'full-reload' }]);
    }
    expect(environments.ssr.record.sent).toEqual([]);
  });

  it('watches the directories a glob outside the Vite root points at', async () => {
    await mkdir(join(dir, 'shared'), { recursive: true });
    await writeFile(join(dir, 'shared', 'b.css'), ':root { --space-md: 16px; }');
    const dts = join(dir, 'dev', 'types', 'vars.d.ts');
    const outside = join(dir, 'shared', '*.css').replace(/\\/g, '/');
    const dev = await mount({ input: outside, dts });
    expect(dev.record.added).toContain(join(dir, 'shared'));
  });
});

describe('plugin in server code of the Vite dev server', () => {
  it("serves the variables, not the package's empty stub", async () => {
    // A project with the package installed: its `vars` export is what Node.js loads
    // when Vite leaves the import to it.
    const root = await realpath(await mkdtemp(join(tmpdir(), 'css-typed-vars-ssr-')));
    const installed = join(root, 'node_modules', 'css-typed-vars');
    await mkdir(installed, { recursive: true });
    await writeFile(join(installed, 'package.json'), JSON.stringify({ name: 'css-typed-vars', type: 'module', exports: { './vars': './vars.js' } }));
    await writeFile(join(installed, 'vars.js'), 'export const cssVars = {};');
    await writeFile(join(root, 'a.css'), ':root { --color-primary: red; }');
    await writeFile(join(root, 'entry.js'), "export { cssVars } from 'css-typed-vars/vars';");
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, ws: false },
      plugins: [plugin.vite({ input: join(root, '*.css').replace(/\\/g, '/'), dts: false }) as PluginOption],
    });
    try {
      const { cssVars } = await server.ssrLoadModule('/entry.js');
      expect(cssVars).toEqual({ colorPrimary: 'var(--color-primary)' });
    } finally {
      await server.close();
      await rm(root, { recursive: true });
    }
  });

  it('keeps the package out of the external ones of every environment', () => {
    // Vite 6 and later: an environment other than `ssr` doesn't read the `ssr` options.
    const { vite } = plugin.raw({ input: '*.css' }, { framework: 'vite' }) as unknown as { vite: { configEnvironment: () => unknown } };
    expect(vite.configEnvironment()).toEqual({ resolve: { noExternal: ['css-typed-vars'] } });
  });
});

describe('declaration fallback outside node_modules', () => {
  const declaration = [
    "export declare const cssVars: {",
    "  colorPrimary: 'var(--color-primary)';",
    '};',
    '',
    'export type CssVarName = keyof typeof cssVars;',
    '',
  ].join('\n');

  it('wraps a declaration in the module the package exports', () => {
    const ambient = ambientDeclaration(declaration);
    expect(ambient).toContain("declare module 'css-typed-vars/vars' {");
    expect(ambient).toContain('  export const cssVars: {');
    expect(ambient).toContain('  export type CssVarName = keyof typeof cssVars;');
    // `declare` is not allowed inside an ambient module declaration.
    expect(ambient).not.toContain('export declare');
  });

  it('writes the ambient module when the package cannot write into node_modules', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // A directory where the declaration file would go makes every write to it fail.
    const blocked = join(dir, 'blocked', 'generated.d.ts');
    await mkdir(blocked, { recursive: true });
    const cwd = join(dir, 'project');
    await writeOutputs([[blocked, declaration]], { fallbackPaths: [blocked], cwd });
    const written = await readFile(join(cwd, '.css-typed-vars', 'vars.d.ts'), 'utf8');
    expect(written).toContain("declare module 'css-typed-vars/vars'");
    expect(written).toContain('colorPrimary');
    expect(await readFile(join(cwd, '.css-typed-vars', 'vars.d.cts'), 'utf8')).toBe(written);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('add ".css-typed-vars/*.d.ts" to "include"');
    warn.mockRestore();
  });

  it('names the reason and says it once, while the ambient module keeps following the styles', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const blocked = join(dir, 'blocked-again', 'generated.d.ts');
    await mkdir(blocked, { recursive: true });
    const cwd = join(dir, 'project-again');
    // One object for the plugin's lifetime: every rescan and rebuild passes it.
    const fallback = { fallbackPaths: [blocked], cwd };
    await writeOutputs([[blocked, declaration]], fallback);
    await writeOutputs([[blocked, declaration.replace(/colorPrimary/g, 'colorAccent')]], fallback);
    expect(await readFile(join(cwd, '.css-typed-vars', 'vars.d.ts'), 'utf8')).toContain('colorAccent');
    expect(warn).toHaveBeenCalledOnce();
    // The system's error code, which differs between platforms for a directory.
    expect(warn.mock.calls[0][0]).toMatch(/into node_modules \(E[A-Z]+\)/);
    warn.mockRestore();
  });

  it('leaves the error of an explicit dts path to the user', async () => {
    const blocked = join(dir, 'explicit', 'vars.d.ts');
    await mkdir(blocked, { recursive: true });
    await expect(writeOutputs([[blocked, declaration]], { fallbackPaths: [], cwd: dir })).rejects.toThrow();
  });

  it('writes the usual path when it is writable', async () => {
    const target = join(dir, 'writable', 'vars.d.ts');
    await writeOutputs([[target, declaration]], { fallbackPaths: [target], cwd: dir });
    expect(await readFile(target, 'utf8')).toBe(declaration);
    expect(await readdir(join(dir, '.css-typed-vars')).catch(() => [])).not.toContain('vars.d.ts');
  });
});

describe('package.json exports', () => {
  it('gives every entry its own types for import and for require', async () => {
    const pkg = JSON.parse(await readFile(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as {
      exports: Record<string, string | Record<'import' | 'require', { types: string; default: string }>>;
    };
    for (const [entry, target] of Object.entries(pkg.exports)) {
      if (typeof target === 'string') continue;
      expect(Object.keys(target), entry).toEqual(['import', 'require']);
      expect(Object.keys(target.import), entry).toEqual(['types', 'default']);
      expect(Object.keys(target.require), entry).toEqual(['types', 'default']);
      expect(target.import.types, entry).toMatch(/\.d\.ts$/);
      expect(target.import.default, entry).toMatch(/\.js$/);
      expect(target.require.types, entry).toBe(target.import.types.replace(/\.d\.ts$/, '.d.cts'));
      expect(target.require.default, entry).toBe(target.import.default.replace(/\.js$/, '.cjs'));
    }
  });
});
