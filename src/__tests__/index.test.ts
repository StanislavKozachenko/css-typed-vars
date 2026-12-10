import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { generate, checkGenerated, findUnusedVars, findUndefinedRefs, defineConfig } from '../index.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true });
});

describe('generate', () => {
  it('writes cssVars.ts with typed constants', async () => {
    const input = join(dir, 'vars.css');
    const output = join(dir, 'cssVars.ts');

    const { writeFile } = await import('node:fs/promises');
    await writeFile(input, ':root { --color-primary: red; --spacing-md: 8px; }');

    await generate({ input, output });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("colorPrimary: 'var(--color-primary)'");
    expect(result).toContain("spacingMd: 'var(--spacing-md)'");
    expect(result).toContain('export const cssVars');
    expect(result).toContain('export type CssVarName');
  });

  it('creates output directory if it does not exist', async () => {
    const input = join(dir, 'vars.css');
    const output = join(dir, 'nested', 'deep', 'cssVars.ts');

    await generate({ input, output });

    const result = await readFile(output, 'utf8');
    expect(result).toContain('export const cssVars');
  });

  it('excludes files matching exclude pattern', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const subdir = join(dir, 'vendor');
    await mkdir(subdir, { recursive: true });
    await writeFile(join(subdir, 'lib.css'), ':root { --vendor-var: 1px; }');

    const output = join(dir, 'excludeVars.ts');
    await generate({ input: `${dir}/**/*.css`, output, exclude: `${dir}/vendor/**` });

    const result = await readFile(output, 'utf8');
    expect(result).not.toContain('--vendor-var');
  });

  it('generates JS file and .d.ts when output ends in .js', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'js-test.css');
    const output = join(dir, 'cssVars.js');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });

    const js = await readFile(join(dir, 'cssVars.js'), 'utf8');
    const dts = await readFile(join(dir, 'cssVars.d.ts'), 'utf8');
    expect(js).toContain("colorPrimary: 'var(--color-primary)'");
    expect(js).not.toContain('as const');
    expect(dts).toContain('export declare const cssVars');
    expect(dts).toContain("colorPrimary: 'var(--color-primary)';");
  });

  it('generates an ESM file and .d.mts when output ends in .mjs', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'mjs-test.css');
    const output = join(dir, 'cssVars.mjs');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });

    const js = await readFile(join(dir, 'cssVars.mjs'), 'utf8');
    const dts = await readFile(join(dir, 'cssVars.d.mts'), 'utf8');
    expect(js).toContain('export const cssVars = {');
    expect(js).toContain("colorPrimary: 'var(--color-primary)'");
    expect(js).not.toContain('as const');
    expect(dts).toContain('export declare const cssVars');
  });

  it('generates JS file and .d.ts when output ends in .JS (case-insensitive)', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'uppercase-ext-test.css');
    const output = join(dir, 'cssVars.JS');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });

    const js = await readFile(output, 'utf8');
    const dts = await readFile(join(dir, 'cssVars.d.ts'), 'utf8');
    expect(js).toContain("colorPrimary: 'var(--color-primary)'");
    expect(js).not.toContain('as const');
    expect(dts).toContain('export declare const cssVars');
  });

  it('generates a CommonJS file and .d.cts when output ends in .cjs', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'cjs-test.css');
    const output = join(dir, 'cssVars.cjs');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });

    const js = await readFile(join(dir, 'cssVars.cjs'), 'utf8');
    const dts = await readFile(join(dir, 'cssVars.d.cts'), 'utf8');
    expect(js).toContain("'use strict';");
    expect(js).toContain('const cssVars = {');
    expect(js).toContain("colorPrimary: 'var(--color-primary)'");
    expect(js).toContain('module.exports = { cssVars };');
    expect(js).not.toContain('export const');
    expect(js).not.toContain('as const');
    expect(dts).toContain('export declare const cssVars');
  });

  it('applies snake naming to generated output', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'naming-test.css');
    const output = join(dir, 'snakeVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output, naming: 'snake' });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("color_primary: 'var(--color-primary)'");
  });

  it('picks up variables from additional selectors', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'selectors-test.css');
    const output = join(dir, 'selectorVars.ts');
    await writeFile(input, ':root { --color-primary: red; } .dark { --color-bg: #111; }');

    await generate({ input, output, selectors: ['.dark'] });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("colorPrimary: 'var(--color-primary)'");
    expect(result).toContain("colorBg: 'var(--color-bg)'");
  });

  it('applies prefix to generated output', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'prefix-test.css');
    const output = join(dir, 'prefixVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output, prefix: 'theme' });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("themeColorPrimary: 'var(--color-primary)'");
    expect(result).not.toContain("colorPrimary: 'var(--color-primary)'");
  });

  it('emits a JSDoc @default comment with the declared CSS value', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'default-test.css');
    const output = join(dir, 'defaultVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("/** @default red */\n  colorPrimary: 'var(--color-primary)',");
  });

  it('emits a JSDoc @default comment in the .d.ts sidecar for JS output', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'default-js-test.css');
    const output = join(dir, 'defaultVars.js');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });

    const dts = await readFile(join(dir, 'defaultVars.d.ts'), 'utf8');
    expect(dts).toContain("/** @default red */\n  colorPrimary: 'var(--color-primary)';");
  });

  it('emits an @syntax JSDoc comment and a union type from an @property rule', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'property-test.css');
    const output = join(dir, 'propertyVars.ts');
    await writeFile(input, `
      @property --theme-mode { syntax: "light | dark | system"; inherits: true; initial-value: light; }
      :root { --theme-mode: light; }
    `);

    await generate({ input, output });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("   * @default light\n   * @syntax light | dark | system\n   */\n  themeMode: 'var(--theme-mode)',");
    expect(result).toContain("export type ThemeModeSyntax = 'light' | 'dark' | 'system';");
  });

  it('emits a variable declared only by an @property rule', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'property-only.css');
    const output = join(dir, 'propertyOnlyVars.ts');
    await writeFile(input, '@property --only { syntax: "<color>"; inherits: false; initial-value: red; }');

    await generate({ input, output });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("only: 'var(--only)'");
    expect(result).toContain('@default red');
    expect(result).toContain('@syntax <color>');

    const tokensOutput = join(dir, 'propertyOnlyTokens.json');
    await generate({ input, output: tokensOutput });
    expect(JSON.parse(await readFile(tokensOutput, 'utf8'))).toEqual({
      only: { $value: 'red', $type: 'color' },
    });
  });

  it('warns when generated keys collide', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'collision-test.css');
    const output = join(dir, 'collisionVars.ts');
    await writeFile(input, ':root { --my--var: 1px; --my-var: 2px; }');

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await generate({ input, output });

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('multiple CSS variables map to the same key "myVar" (--my--var, --my-var)'),
    );
    warn.mockRestore();
  });

  it('emits theme values and keeps theme-only vars', async () => {
    const input = join(dir, 'themes.css');
    const output = join(dir, 'themeVars.ts');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(input, ':root { --color-bg: #fff; } [data-theme="dark"] { --color-bg: #000; --glow: 2px; }');

    await generate({ input, output, themes: { dark: '[data-theme="dark"]' } });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("  /**\n   * @default #fff\n   * @theme dark #000\n   */\n  colorBg: 'var(--color-bg)',");
    expect(result).toContain("  /** @theme dark 2px */\n  glow: 'var(--glow)',");
  });

  it('writes a DTCG tokens file when output ends with .json', async () => {
    const input = join(dir, 'tokens.css');
    const output = join(dir, 'tokens.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(input, '@property --color-primary { syntax: "<color>"; inherits: true; initial-value: red; } :root { --color-primary: #3b82f6; --color-link: var(--color-primary); }');

    await generate({ input, output, group: true });

    expect(JSON.parse(await readFile(output, 'utf8'))).toEqual({
      color: {
        link: { $value: '{color.primary}' },
        primary: { $value: '#3b82f6', $type: 'color' },
      },
    });
    expect(await checkGenerated({ input, output, group: true })).toBe(true);
    await writeFile(input, ':root { --color-primary: #000; }');
    expect(await checkGenerated({ input, output, group: true })).toBe(false);
  });

  it('carries CSS doc comments into the generated JSDoc', async () => {
    const input = join(dir, 'docs.css');
    const output = join(dir, 'docVars.ts');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(input, ':root {\n  /** Page background. */\n  --color-bg: #fff;\n  /** @deprecated use --color-bg */\n  --bg: #fff;\n}\n');

    await generate({ input, output });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("  /**\n   * @default #fff\n   * @deprecated use --color-bg\n   */\n  bg: 'var(--bg)',");
    expect(result).toContain("  /**\n   * Page background.\n   * @default #fff\n   */\n  colorBg: 'var(--color-bg)',");
  });

  it('prunes a var with no detected usage and warns about it', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'prune-test.css');
    const output = join(dir, 'pruneVars.ts');
    const srcDir = join(dir, 'prune-src');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --spacing-md: 8px; }');
    await writeFile(join(srcDir, 'app.ts'), 'const c = cssVars.colorPrimary;');

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await generate({ input, output, prune: true, usage: `${srcDir}/*.ts` });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('pruned 1 unused variable(s): --spacing-md'));
    warn.mockRestore();

    const result = await readFile(output, 'utf8');
    expect(result).toContain("colorPrimary: 'var(--color-primary)'");
    expect(result).not.toContain('spacingMd');
  });

  it('keeps every var when all are used', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'prune-all-used.css');
    const output = join(dir, 'pruneAllUsedVars.ts');
    const srcDir = join(dir, 'prune-src-2');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; }');
    await writeFile(join(srcDir, 'app.ts'), 'const c = cssVars.colorPrimary;');

    await generate({ input, output, prune: true, usage: `${srcDir}/*.ts` });

    const result = await readFile(output, 'utf8');
    expect(result).toContain("colorPrimary: 'var(--color-primary)'");
  });

  it('prunes grouped leaves by their nested cssVars.<group>.<key> usage', async () => {
    const input = join(dir, 'prune-group.css');
    const output = join(dir, 'pruneGroupVars.ts');
    const srcDir = join(dir, 'prune-group-src');
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --color-secondary: blue; --spacing-md: 8px; --gap: 4px; }');
    await writeFile(join(srcDir, 'a.ts'), "cssVars.color.primary; cssVars['gap'];");
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await generate({ input, output, prune: true, group: true, usage: `${srcDir}/*.ts` });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('pruned 2 unused variable(s): --color-secondary, --spacing-md'));
    warn.mockRestore();

    const result = await readFile(output, 'utf8');
    expect(result).toContain("primary: 'var(--color-primary)'");
    expect(result).toContain("gap: 'var(--gap)'");
    expect(result).not.toContain('--color-secondary');
    expect(result).not.toContain('spacing');
  });

  it('keeps every leaf of a group referenced as a whole', async () => {
    const input = join(dir, 'prune-group-whole.css');
    const output = join(dir, 'pruneGroupWholeVars.ts');
    const srcDir = join(dir, 'prune-group-whole-src');
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --color-secondary: blue; --spacing-md: 8px; }');
    await writeFile(join(srcDir, 'a.ts'), 'const palette = Object.values(cssVars.color);');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await generate({ input, output, prune: true, group: true, usage: `${srcDir}/*.ts` });
    warn.mockRestore();

    const result = await readFile(output, 'utf8');
    expect(result).toContain("primary: 'var(--color-primary)'");
    expect(result).toContain("secondary: 'var(--color-secondary)'");
    expect(result).not.toContain('--spacing-md');
  });

  it('throws when prune is used without usage', async () => {
    const input = join(dir, 'prune-no-usage.css');
    const output = join(dir, 'pruneNoUsageVars.ts');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(input, ':root { --color-primary: red; }');

    await expect(generate({ input, output, prune: true })).rejects.toThrow(/requires "usage"/);
  });
});

describe('generate with an output among the input files', () => {
  it('rejects without writing, for generate and checkGenerated', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'self.css');
    await writeFile(input, ':root { --a: 1; }');

    await expect(generate({ input: `${dir}/self.*`, output: input })).rejects.toThrow('is one of the input files');
    await expect(checkGenerated({ input, output: input })).rejects.toThrow('is one of the input files');
    expect(await readFile(input, 'utf8')).toBe(':root { --a: 1; }');
  });

  it.skipIf(!['win32', 'darwin'].includes(process.platform))('rejects an output that differs from an input only by case', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const root = await mkdtemp(join(dir, 'case-'));
    await mkdir(join(root, 'case'));
    const input = join(root, 'case', 'Input.css');
    await writeFile(input, ':root { --a: 1; }');

    await expect(generate({ input, output: join(root, 'CASE', 'INPUT.CSS') })).rejects.toThrow('is one of the input files');
    expect(await readFile(input, 'utf8')).toBe(':root { --a: 1; }');
  });

  it('rejects a symlinked output that points at an input file', async () => {
    const { writeFile, symlink } = await import('node:fs/promises');
    const root = await mkdtemp(join(dir, 'symlink-'));
    const input = join(root, 'input.css');
    const link = join(root, 'out.css');
    await writeFile(input, ':root { --a: 1; }');
    try {
      await symlink(input, link, 'file');
    } catch {
      return; // symlinks aren't available here (e.g. Windows without the privilege)
    }

    await expect(generate({ input, output: link })).rejects.toThrow('is one of the input files');
    expect(await readFile(input, 'utf8')).toBe(':root { --a: 1; }');
  });

  it("rejects an output whose declaration sidecar is an input file", async () => {
    const { writeFile } = await import('node:fs/promises');
    const root = await mkdtemp(join(dir, 'sidecar-'));
    const input = join(root, 'vars.d.ts');
    await writeFile(input, ':root { --a: 1; }');

    await expect(generate({ input, output: join(root, 'vars.js') })).rejects.toThrow('is one of the input files');
    expect(await readFile(input, 'utf8')).toBe(':root { --a: 1; }');
  });
});

describe('generate with a .d.ts output', () => {
  it('writes the declarations alone, the same as next to a JS output', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'dts-output.css');
    await writeFile(input, ":root { --color-primary: red; } @property --mode { syntax: 'light | dark'; inherits: true; initial-value: light; } :root { --mode: dark; }");

    await generate({ input, output: join(dir, 'dts-js', 'vars.js'), helpers: true });
    const next = await readFile(join(dir, 'dts-js', 'vars.d.ts'), 'utf8');
    for (const name of ['vars.d.ts', 'vars.d.mts', 'vars.d.cts']) {
      const output = join(dir, 'dts-only', name);
      await generate({ input, output, helpers: true });
      expect(await readFile(output, 'utf8')).toBe(next);
      expect(await checkGenerated({ input, output, helpers: true })).toBe(true);
    }
    expect(next).toContain('export declare const cssVars: {');
    expect(next).not.toContain('as const');
  });
});

describe('a glob that matches no files', () => {
  const messages = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.map(([message]) => String(message));

  it('is an error for generate instead of "no CSS custom properties found"', async () => {
    const input = [`${dir}/missing/*.css`, `${dir}/missing/*.scss`];
    await expect(generate({ input, output: join(dir, 'missingVars.ts') }))
      .rejects.toThrow(/no files matched input .*missing\/\*\.css.*missing\/\*\.scss/);
    await expect(readFile(join(dir, 'missingVars.ts'), 'utf8')).rejects.toThrow();
  });

  it('still reports files without custom properties as such', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'no-vars.css');
    await writeFile(input, '.a { color: red; }');

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await generate({ input, output: join(dir, 'noVars.ts') });
    const warnings = messages(warn);
    warn.mockRestore();

    expect(warnings).toEqual(['css-typed-vars: no CSS custom properties found.']);
  });

  it('is not reported when another glob of the same option matches', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'one-of-two.css');
    await writeFile(input, ':root { --a: 1; }');

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await generate({ input: [input, `${dir}/missing/*.css`], output: join(dir, 'oneOfTwoVars.ts') });
    const warnings = messages(warn);
    warn.mockRestore();

    expect(warnings).toEqual([]);
  });

  it('is an error for usage and refsSource too', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'unmatched-usage.css');
    await writeFile(input, ':root { --a: 1; }');

    await expect(findUnusedVars({ input, usage: `${dir}/missing/*.ts` })).rejects.toThrow(/no files matched usage/);
    await expect(findUndefinedRefs({ input, refsSource: `${dir}/missing/*.tsx` })).rejects.toThrow(/no files matched refsSource/);
    await expect(findUndefinedRefs({ input: `${dir}/missing/*.css` })).rejects.toThrow(/no files matched input/);
  });
});

describe('findUnusedVars', () => {
  it('reports vars with no detected usage without writing anything', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-test.css');
    const srcDir = join(dir, 'unused-src');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --spacing-md: 8px; }');
    await writeFile(join(srcDir, 'app.ts'), 'const c = cssVars.colorPrimary;');

    const unused = await findUnusedVars({ input, usage: `${srcDir}/*.ts` });
    expect(unused).toEqual(['--spacing-md']);
  });

  it('reports nothing when cssVars is indexed with a computed key', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-dynamic.css');
    const srcDir = join(dir, 'unused-src-dynamic');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --spacing-md: 8px; }');
    await writeFile(join(srcDir, 'app.ts'), 'const get = (key: CssVarName) => cssVars[key];');

    expect(await findUnusedVars({ input, usage: `${srcDir}/*.ts` })).toEqual([]);
    expect(await findUnusedVars({ input, usage: `${srcDir}/*.ts`, group: true })).toEqual([]);
  });

  it('returns an empty array when everything is used', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-none.css');
    const srcDir = join(dir, 'unused-src-2');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; }');
    await writeFile(join(srcDir, 'app.ts'), 'cssVars.colorPrimary');

    expect(await findUnusedVars({ input, usage: `${srcDir}/*.ts` })).toEqual([]);
  });

  it('matches grouped usage when group is set', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-group.css');
    const srcDir = join(dir, 'unused-src-group');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --color-secondary: blue; }');
    await writeFile(join(srcDir, 'app.ts'), "cssVars['color'].primary");

    expect(await findUnusedVars({ input, group: true, usage: `${srcDir}/*.ts` })).toEqual(['--color-secondary']);
  });

  it('counts destructured and optionally chained keys as used', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-destructured.css');
    const srcDir = join(dir, 'unused-src-destructured');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --color-secondary: blue; --gap: 4px; --radius: 2px; }');
    await writeFile(join(srcDir, 'flat.ts'), 'const { colorPrimary, gap: g } = cssVars; cssVars?.radius;');
    await writeFile(join(srcDir, 'grouped.ts'), 'const { primary } = cssVars.color; const { gap } = cssVars;');

    expect(await findUnusedVars({ input, usage: `${srcDir}/flat.ts` })).toEqual(['--color-secondary']);
    expect(await findUnusedVars({ input, group: true, usage: `${srcDir}/grouped.ts` })).toEqual(['--color-secondary', '--radius']);
  });

  it('counts a type-annotated destructure as usage', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-typed.css');
    const srcDir = join(dir, 'unused-src-typed');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --spacing-md: 8px; }');
    await writeFile(join(srcDir, 'app.ts'), 'const { colorPrimary }: Props = cssVars;');

    expect(await findUnusedVars({ input, usage: `${srcDir}/*.ts` })).toEqual(['--spacing-md']);
  });

  it('keeps every var when cssVars is passed around as a bare value', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const input = join(dir, 'unused-bare.css');
    const srcDir = join(dir, 'unused-src-bare');
    await mkdir(srcDir, { recursive: true });
    await writeFile(input, ':root { --color-primary: red; --spacing-md: 8px; }');
    await writeFile(join(srcDir, 'app.ts'), 'console.log(cssVars);');

    expect(await findUnusedVars({ input, usage: `${srcDir}/*.ts` })).toEqual([]);
  });

  it('throws when called without usage', async () => {
    const input = join(dir, 'unused-no-usage.css');
    await expect(findUnusedVars({ input })).rejects.toThrow(/requires "usage"/);
  });
});

describe('findUndefinedRefs', () => {
  it('reports references to undeclared vars across files, flagging fallbacks', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const cssDir = join(dir, 'refs');
    await mkdir(cssDir, { recursive: true });
    await writeFile(join(cssDir, 'a.css'), ':root { --color-primary: red; }\n@property --radius { syntax: "<length>"; inherits: false; initial-value: 0; }');
    await writeFile(join(cssDir, 'b.css'), '.btn {\n  --btn-pad: 4px;\n  color: var(--color-primary);\n  padding: var(--btn-pad) var(--typo);\n  border-radius: var(--radius);\n  gap: var(--maybe, 2px);\n  z-index: var(--tw-z);\n}');

    const refs = await findUndefinedRefs({ input: `${cssDir}/*.css`, refsIgnore: ['--tw-*'] });
    expect(refs.map(({ name, hasFallback, line, column }) => ({ name, hasFallback, line, column }))).toEqual([
      { name: '--typo', hasFallback: false, line: 4, column: 27 },
      { name: '--maybe', hasFallback: true, line: 6, column: 8 },
    ]);
    expect(refs[0].file.replace(/\\/g, '/')).toMatch(/refs\/b\.css$/);
  });

  it('returns nothing when every reference is declared', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const cssDir = join(dir, 'refs-ok');
    await mkdir(cssDir, { recursive: true });
    await writeFile(join(cssDir, 'a.css'), ':root { --a: 1px; --b: var(--a); }');
    expect(await findUndefinedRefs({ input: `${cssDir}/*.css` })).toEqual([]);
  });

  it('also checks references in refsSource files, counting the names they set as declared', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    const root = join(dir, 'refs-source');
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'a.css'), ':root { --color-primary: red; } .card { gap: var(--card-gap); }');
    await writeFile(join(root, 'src', 'Card.tsx'), [
      "<div style={{ '--card-gap': '4px' }} />;",
      "<p style={{ color: 'var(--color-primary)', margin: 'var(--colr-primary)' }} />;",
      '<b className="bg-(--tw-ring) text-[var(--missing,red)]" />;',
    ].join('\n'));
    const input = `${root}/*.css`.replace(/\\/g, '/');
    const refsSource = `${root}/src/**/*.tsx`.replace(/\\/g, '/');

    const refs = await findUndefinedRefs({ input, refsSource, refsIgnore: ['--tw-*'] });
    expect(refs.map(({ name, hasFallback, line, column }) => ({ name, hasFallback, line, column }))).toEqual([
      { name: '--colr-primary', hasFallback: false, line: 2, column: 53 },
      { name: '--missing', hasFallback: true, line: 3, column: 36 },
    ]);
    expect(refs[0].file.replace(/\\/g, '/')).toMatch(/src\/Card\.tsx$/);
    // Without refsSource, the CSS reference to the variable set from the component is reported.
    expect((await findUndefinedRefs({ input })).map((ref) => ref.name)).toEqual(['--card-gap']);
  });
});

describe('checkGenerated', () => {
  it('returns false when the output file does not exist yet', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-missing.css');
    const output = join(dir, 'checkMissingVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    expect(await checkGenerated({ input, output })).toBe(false);
  });

  it('returns true when the existing file matches what would be generated', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-fresh.css');
    const output = join(dir, 'checkFreshVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });
    expect(await checkGenerated({ input, output })).toBe(true);
  });

  it('returns false when the CSS source changed since the file was generated', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-stale.css');
    const output = join(dir, 'checkStaleVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });
    await writeFile(input, ':root { --color-primary: blue; }');
    expect(await checkGenerated({ input, output })).toBe(false);
  });

  it('does not write the output file', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-no-write.css');
    const output = join(dir, 'checkNoWriteVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await checkGenerated({ input, output });
    await expect(readFile(output, 'utf8')).rejects.toThrow();
  });

  it('also checks the .d.ts sidecar for JS output', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-js.css');
    const output = join(dir, 'checkJsVars.js');
    const dtsPath = join(dir, 'checkJsVars.d.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });
    expect(await checkGenerated({ input, output })).toBe(true);

    await writeFile(dtsPath, 'export declare const cssVars: {};');
    expect(await checkGenerated({ input, output })).toBe(false);
  });

  it('counts a CRLF copy of the output as up to date, LF as before', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-crlf.css');
    const output = join(dir, 'checkCrlfVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });
    const lf = await readFile(output, 'utf8');
    expect(await checkGenerated({ input, output })).toBe(true);

    // As a Windows checkout (core.autocrlf) or editor would write it.
    await writeFile(output, lf.replace(/\n/g, '\r\n'));
    expect(await checkGenerated({ input, output })).toBe(true);
  });

  it('counts a CRLF .d.ts sidecar as up to date too', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-crlf-js.css');
    const output = join(dir, 'checkCrlfJsVars.js');
    const dtsPath = join(dir, 'checkCrlfJsVars.d.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });
    for (const path of [output, dtsPath]) {
      await writeFile(path, (await readFile(path, 'utf8')).replace(/\n/g, '\r\n'));
    }
    expect(await checkGenerated({ input, output })).toBe(true);
  });

  it('still reports a changed value, whatever the line endings', async () => {
    const { writeFile } = await import('node:fs/promises');
    const input = join(dir, 'check-crlf-stale.css');
    const output = join(dir, 'checkCrlfStaleVars.ts');
    await writeFile(input, ':root { --color-primary: red; }');

    await generate({ input, output });
    await writeFile(output, (await readFile(output, 'utf8')).replace(/\n/g, '\r\n'));
    await writeFile(input, ':root { --color-primary: blue; }');
    expect(await checkGenerated({ input, output })).toBe(false);
  });
});

describe('defineConfig', () => {
  it('returns the config as is, for one target or several', () => {
    const single = { input: 'a.css', output: 'a.ts', naming: 'snake' as const };
    const several = [single, { input: 'b.css', output: 'b.json' }];
    expect(defineConfig(single)).toBe(single);
    expect(defineConfig(several)).toBe(several);
    // @ts-expect-error an invalid naming is a type error
    defineConfig({ naming: 'shouty' });
  });
});

describe('generate skipping unchanged output', () => {
  it('resolves to whether anything was written, leaving unchanged files untouched', async () => {
    const { writeFile, stat, utimes } = await import('node:fs/promises');
    const input = join(dir, 'unchanged.css');
    const output = join(dir, 'unchanged', 'vars.js');
    const dts = join(dir, 'unchanged', 'vars.d.ts');
    await writeFile(input, ':root { --a: 1px; }');
    expect(await generate({ input, output })).toBe(true);

    // Backdate both files, so a rewrite would be visible in their mtime.
    const past = new Date('2020-01-01');
    await utimes(output, past, past);
    await utimes(dts, past, past);
    expect(await generate({ input, output })).toBe(false);
    expect((await stat(output)).mtime.getTime()).toBe(past.getTime());
    expect((await stat(dts)).mtime.getTime()).toBe(past.getTime());

    await writeFile(input, ':root { --a: 1px; --b: 2px; }');
    expect(await generate({ input, output })).toBe(true);
    expect(await readFile(dts, 'utf8')).toContain("b: 'var(--b)'");
  });

  it('leaves a file that only differs in line endings untouched', async () => {
    const { writeFile, stat, utimes } = await import('node:fs/promises');
    const input = join(dir, 'crlf.css');
    const output = join(dir, 'crlf-vars.ts');
    await writeFile(input, ':root { --a: 1px; }');
    await generate({ input, output });

    // As a Windows checkout (core.autocrlf) or editor would write it: same
    // content, CRLF endings. Regenerating must not rewrite (and re-wake) it.
    await writeFile(output, (await readFile(output, 'utf8')).replace(/\n/g, '\r\n'));
    const past = new Date('2020-01-01');
    await utimes(output, past, past);
    expect(await generate({ input, output })).toBe(false);
    expect((await stat(output)).mtime.getTime()).toBe(past.getTime());
    expect((await readFile(output, 'utf8')).includes('\r\n')).toBe(true);
  });
});
