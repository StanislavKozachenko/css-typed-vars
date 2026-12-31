import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rspack, type Configuration, type Stats } from '@rspack/core';
import cssTypedVars, { type Options } from '../rspack.js';

let dir: string;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'css-typed-vars-rspack-')));
  await mkdir(join(dir, 'styles'));
  await write('styles/a.css', ':root { --a: 1; }');
  await write('index.js', "import { cssVars } from 'css-typed-vars/vars'; import './other.js'; console.log(cssVars);");
  await write('other.js', 'console.log(1);');
});

afterEach(async () => {
  await rm(dir, { recursive: true, maxRetries: 10, retryDelay: 100 });
});

const write = (path: string, content: string): Promise<void> => writeFile(join(dir, path), content);

const config = (options: Partial<Options> = {}): Configuration => ({
  mode: 'production',
  context: dir,
  entry: './index.js',
  output: { path: join(dir, 'dist') },
  optimization: { minimize: false },
  cache: { type: 'persistent', storage: { type: 'filesystem', directory: join(dir, 'cache') } },
  plugins: [cssTypedVars({ input: join(dir, 'styles/**/*.css'), dts: false, ...options })],
});

// The custom properties the bundle has.
const bundled = async (): Promise<string[]> =>
  [...(await readFile(join(dir, 'dist/main.js'), 'utf8')).matchAll(/'var\((--[\w-]+)\)'/g)].map((match) => match[1]);

// One build in a compiler of its own, as a run of `rspack build` is.
async function build(options?: Partial<Options>): Promise<string[]> {
  const compiler = rspack(config(options));
  const stats = await new Promise<Stats>((resolve, reject) => {
    compiler.run((error, result) => (error || !result ? reject(error) : resolve(result)));
  });
  await new Promise<void>((resolve) => compiler.close(() => resolve()));
  expect(stats.toJson({ all: false, errors: true }).errors).toEqual([]);
  return bundled();
}

describe('Rspack', () => {
  it('serves the variables, and rebuilds them with a warm persistent cache', async () => {
    expect(await build()).toEqual(['--a']);
    await write('styles/a.css', ':root { --a: 1; --b: 1; }');
    expect(await build()).toEqual(['--a', '--b']);
    // Neither a new stylesheet nor the options are among the files the cache checks.
    await write('styles/new.css', ':root { --new: 1; }');
    expect(await build()).toEqual(['--a', '--b', '--new']);
    await build({ prefix: 'x' });
    expect(await readFile(join(dir, 'dist/main.js'), 'utf8')).toContain("xNew: 'var(--new)'");
    await rm(join(dir, 'styles/new.css'));
    expect(await build()).toEqual(['--a', '--b']);
  }, 30_000);

  it('rebuilds in watch mode when a stylesheet or, with prune, a usage file changes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await write('styles/a.css', ':root { --a: 1; --b: 1; }');
    await write('used.js', 'cssVars.a;');
    const compiler = rspack(config({ prune: true, usage: join(dir, 'used.js') }));
    const errors: unknown[] = [];
    const watching = compiler.watch({ aggregateTimeout: 20 }, (error, stats) => {
      if (error || stats?.hasErrors()) errors.push(error ?? stats?.toString());
    });
    const eventually = (names: string[]) => vi.waitFor(async () => expect(await bundled()).toEqual(names), { timeout: 8000, interval: 50 });
    try {
      await eventually(['--a']);
      await write('used.js', 'cssVars.a; cssVars.b; cssVars.c;');
      await eventually(['--a', '--b']);
      await write('styles/a.css', ':root { --a: 1; --c: 1; }');
      await eventually(['--a', '--c']);
      // A new stylesheet is there from the next rebuild on, whatever it is for.
      await write('styles/b.css', ':root { --b: 1; }');
      await write('other.js', 'console.log(2);');
      await eventually(['--a', '--b', '--c']);
      expect(errors).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => watching!.close(() => compiler.close(() => resolve())));
      vi.restoreAllMocks();
    }
  }, 40_000);
});
