import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// The CLI runs as a real child process, from a bundle of src/cli.ts placed
// inside node_modules so its runtime dependencies (chokidar, fast-glob) resolve.
const cliPath = resolve('node_modules/.cache/css-typed-vars-tests/cli.mjs');
let dir: string;

beforeAll(async () => {
  await build({
    entryPoints: ['src/cli.ts'],
    outfile: cliPath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    logLevel: 'silent',
  });
  dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-cli-'));
});

afterAll(async () => {
  // On Windows, a just-killed --watch process can hold its directory for a moment (EBUSY).
  await rm(dir, { recursive: true, maxRetries: 10, retryDelay: 100 });
});

// Runs the CLI in a fresh project directory containing the given files.
async function runCli(files: Record<string, string>, args: string[]) {
  const cwd = await mkdtemp(join(dir, 'project-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(cwd, path, '..'), { recursive: true });
    await writeFile(join(cwd, path), content);
  }
  const result = spawnSync(process.execPath, [cliPath, ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { cwd, status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const twoTargets = JSON.stringify([
  { input: 'a/*.css', output: 'a/vars.ts' },
  { input: 'b/*.css', output: 'b/vars.ts', naming: 'snake' },
]);

describe('CSS vs SCSS line comments', () => {
  it('keeps // in a .css value', async () => {
    const { cwd, status } = await runCli({
      'styles/a.css': ':root { --cdn: //cdn.example.com; }',
    }, ['--input', 'styles/*.css', '--output', 'vars.ts']);
    expect(status).toBe(0);
    const vars = await readFile(join(cwd, 'vars.ts'), 'utf8');
    expect(vars).toContain("cdn: 'var(--cdn)'");
    expect(vars).toContain('@default //cdn.example.com');
  });

  it('strips a // comment in a .scss file', async () => {
    const { cwd, status } = await runCli({
      'styles/a.scss': ':root {\n  --color: red; // comment\n  --after: 1px;\n}',
    }, ['--input', 'styles/*.scss', '--output', 'vars.ts']);
    expect(status).toBe(0);
    const vars = await readFile(join(cwd, 'vars.ts'), 'utf8');
    expect(vars).toContain("color: 'var(--color)'");
    expect(vars).toContain("after: 'var(--after)'");
    expect(vars).toContain('@default red');
    expect(vars).not.toContain('comment');
  });
});

describe('CLI with an array config', () => {
  it('generates every target', async () => {
    const { cwd, status, stdout } = await runCli({
      'css-typed-vars.config.json': twoTargets,
      'a/x.css': ':root { --color-primary: red; }',
      'b/x.css': ':root { --spacing-md: 8px; }',
    }, []);
    expect(status).toBe(0);
    expect(stdout).toContain('Generated → a/vars.ts');
    expect(stdout).toContain('Generated → b/vars.ts');
    expect(await readFile(join(cwd, 'a/vars.ts'), 'utf8')).toContain("colorPrimary: 'var(--color-primary)'");
    expect(await readFile(join(cwd, 'b/vars.ts'), 'utf8')).toContain("spacing_md: 'var(--spacing-md)'");
  });

  it('checks every target, failing if any is out of date', async () => {
    const { status, stdout, stderr } = await runCli({
      'css-typed-vars.config.json': twoTargets,
      'a/x.css': ':root { --color-primary: red; }',
      'b/x.css': ':root { --spacing-md: 8px; }',
      'a/vars.ts': "// generated — do not edit\nexport const cssVars = {\n  /** @default red */\n  colorPrimary: 'var(--color-primary)',\n} as const;\n\nexport type CssVarName = keyof typeof cssVars;\n",
    }, ['--check']);
    expect(status).toBe(1);
    expect(stdout).toContain('css-typed-vars [a/vars.ts]: "a/vars.ts" is up to date.');
    expect(stderr).toContain('css-typed-vars [b/vars.ts]: "b/vars.ts" is out of date.');
  });

  it('lints references per target', async () => {
    const { status, stdout, stderr } = await runCli({
      'css-typed-vars.config.json': twoTargets,
      'a/x.css': ':root { --a: 1px; } .x { margin: var(--a); }',
      'b/x.css': '.y { color: var(--missing); }',
    }, ['--lint-refs']);
    expect(status).toBe(1);
    expect(stdout).toContain('css-typed-vars [a/vars.ts]: no references to undeclared variables.');
    expect(stderr).toContain('css-typed-vars [b/vars.ts]: 1 reference(s) to undeclared variables:');
    expect(stderr).toMatch(/b\/x\.css:1:13 {2}var\(--missing\)/);
  });

  it('rejects option flags, which would be ambiguous across targets', async () => {
    const { status, stderr } = await runCli({ 'css-typed-vars.config.json': twoTargets }, ['--group', '--naming', 'kebab']);
    expect(status).toBe(1);
    expect(stderr).toContain("css-typed-vars: --naming, --group can't be used with an array config");
  });

  it('names the target that is missing an output', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify([{ input: 'a/*.css', output: 'a/vars.ts' }, { input: 'b/*.css' }]),
    }, []);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars [target 2]: every target needs "input" and "output".');
  });

  it('rejects an empty array', async () => {
    const { status, stderr } = await runCli({ 'css-typed-vars.config.json': '[]' }, []);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars: the config file exports an empty array.');
  });

  it('accepts an array from a .js config too', async () => {
    const { status, stdout } = await runCli({
      'css-typed-vars.config.mjs': `export default ${twoTargets};`,
      'a/x.css': ':root { --a: 1; }',
      'b/x.css': ':root { --b: 2; }',
    }, []);
    expect(status).toBe(0);
    expect(stdout).toContain('Generated → b/vars.ts');
  });
});

describe('CLI with a single config', () => {
  it('reads JSON files that start with a byte order mark', async () => {
    const { cwd, status, stderr } = await runCli({
      'css-typed-vars.config.json': `\uFEFF${JSON.stringify({ input: 'x.css', output: 'vars.ts' })}`,
      'x.css': ':root { --a: 1px; }',
    }, []);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'vars.ts'), 'utf8')).toContain("a: 'var(--a)'");

    // `--init` writes CommonJS for this package.
    const init = await runCli({ 'package.json': '\uFEFF{"type":"commonjs"}', 'x.css': ':root { --a: 1px; }' }, ['--init']);
    expect(await readFile(join(init.cwd, 'css-typed-vars.config.js'), 'utf8')).toContain('module.exports');
  });

  it('applies flags on top of the config file', async () => {
    const { cwd, status } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({ input: 'x.css', output: 'vars.ts' }),
      'x.css': ':root { --color-primary: red; }',
    }, ['--naming', 'constant']);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'vars.ts'), 'utf8')).toContain("COLOR_PRIMARY: 'var(--color-primary)'");
  });

  it('fails when the input glob matches no files', async () => {
    const files = { 'src/x.css': ':root { --a: 1; }' };
    const run = await runCli(files, ['--input', 'scr/*.css', '--output', 'vars.ts']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('css-typed-vars: no files matched input "scr/*.css" (relative to ');
    expect(run.stderr).not.toContain('no CSS custom properties found');
    await expect(readFile(join(run.cwd, 'vars.ts'), 'utf8')).rejects.toThrow();

    const lint = await runCli(files, ['--input', 'scr/*.css', '--lint-refs']);
    expect(lint.status).toBe(1);
    expect(lint.stderr).toContain('css-typed-vars: no files matched input "scr/*.css"');
  });

  it('fails when a prune usage glob matches no files', async () => {
    const files = { 'x.css': ':root { --a: 1; }' };
    const prune = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--prune', '--usage', 'src/*.ts']);
    expect(prune.status).toBe(1);
    expect(prune.stderr).toContain('css-typed-vars: no files matched usage "src/*.ts"');

    const check = await runCli(files, ['--input', 'x.css', '--prune-check', '--usage', 'src/*.ts']);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('css-typed-vars: no files matched usage "src/*.ts"');
  });

  it('refuses an output that is one of the input files, leaving it as it was', async () => {
    const files = { 'src/a.css': ':root { --a: 1; }', 'src/b.css': ':root { --b: 2; }' };
    for (const mode of [[], ['--check']]) {
      const { cwd, status, stderr } = await runCli(files, ['--input', 'src/*.css', '--output', './src/b.css', ...mode]);
      expect(status).toBe(1);
      expect(stderr.trim()).toBe('css-typed-vars: the output "./src/b.css" is one of the input files — generating would overwrite it.');
      expect(await readFile(join(cwd, 'src/b.css'), 'utf8')).toBe(':root { --b: 2; }');
    }
  });

  it("reports an output path that can't be written in one line", async () => {
    const files = { 'x.css': ':root { --a: 1; }', 'out/keep.txt': '', 'types/vars.d.ts/keep.txt': '' };
    const directory = await runCli(files, ['--input', 'x.css', '--output', 'out']);
    expect(directory.status).toBe(1);
    expect(directory.stderr.trim()).toMatch(/^css-typed-vars: cannot write ".*out": it is a directory\.$/);

    const underFile = await runCli(files, ['--input', 'x.css', '--output', 'x.css/vars.ts']);
    expect(underFile.status).toBe(1);
    expect(underFile.stderr.trim()).toMatch(/^css-typed-vars: cannot write ".*vars\.ts": .+\.$/);

    const declaration = await runCli(files, ['--input', 'x.css', '--output', 'types/vars.js']);
    expect(declaration.status).toBe(1);
    expect(declaration.stderr.trim()).toMatch(/^css-typed-vars: cannot write ".*vars\.d\.ts": it is a directory\.$/);
  });

  it('creates the directories of the output path', async () => {
    const { cwd, status } = await runCli({ 'x.css': ':root { --a: 1; }' }, ['--input', 'x.css', '--output', 'src/generated/vars.ts']);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'src/generated/vars.ts'), 'utf8')).toContain("a: 'var(--a)'");
  });

  it('loads a .cjs output with require() and an .mjs output with import(), each with its declaration file', async () => {
    const files = { 'a.css': ':root { --color-primary: red; }' };

    const cjs = await runCli(files, ['--input', 'a.css', '--output', 'out/vars.cjs']);
    expect(cjs.status).toBe(0);
    expect(await readFile(join(cjs.cwd, 'out', 'vars.d.cts'), 'utf8')).toContain('export declare const cssVars');
    const require = createRequire(import.meta.url);
    const commonjs = require(join(cjs.cwd, 'out', 'vars.cjs')) as { cssVars: { colorPrimary: string } };
    expect(commonjs.cssVars.colorPrimary).toBe('var(--color-primary)');

    const mjs = await runCli(files, ['--input', 'a.css', '--output', 'out/vars.mjs']);
    expect(mjs.status).toBe(0);
    expect(await readFile(join(mjs.cwd, 'out', 'vars.d.mts'), 'utf8')).toContain('export declare const cssVars');
    const esm = await import(pathToFileURL(join(mjs.cwd, 'out', 'vars.mjs')).href) as { cssVars: { colorPrimary: string } };
    expect(esm.cssVars.colorPrimary).toBe('var(--color-primary)');
  });

  it('prints usage when input or output is missing', async () => {
    const { status, stderr } = await runCli({}, []);
    expect(status).toBe(1);
    expect(stderr).toContain('Usage: css-typed-vars --input <glob> --output <file>');
  });

  it('keeps the unprefixed messages and rejects incompatible modes', async () => {
    const files = { 'x.css': ':root { --a: 1; }' };
    const check = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--check']);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('css-typed-vars: "vars.ts" is out of date.');
    const both = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--check', '--watch']);
    expect(both.status).toBe(1);
    expect(both.stderr).toContain('css-typed-vars: --check cannot be combined with --watch.');
  });

  it('prints help with every option and exits 0, even with a config file', async () => {
    for (const flag of ['--help', '-h']) {
      const { cwd, status, stdout } = await runCli({
        'css-typed-vars.config.json': JSON.stringify({ input: 'x.css', output: 'vars.ts' }),
        'x.css': ':root { --a: 1; }',
      }, [flag]);
      expect(status).toBe(0);
      expect(stdout).toContain('Usage: css-typed-vars --input <glob> --output <file> [options]');
      for (const option of ['--exclude', '--naming', '--selector', '--usage-exclude', '--refs-ignore', '--lint-refs']) {
        expect(stdout).toContain(option);
      }
      await expect(readFile(join(cwd, 'vars.ts'), 'utf8')).rejects.toThrow();
    }
  });

  it('rejects an unknown option, suggesting the closest one', async () => {
    const { status, stderr } = await runCli({ 'x.css': ':root { --a: 1; }' }, ['--input', 'x.css', '--ouput', 'vars.ts']);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars: unknown option "--ouput". Did you mean --output?');
    const far = await runCli({}, ['--frobnicate']);
    expect(far.stderr).toContain('unknown option "--frobnicate". Run with --help');
  });

  it('rejects a stray argument, such as a glob expanded by the shell', async () => {
    const { status, stderr } = await runCli({}, ['--input', 'a.css', 'b.css', '--output', 'vars.ts']);
    expect(status).toBe(1);
    expect(stderr).toContain('unexpected argument "b.css"');
  });

  it('accepts flag values that start with --, and rejects a flag missing its value', async () => {
    const ok = await runCli({ 'x.css': ':root { color: var(--app-height); }' }, ['--input', 'x.css', '--lint-refs', '--refs-ignore', '--app-height']);
    expect(ok.status).toBe(0);
    const missing = await runCli({}, ['--input', 'x.css', '--output']);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('css-typed-vars: --output requires a value.');
  });

  it('reports an output that is already up to date', async () => {
    const { cwd } = await runCli({ 'x.css': ':root { --a: 1; }' }, ['--input', 'x.css', '--output', 'vars.ts']);
    const again = spawnSync(process.execPath, [cliPath, '--input', 'x.css', '--output', 'vars.ts'], { cwd, encoding: 'utf8' });
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('Up to date → vars.ts');
  });

  it('loads the config file given with --config, failing if it is missing', async () => {
    const { cwd, status } = await runCli({
      'configs/vars.config.json': JSON.stringify({ input: 'x.css', output: 'vars.ts', naming: 'snake' }),
      'x.css': ':root { --color-primary: red; }',
    }, ['--config', 'configs/vars.config.json']);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'vars.ts'), 'utf8')).toContain("color_primary: 'var(--color-primary)'");
    const missing = await runCli({}, ['--config', 'nope.config.js']);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('css-typed-vars: config file "nope.config.js" not found.');
  });

  it('finds a .cjs config file', async () => {
    const { cwd, status } = await runCli({
      'css-typed-vars.config.cjs': "module.exports = { input: 'x.css', output: 'vars.ts' };",
      'x.css': ':root { --a: 1; }',
    }, []);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'vars.ts'), 'utf8')).toContain("a: 'var(--a)'");
  });

  // Needs native type stripping (Node.js 22.18+ / 23.6+).
  it.skipIf(!process.features.typescript)('finds a .ts config file', async () => {
    const { cwd, status } = await runCli({
      'css-typed-vars.config.ts': "const config: { input: string; output: string } = { input: 'x.css', output: 'vars.ts' }; export default config;",
      'x.css': ':root { --a: 1; }',
    }, []);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'vars.ts'), 'utf8')).toContain("a: 'var(--a)'");
  });

  it('reports a config file that fails to load instead of skipping it silently', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.mjs': "import 'some-missing-package'; export default {};",
    }, []);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars: failed to load config "css-typed-vars.config.mjs"');
  });

  it('rejects a config that is not an object, or an option of the wrong type', async () => {
    const run = (config: unknown) => runCli({
      'css-typed-vars.config.json': JSON.stringify(config),
      'x.css': ':root { --a: 1; }',
    }, []);
    const cases: Array<[config: unknown, message: string]> = [
      ['x.css', 'css-typed-vars: the config file must export an object of options, or an array of them.'],
      [[null], 'css-typed-vars [target 1]: the config file must export an object of options, or an array of them.'],
      [{ input: 5, output: 'vars.ts' }, 'css-typed-vars: "input" in the config file must be a string or an array of strings.'],
      [{ input: 'x.css', output: 5 }, 'css-typed-vars: "output" in the config file must be a string.'],
      [{ input: 'x.css', output: 'vars.ts', prefix: 5 }, 'css-typed-vars: "prefix" in the config file must be a string.'],
      [{ input: 'x.css', output: 'vars.ts', selectors: '.dark' }, 'css-typed-vars: "selectors" in the config file must be an array of strings.'],
      [{ input: 'x.css', output: 'vars.ts', themes: 'dark' }, 'css-typed-vars: "themes" in the config file must be an object of theme name to selector.'],
      [{ input: 'x.css', output: 'vars.ts', group: 'yes' }, 'css-typed-vars: "group" in the config file must be true or false.'],
      [[{ input: 'x.css', output: 'a.ts' }, { input: ['x.css', 1], output: 'b.ts' }], 'css-typed-vars [target 2]: "input" in the config file must be a string or an array of strings.'],
    ];
    for (const [config, message] of cases) {
      const { status, stderr } = await run(config);
      expect(status).toBe(1);
      expect(stderr.trim()).toBe(message);
    }
  });

  it('rejects empty selectors and theme selectors in the config file', async () => {
    const run = (config: unknown) => runCli({
      'css-typed-vars.config.json': JSON.stringify(config),
      'x.css': ':root { --a: 1; }',
    }, []);
    const cases: Array<[config: unknown, message: string]> = [
      [{ input: 'x.css', output: 'vars.ts', selectors: [''] }, 'css-typed-vars: "selectors" must not contain an empty selector.'],
      [{ input: 'x.css', output: 'vars.ts', selectors: ['   '] }, 'css-typed-vars: "selectors" must not contain an empty selector.'],
      [{ input: 'x.css', output: 'vars.ts', themes: { dark: '' } }, 'css-typed-vars: "themes" must not contain an empty selector (theme "dark").'],
      [{ input: 'x.css', output: 'vars.ts', themes: { dark: '   ' } }, 'css-typed-vars: "themes" must not contain an empty selector (theme "dark").'],
      [{ input: 'x.css', output: 'vars.ts', themes: { '': '.dark' } }, 'css-typed-vars: "themes" must not contain an empty theme name.'],
    ];
    for (const [config, message] of cases) {
      const { status, stderr } = await run(config);
      expect(status).toBe(1);
      expect(stderr.trim()).toBe(message);
    }
  });

  it('rejects an empty selector or theme selector from a flag', async () => {
    const emptySelector = await runCli(
      { 'x.css': ':root { --a: 1; }' },
      ['--input', 'x.css', '--output', 'vars.ts', '--selector', ''],
    );
    expect(emptySelector.status).toBe(1);
    expect(emptySelector.stderr.trim()).toBe('css-typed-vars: "selectors" must not contain an empty selector.');

    const emptyTheme = await runCli(
      { 'x.css': ':root { --a: 1; }' },
      ['--input', 'x.css', '--output', 'vars.ts', '--theme', 'dark=   '],
    );
    expect(emptyTheme.status).toBe(1);
    expect(emptyTheme.stderr.trim()).toBe('css-typed-vars: "themes" must not contain an empty selector (theme "dark").');
  });

  it('accepts empty selectors and themes in the config file', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({ input: 'x.css', output: 'vars.ts', selectors: [], themes: {} }),
      'x.css': ':root { --a: 1; }',
    }, []);
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  it('accepts every option in its documented type', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({
        $schema: './node_modules/css-typed-vars/schema.json',
        input: ['x.css'], output: 'vars.ts', exclude: 'y.css', prefix: 'app', naming: 'snake', selectors: ['.dark'],
        themes: { dark: '.dark' }, group: false, prune: false, usage: ['src/**/*.ts'], usageExclude: 'src/vars.ts',
        helpers: true, refsIgnore: ['--tw-*'], refsSource: 'src/**/*.ts',
      }),
      'x.css': ':root { --a: 1; }',
    }, []);
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  it('runs --prune-check without --output', async () => {
    const { cwd, status, stderr } = await runCli({
      'x.css': ':root { --u: 1; --v: 2; }',
      'src/app.ts': 'cssVars.u;',
    }, ['--input', 'x.css', '--prune-check', '--usage', 'src/*.ts']);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars: 1 unused variable(s): --v');
    await expect(readFile(join(cwd, 'vars.ts'), 'utf8')).rejects.toThrow();
    const noInput = await runCli({}, ['--prune-check', '--usage', 'src/*.ts']);
    expect(noInput.status).toBe(1);
    expect(noInput.stderr).toContain('css-typed-vars: --prune-check requires --input <glob>');
  });

  it('lints references in --refs-source files, skipping its own output', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({ input: 'a/*.css', output: 'src/vars.ts' }),
      'a/x.css': ':root { --a: 1px; }',
      'src/App.tsx': "const s = { color: 'var(--a)', gap: 'var(--typo)' };",
      // A stale output referencing a variable that was since removed.
      'src/vars.ts': "export const cssVars = { gone: 'var(--gone)' } as const;",
    }, ['--lint-refs', '--refs-source', 'src/**/*.tsx', '--refs-source', 'src/**/*.ts']);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars: 1 reference(s) to undeclared variables:');
    expect(stderr).toMatch(/src\/App\.tsx:1:38 {2}var\(--typo\)/);
    expect(stderr).not.toContain('--gone');
  });

  it('passes --lint-refs on names built by interpolation', async () => {
    const { status, stdout, stderr } = await runCli({
      'a/x.scss': ':root { --color-red: red; } .a { color: var(--color-#{$name}); }',
      'src/App.tsx': 'const s = { color: `var(--color-${name})`, gap: \'var(--size-\' + n + \')\' };',
    }, ['--input', 'a/*.scss', '--lint-refs', '--refs-source', 'src/**/*.tsx']);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain('no references to undeclared variables');
  });

  it('rejects an invalid --naming value', async () => {
    const { status, stderr } = await runCli({}, ['--input', 'x.css', '--output', 'vars.ts', '--naming', 'shouty']);
    expect(status).toBe(1);
    expect(stderr).toContain('css-typed-vars: invalid --naming value "shouty".');
  });

  it('suggests the naming convention an invalid --naming value was meant to be', async () => {
    const cases = { camel: 'camelCase', camelcase: 'camelCase', snake_case: 'snake', 'kebab-case': 'kebab', PascalCase: 'pascal', CONSTANT_CASE: 'constant', pascl: 'pascal' };
    for (const [value, expected] of Object.entries(cases)) {
      const { status, stderr } = await runCli({}, ['--input', 'x.css', '--output', 'vars.ts', '--naming', value]);
      expect(status).toBe(1);
      expect(stderr).toContain(`css-typed-vars: invalid --naming value "${value}". Did you mean ${expected}? Valid values: camelCase, snake, kebab, constant, pascal`);
    }
  });

  it('suggests a naming convention for a value from the config file too', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({ input: 'x.css', output: 'vars.ts', naming: 'snake_case' }),
    }, []);
    expect(status).toBe(1);
    expect(stderr).toContain('invalid --naming value "snake_case". Did you mean snake?');
  });

  it('warns about unknown config keys, suggesting the closest option, and accepts $schema', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({
        $schema: './node_modules/css-typed-vars/schema.json',
        input: 'x.css',
        output: 'vars.ts',
        Naming: 'snake',
        colors: true,
      }),
      'x.css': ':root { --a: 1px; }',
    }, []);
    expect(status).toBe(0);
    expect(stderr).toContain('css-typed-vars: unknown option "Naming" in the config file. Did you mean naming?');
    expect(stderr).toContain('css-typed-vars: unknown option "colors" in the config file.\n');
    expect(stderr).not.toContain('$schema');
  });
});

describe('CLI with an array config and an unknown key', () => {
  it('warns per target', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify([
        { input: 'x.css', output: 'a.ts' },
        { input: 'x.css', output: 'b.ts', prunes: true },
      ]),
      'x.css': ':root { --a: 1px; }',
    }, []);
    expect(status).toBe(0);
    expect(stderr).toContain('css-typed-vars [b.ts]: unknown option "prunes" in the config file. Did you mean prune?');
    expect(stderr).not.toContain('[a.ts]');
  });
});

describe('CLI --init', () => {
  it('detects the styles and writes a config that generates', async () => {
    const { cwd, status, stdout } = await runCli({
      'src/styles/tokens.css': ':root { --color-primary: #0af; }',
    }, ['--init']);
    expect(status).toBe(0);
    expect(stdout).toContain('Created css-typed-vars.config.js');
    expect(stdout).toContain('input:  src/styles/**/*.{css,scss,less}');
    expect(stdout).toContain('output: src/cssVars.ts');
    const config = await readFile(join(cwd, 'css-typed-vars.config.js'), 'utf8');
    expect(config).toBe([
      "/** @type {import('css-typed-vars').Config} */",
      'export default {',
      "  input: 'src/styles/**/*.{css,scss,less}',",
      "  output: 'src/cssVars.ts',",
      '};',
      '',
    ].join('\n'));

    // The package isn't installed here, as when the CLI is run with a bare
    // `npx css-typed-vars`: the config must load without resolving it.
    const generated = spawnSync(process.execPath, [cliPath], { cwd, encoding: 'utf8' });
    expect(generated.stderr).toBe('');
    expect(generated.status).toBe(0);
    expect(await readFile(join(cwd, 'src/cssVars.ts'), 'utf8')).toContain("colorPrimary: 'var(--color-primary)'");
  });

  it.each([
    ['css-typed-vars.config.mjs', "/** @type {import('css-typed-vars').Config} */\nexport default {"],
    ['css-typed-vars.config.cjs', "/** @type {import('css-typed-vars').Config} */\nmodule.exports = {"],
    ['css-typed-vars.config.json', '"$schema"'],
  ])('writes a %s that loads without the package installed', async (file, opening) => {
    const { cwd, status } = await runCli({ 'styles/a.css': ':root { --a: 1; }' }, ['--init', '--config', file]);
    expect(status).toBe(0);
    const config = await readFile(join(cwd, file), 'utf8');
    expect(config).toContain(opening);
    expect(config).not.toMatch(/\b(?:import|require)\b[^\n]*['"]css-typed-vars['"]\s*\)?;/);

    const generated = spawnSync(process.execPath, [cliPath], { cwd, encoding: 'utf8' });
    expect(generated.stderr).toBe('');
    expect(generated.status).toBe(0);
    expect(await readFile(join(cwd, 'cssVars.ts'), 'utf8')).toContain("a: 'var(--a)'");
  });

  // A `.ts` config is loaded by Node itself, which strips types from 22.18 on.
  const stripsTypes = (([major, minor]) => major > 22 || (major === 22 && minor >= 18))(process.versions.node.split('.').map(Number));
  it.runIf(stripsTypes)('writes a typed .ts config that loads without the package installed', async () => {
    const { cwd, status } = await runCli({ 'styles/a.css': ':root { --a: 1; }' }, ['--init', '--config', 'css-typed-vars.config.ts']);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'css-typed-vars.config.ts'), 'utf8')).toBe([
      "import type { Config } from 'css-typed-vars';",
      '',
      'export default {',
      "  input: 'styles/**/*.{css,scss,less}',",
      "  output: 'cssVars.ts',",
      '} satisfies Config;',
      '',
    ].join('\n'));

    const generated = spawnSync(process.execPath, [cliPath], { cwd, encoding: 'utf8' });
    expect(generated.status).toBe(0);
    expect(await readFile(join(cwd, 'cssVars.ts'), 'utf8')).toContain("a: 'var(--a)'");
  });

  it.each([
    ['commonjs', 'module.exports = {'],
    [undefined, 'module.exports = {'],
    ['module', 'export default {'],
  ])('writes a .js config that loads in a package of type %s', async (type, opening) => {
    const { cwd, status } = await runCli({
      'package.json': JSON.stringify({ name: 'app', type }),
      'styles/a.css': ':root { --a: 1; }',
    }, ['--init']);
    expect(status).toBe(0);
    expect(await readFile(join(cwd, 'css-typed-vars.config.js'), 'utf8')).toContain(opening);

    const generated = spawnSync(process.execPath, [cliPath], { cwd, encoding: 'utf8' });
    expect(generated.stderr).toBe('');
    expect(generated.status).toBe(0);
  });

  it('goes by the package.json nearest to the config file', async () => {
    const { cwd, status } = await runCli({
      'package.json': JSON.stringify({ type: 'module' }),
      'tools/package.json': JSON.stringify({ type: 'commonjs' }),
      'styles/a.css': ':root { --a: 1; }',
    }, ['--init', '--config', 'tools/vars/tokens.config.js']);
    expect(status).toBe(0);
    const generated = spawnSync(process.execPath, [cliPath, '--config', 'tools/vars/tokens.config.js'], { cwd, encoding: 'utf8' });
    expect(generated.stderr).toBe('');
    expect(generated.status).toBe(0);
  });

  it.runIf(stripsTypes)('writes a .ts config that loads in a CommonJS package', async () => {
    const { cwd, status } = await runCli({
      'package.json': JSON.stringify({ type: 'commonjs' }),
      'styles/a.css': ':root { --a: 1; }',
    }, ['--init', '--config', 'css-typed-vars.config.ts']);
    expect(status).toBe(0);
    const generated = spawnSync(process.execPath, [cliPath], { cwd, encoding: 'utf8' });
    expect(generated.status).toBe(0);
    expect(await readFile(join(cwd, 'cssVars.ts'), 'utf8')).toContain("a: 'var(--a)'");
  });

  it.each(['css-typed-vars.config.mjs', 'css-typed-vars.config.json'])('leaves installed packages out of a project-wide glob in a %s', async (file) => {
    const { cwd, status, stdout } = await runCli({
      'assets/a.css': ':root { --own: 1; }',
      'node_modules/lib/dist/lib.css': ':root { --installed: 1; }',
      'dist/out.css': ':root { --built: 1; }',
    }, ['--init', '--config', file]);
    expect(status).toBe(0);
    expect(stdout).toContain('  input:  **/*.{css,scss,less}\n  exclude: **/node_modules/**, **/dist/**, **/build/**\n');
    const generated = spawnSync(process.execPath, [cliPath], { cwd, encoding: 'utf8' });
    expect(generated.stderr).toBe('');
    const vars = await readFile(join(cwd, 'cssVars.ts'), 'utf8');
    expect(vars.match(/var\(--\w+\)/g)).toEqual(['var(--own)']);
  });

  it('writes the file --config names, creating its directory', async () => {
    const { cwd, status } = await runCli({
      'assets/a.css': ':root { --a: 1; }',
    }, ['--init', '--config', 'tools/tokens.config.json', '--input', 'assets/*.css', '--output', 'src/tokens.ts']);
    expect(status).toBe(0);
    expect(JSON.parse(await readFile(join(cwd, 'tools/tokens.config.json'), 'utf8'))).toEqual({
      $schema: './node_modules/css-typed-vars/schema.json',
      input: 'assets/*.css',
      output: 'src/tokens.ts',
    });
  });

  it('refuses to replace a file --config names unless --force is given', async () => {
    const files = { 'tools/tokens.config.json': JSON.stringify({ input: 'x/*.css', output: 'x.ts' }) };
    const refused = await runCli(files, ['--init', '--config', 'tools/tokens.config.json']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('"tools/tokens.config.json" already exists.');

    const replaced = await runCli(files, ['--init', '--force', '--config', 'tools/tokens.config.json', '--input', 'styles/*.css']);
    expect(replaced.status).toBe(0);
    expect(JSON.parse(await readFile(join(replaced.cwd, 'tools/tokens.config.json'), 'utf8')))
      .toMatchObject({ input: 'styles/*.css' });
  });

  it('refuses to replace an existing config unless --force is given', async () => {
    const files = {
      'css-typed-vars.config.json': JSON.stringify({ input: 'x/*.css', output: 'x.ts' }),
      'src/styles/a.css': ':root { --a: 1; }',
    };
    const refused = await runCli(files, ['--init']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('css-typed-vars.config.json" already exists.');
    expect(JSON.parse(await readFile(join(refused.cwd, 'css-typed-vars.config.json'), 'utf8')))
      .toEqual({ input: 'x/*.css', output: 'x.ts' });

    const replaced = await runCli(files, ['--init', '--force']);
    expect(replaced.status).toBe(0);
    expect(JSON.parse(await readFile(join(replaced.cwd, 'css-typed-vars.config.json'), 'utf8'))).toMatchObject({
      input: 'src/styles/**/*.{css,scss,less}',
      output: 'src/cssVars.ts',
    });
  });

  it('refuses to write a second config next to an existing one', async () => {
    const { status, stderr } = await runCli({
      'css-typed-vars.config.json': JSON.stringify({ input: 'x/*.css', output: 'x.ts' }),
    }, ['--init', '--config', 'other.config.js']);
    expect(status).toBe(1);
    expect(stderr).toContain('would take precedence over "other.config.js"');
  });

  it('falls back to src/** when there are no styles, and says so', async () => {
    const { cwd, status, stderr } = await runCli({}, ['--init']);
    expect(status).toBe(0);
    expect(stderr).toContain('no CSS files found');
    const config = await readFile(join(cwd, 'css-typed-vars.config.js'), 'utf8');
    expect(config).toContain("input: 'src/**/*.{css,scss,less}'");
    expect(config).toContain("output: 'cssVars.ts'");
  });

  it('rejects a mode, an option it cannot write, or a stray --force', async () => {
    const watch = await runCli({}, ['--init', '--watch']);
    expect(watch.status).toBe(1);
    expect(watch.stderr).toContain('--init cannot be combined with --watch');

    const naming = await runCli({}, ['--init', '--naming', 'snake']);
    expect(naming.status).toBe(1);
    expect(naming.stderr).toContain('--init writes --input and --output only');

    const force = await runCli({}, ['--force']);
    expect(force.status).toBe(1);
    expect(force.stderr).toContain('--force only applies to --init');
  });
});

describe('CLI --format', () => {
  // Runs the CLI again in an existing project directory, to check what a
  // previous run generated.
  async function runIn(cwd: string, args: string[]) {
    const result = spawnSync(process.execPath, [cliPath, ...args], { cwd, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  const jsonArgs = (mode: string[], format = 'json') => [...mode, '--format', format];

  describe('json', () => {
    it('reports a missing, a stale and a current output', async () => {
      const files = { 'x.css': ':root { --a: 1px; }' };
      const mode = ['--input', 'x.css', '--output', 'vars.ts', '--check'];

      const missing = await runCli(files, jsonArgs(mode));
      expect(missing.status).toBe(1);
      expect(JSON.parse(missing.stdout)).toEqual({
        mode: 'check',
        ok: false,
        targets: [{ output: 'vars.ts', status: 'missing' }],
      });

      const stale = await runCli({ ...files, 'vars.ts': 'stale' }, jsonArgs(mode));
      expect(stale.status).toBe(1);
      expect(JSON.parse(stale.stdout)).toEqual({
        mode: 'check',
        ok: false,
        targets: [{ output: 'vars.ts', status: 'stale' }],
      });

      const generated = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts']);
      const current = await runIn(generated.cwd, jsonArgs(mode));
      expect(current.status).toBe(0);
      expect(JSON.parse(current.stdout)).toEqual({
        mode: 'check',
        ok: true,
        targets: [{ output: 'vars.ts', status: 'current' }],
      });
    });

    it('reports every target of an array config', async () => {
      const generated = await runCli({
        'css-typed-vars.config.json': twoTargets,
        'a/x.css': ':root { --color-primary: red; }',
        'b/x.css': ':root { --spacing-md: 8px; }',
      }, []);
      await rm(join(generated.cwd, 'b/vars.ts'));
      const { status, stdout } = await runIn(generated.cwd, jsonArgs(['--check']));
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toEqual({
        mode: 'check',
        ok: false,
        targets: [
          { output: 'a/vars.ts', status: 'current' },
          { output: 'b/vars.ts', status: 'missing' },
        ],
      });
    });

    it('reports lint issues with their position and severity', async () => {
      const { status, stdout } = await runCli({
        'a.css': ':root { --a: 1px; }\n.x { color: var(--missing); margin: var(--gap, 4px); }',
      }, jsonArgs(['--input', 'a.css', '--lint-refs']));
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toEqual({
        mode: 'lint-refs',
        ok: false,
        issues: [
          { file: 'a.css', line: 2, column: 13, severity: 'error', name: '--missing', message: 'var(--missing) is not declared.' },
          { file: 'a.css', line: 2, column: 37, severity: 'warning', name: '--gap', message: 'var(--gap) is not declared; the fallback value is used instead.' },
        ],
      });
    });

    it('passes --lint-refs with no issues, and with warnings only', async () => {
      const clean = await runCli({ 'a.css': ':root { --a: 1px; } .x { margin: var(--a); }' }, jsonArgs(['--input', 'a.css', '--lint-refs']));
      expect(clean.status).toBe(0);
      expect(JSON.parse(clean.stdout)).toEqual({ mode: 'lint-refs', ok: true, issues: [] });

      const warning = await runCli({ 'a.css': ':root { --a: 1px; } .x { margin: var(--gap, 4px); }' }, jsonArgs(['--input', 'a.css', '--lint-refs']));
      expect(warning.status).toBe(0);
      expect(JSON.parse(warning.stdout)).toMatchObject({
        mode: 'lint-refs',
        ok: true,
        issues: [{ severity: 'warning', name: '--gap' }],
      });
    });

    it('reports unused variables with their generated key', async () => {
      const { status, stdout } = await runCli({
        'x.css': ':root { --u: 1; --old-radius: 2px; }',
        'src/app.ts': 'cssVars.u;',
      }, jsonArgs(['--input', 'x.css', '--prune-check', '--usage', 'src/*.ts']));
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toEqual({
        mode: 'prune-check',
        ok: false,
        unused: [{ key: 'oldRadius', name: '--old-radius' }],
      });

      const clean = await runCli({
        'x.css': ':root { --u: 1; }',
        'src/app.ts': 'cssVars.u;',
      }, jsonArgs(['--input', 'x.css', '--prune-check', '--usage', 'src/*.ts']));
      expect(clean.status).toBe(0);
      expect(JSON.parse(clean.stdout)).toEqual({ mode: 'prune-check', ok: true, unused: [] });
    });

    it('prints nothing but the single object on stdout', async () => {
      const { stdout } = await runCli({
        'x.css': ':root { --a: 1px; } .x { color: var(--missing); }',
      }, jsonArgs(['--input', 'x.css', '--lint-refs']));
      expect(stdout.trim().split('\n')).toHaveLength(1);
      expect(() => JSON.parse(stdout)).not.toThrow();
    });
  });

  describe('github', () => {
    it('annotates a stale and a missing output, escaping % and line breaks', async () => {
      const files = { 'x.css': ':root { --a: 1px; }' };
      const missing = await runCli(files, jsonArgs(['--input', 'x.css', '--output', 'va%rs.ts', '--check'], 'github'));
      expect(missing.status).toBe(1);
      expect(missing.stdout).toBe('::error file=va%25rs.ts::"va%25rs.ts" is out of date. Run without --check to regenerate.\n');

      const newline = await runCli(files, jsonArgs(['--input', 'x.css', '--output', 'out\nname.ts', '--check'], 'github'));
      expect(newline.status).toBe(1);
      expect(newline.stdout).toBe('::error file=out%0Aname.ts::"out%0Aname.ts" is out of date. Run without --check to regenerate.\n');

      const generated = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts']);
      const current = await runIn(generated.cwd, jsonArgs(['--input', 'x.css', '--output', 'vars.ts', '--check'], 'github'));
      expect(current.status).toBe(0);
      expect(current.stdout).toBe('');
    });

    it('annotates lint issues with their file, line and column', async () => {
      const { status, stdout } = await runCli({
        'a.css': ':root { --a: 1px; }\n.x { color: var(--missing); margin: var(--gap, 4px); }',
      }, jsonArgs(['--input', 'a.css', '--lint-refs'], 'github'));
      expect(status).toBe(1);
      expect(stdout).toBe([
        '::error file=a.css,line=2,col=13::var(--missing) is not declared.',
        '::warning file=a.css,line=2,col=37::var(--gap) is not declared; the fallback value is used instead.',
        '',
      ].join('\n'));

      const clean = await runCli({ 'a.css': ':root { --a: 1px; } .x { margin: var(--a); }' }, jsonArgs(['--input', 'a.css', '--lint-refs'], 'github'));
      expect(clean.status).toBe(0);
      expect(clean.stdout).toBe('');

      const escaped = await runCli({ 'a%1.css': '.x { color: var(--missing); }' }, jsonArgs(['--input', 'a%1.css', '--lint-refs'], 'github'));
      expect(escaped.status).toBe(1);
      expect(escaped.stdout).toBe('::error file=a%251.css,line=1,col=13::var(--missing) is not declared.\n');

      // `,` and `:` end a property value, so a path holding one is escaped there only.
      const comma = await runCli({ 'a,b.css': '.x { color: var(--missing); }' }, jsonArgs(['--input', 'a,b.css', '--lint-refs'], 'github'));
      expect(comma.status).toBe(1);
      expect(comma.stdout).toBe('::error file=a%2Cb.css,line=1,col=13::var(--missing) is not declared.\n');
    });

    it('annotates unused variables on the output, or without a file', async () => {
      const files = {
        'x.css': ':root { --u: 1; --v: 2; }',
        'src/app.ts': 'cssVars.u;',
      };
      const withOutput = await runCli(files, jsonArgs(['--input', 'x.css', '--output', 'vars.ts', '--prune-check', '--usage', 'src/*.ts'], 'github'));
      expect(withOutput.status).toBe(1);
      expect(withOutput.stdout).toBe('::error file=vars.ts::1 unused variable(s): --v\n');

      const noOutput = await runCli(files, jsonArgs(['--input', 'x.css', '--prune-check', '--usage', 'src/*.ts'], 'github'));
      expect(noOutput.status).toBe(1);
      expect(noOutput.stdout).toBe('::error::1 unused variable(s): --v\n');
    });
  });

  it('keeps the text output as the default', async () => {
    const files = {
      'x.css': ':root { --a: 1px; --old: 2px; } .x { color: var(--missing); }',
      'src/app.ts': 'cssVars.a; cssVars.missing;',
    };
    const cases = [
      ['--input', 'x.css', '--output', 'vars.ts', '--check'],
      ['--input', 'x.css', '--lint-refs'],
      ['--input', 'x.css', '--output', 'vars.ts', '--prune-check', '--usage', 'src/*.ts'],
    ];
    for (const args of cases) {
      const bare = await runCli(files, args);
      const text = await runCli(files, [...args, '--format', 'text']);
      expect(text.status).toBe(bare.status);
      expect(text.stdout).toBe(bare.stdout);
      expect(text.stderr).toBe(bare.stderr);
    }
  });

  it('writes a long report in full to a pipe before it exits', async () => {
    const count = 5000;
    const css = `.a{${Array.from({ length: count }, (_, i) => `top:var(--v${i});`).join('')}}`;
    const { status, stdout } = await runCli({ 'x.css': css }, ['--input', 'x.css', ...jsonArgs(['--lint-refs'])]);
    expect(status).toBe(1);
    expect(JSON.parse(stdout).issues).toHaveLength(count);
  });

  it('reports 200,000 results without overflowing the stack', async () => {
    const count = 200_000;
    const repeat = (text: (i: number) => string) => Array.from({ length: count }, (_, i) => text(i)).join('');
    const refs = await runCli({ 'x.css': `.a{${repeat((i) => `top:var(--v${i});`)}}` }, ['--input', 'x.css', ...jsonArgs(['--lint-refs'])]);
    expect(refs.stderr).toBe('');
    expect(JSON.parse(refs.stdout).issues).toHaveLength(count);

    const unused = await runCli(
      { 'x.css': `:root{${repeat((i) => `--v${i}:0;`)}}`, 'x.ts': '' },
      ['--input', 'x.css', '--usage', 'x.ts', ...jsonArgs(['--prune-check'])],
    );
    expect(unused.stderr).toBe('');
    expect(JSON.parse(unused.stdout).unused).toHaveLength(count);
  }, 30_000);

  it('rejects --format without a reporting mode, with --watch, or with --init', async () => {
    const files = { 'x.css': ':root { --a: 1px; }' };
    const noMode = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--format', 'json']);
    expect(noMode.status).toBe(1);
    expect(noMode.stderr.trim()).toBe('css-typed-vars: --format only applies to --check, --lint-refs or --prune-check.');

    const watch = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--check', '--watch', '--format', 'json']);
    expect(watch.status).toBe(1);
    expect(watch.stderr.trim()).toBe('css-typed-vars: --format cannot be combined with --watch.');

    const init = await runCli({ 'styles/a.css': ':root { --a: 1px; }' }, ['--init', '--format', 'json']);
    expect(init.status).toBe(1);
    expect(init.stderr.trim()).toBe('css-typed-vars: --init cannot be combined with --format.');
  });

  it('rejects an invalid --format value, suggesting a close one', async () => {
    const files = { 'x.css': ':root { --a: 1px; }' };
    const invalid = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--check', '--format', 'yaml']);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr.trim()).toBe('css-typed-vars: invalid --format value "yaml". Valid values: text, github, json');

    const typo = await runCli(files, ['--input', 'x.css', '--output', 'vars.ts', '--check', '--format', 'jsn']);
    expect(typo.status).toBe(1);
    expect(typo.stderr.trim()).toBe('css-typed-vars: invalid --format value "jsn". Did you mean json? Valid values: text, github, json');
  });
});

describe('CLI --watch', () => {
  // Starts the CLI in watch mode, resolving once it's watching; the returned
  // `stdout` accumulates everything printed so far.
  async function startWatch(files: Record<string, string>, args: string[], settle = 300) {
    const cwd = await mkdtemp(join(dir, 'watch-'));
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(cwd, path, '..'), { recursive: true });
      await writeFile(join(cwd, path), content);
    }
    const child = spawn(process.execPath, [cliPath, ...args, '--watch'], { cwd });
    const output = { stdout: '' };
    child.stdout.on('data', (chunk) => { output.stdout += chunk; });
    child.stderr.on('data', (chunk) => { output.stdout += chunk; });
    await waitFor(() => output.stdout.includes('Watching for changes...'));
    // Give the watchers a moment to finish their initial scan.
    await new Promise((r) => setTimeout(r, settle));
    return { cwd, child, output };
  }

  async function waitFor(condition: () => boolean | Promise<boolean>, timeout = 5000) {
    const start = Date.now();
    while (!(await condition())) {
      if (Date.now() - start > timeout) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  it("doesn't regenerate once per existing file on startup", async () => {
    const { child, output } = await startWatch({
      'a.css': ':root { --a: 1; }',
      'b.css': ':root { --b: 1; }',
    }, ['--input', '*.css', '--output', 'vars.ts']);
    await new Promise((r) => setTimeout(r, 500));
    child.kill();
    expect(output.stdout.match(/Generated/g)).toHaveLength(1);
  });

  it('regenerates when an input file is edited, added or removed, and only then', async () => {
    const { cwd, child, output } = await startWatch({
      'styles/a.css': ':root { --a: 1; }',
      'styles/vendor.css': ':root { --vendor: 1; }',
      'styles/nested/deep.css': ':root { --deep: 1; }',
    }, ['--input', 'styles/*.css', '--exclude', 'styles/vendor.css', '--output', 'vars.ts']);
    const vars = () => readFile(join(cwd, 'vars.ts'), 'utf8');
    try {
      await writeFile(join(cwd, 'styles/a.css'), ':root { --a: 1; --a2: 1; }');
      await waitFor(async () => (await vars()).includes('a2'));
      expect(output.stdout).toContain('Changed: styles/a.css');
      await writeFile(join(cwd, 'styles/b.css'), ':root { --b: 1; }');
      await waitFor(async () => (await vars()).includes("b: 'var(--b)'"));
      expect(output.stdout).toContain('Added: styles/b.css');
      await rm(join(cwd, 'styles/b.css'));
      await waitFor(async () => !(await vars()).includes("b: 'var(--b)'"));
      expect(output.stdout).toContain('Removed: styles/b.css');
      // vars.ts is written before its run's "Generated" line is printed and read
      // here: wait for all four (startup, edit, add, remove) before counting on.
      const runs = 4;
      await waitFor(() => output.stdout.match(/Generated/g)!.length >= runs);
      // Neither an excluded file nor one deeper than `styles/*.css` reaches triggers a run.
      await writeFile(join(cwd, 'styles/vendor.css'), ':root { --vendor: 2; }');
      await writeFile(join(cwd, 'styles/nested/deep.css'), ':root { --deep: 2; }');
      await new Promise((r) => setTimeout(r, 500));
      expect(output.stdout.match(/Generated/g)).toHaveLength(runs);
      expect(output.stdout).not.toContain('vendor.css');
      expect(output.stdout).not.toContain('deep.css');
    } finally {
      child.kill();
    }
  });

  it('picks up what changes before every directory is watched', async () => {
    const files: Record<string, string> = { 'src/z/removed.css': ':root { --removed: 1; }', 'src/z/edited.css': ':root { --before: 1; }' };
    for (let i = 0; i < 1500; i++) files[`src/m${i % 40}/c${i}/x.css`] = '';
    const { cwd, child, output } = await startWatch(files, ['--input', 'src/**/*.css', '--output', 'vars.ts'], 0);
    try {
      writeFileSync(join(cwd, 'src/z/edited.css'), ':root { --edited: 1; }');
      writeFileSync(join(cwd, 'src/z/added.css'), ':root { --added: 1; }');
      rmSync(join(cwd, 'src/z/removed.css'));
      await waitFor(async () => {
        const vars = await readFile(join(cwd, 'vars.ts'), 'utf8');
        return vars.includes('edited:') && vars.includes('added:') && !vars.includes('removed:');
      }, 15_000);
      expect(output.stdout.match(/Watching/g)).toHaveLength(1);
    } finally {
      child.kill();
    }
  }, 30_000);

  // Windows doesn't let go of a watched directory fast enough to replace it at once.
  it.skipIf(process.platform === 'win32')('keeps watching a directory that is replaced at once', async () => {
    const { cwd, child } = await startWatch({
      'styles/tokens/a.css': ':root { --a: 1; }',
    }, ['--input', 'styles/**/*.css', '--output', 'vars.ts']);
    const tokens = join(cwd, 'styles', 'tokens');
    const waitForVar = (name: string) => waitFor(async () => (await readFile(join(cwd, 'vars.ts'), 'utf8')).includes(`${name}:`));
    try {
      // More than once: whether the watcher sees the directory going is a race.
      for (let i = 0; i < 6; i++) {
        rmSync(tokens, { recursive: true });
        mkdirSync(tokens);
        writeFileSync(join(tokens, 'a.css'), `:root { --replaced${i}: 1; }`);
        await waitForVar(`replaced${i}`);
        await writeFile(join(tokens, 'a.css'), `:root { --edited${i}: 1; }`);
        await waitForVar(`edited${i}`);
      }
    } finally {
      child.kill();
    }
  }, 30_000);

  it('keeps watching a directory that is removed and created again', async () => {
    const { cwd, child, output } = await startWatch({
      'styles/tokens/a.css': ':root { --a: 1; }',
    }, ['--input', 'styles/**/*.css', '--output', 'vars.ts']);
    const vars = () => readFile(join(cwd, 'vars.ts'), 'utf8');
    try {
      await rm(join(cwd, 'styles'), { recursive: true, maxRetries: 10, retryDelay: 100 });
      // With no input file left the run fails instead of writing an empty output,
      // and the watcher keeps running.
      await waitFor(() => output.stdout.includes('no files matched input'));
      expect(child.exitCode).toBeNull();
      await mkdir(join(cwd, 'styles/tokens'), { recursive: true });
      await writeFile(join(cwd, 'styles/tokens/b.css'), ':root { --b: 1; }');
      await waitFor(async () => (await vars()).includes("b: 'var(--b)'"));
      await writeFile(join(cwd, 'styles/tokens/b.css'), ':root { --b: 1; --c: 2; }');
      await waitFor(async () => (await vars()).includes("c: 'var(--c)'"));
      expect(child.exitCode).toBeNull();
    } finally {
      child.kill();
    }
    expect(output.stdout).toContain('Added: styles/tokens/b.css');
  });

  it.each(['styles/*.css', 'styles/tokens/**/*.css'])('sees the directory of %s come back a while after it was removed', async (input) => {
    const { cwd, child, output } = await startWatch({ 'styles/tokens/a.css': ':root { --a: 1; }', 'styles/a.css': ':root { --a: 1; }' }, ['--input', input, '--output', 'vars.ts']);
    const file = join(cwd, input.slice(0, input.indexOf('/*')), 'a.css');
    const vars = () => readFile(join(cwd, 'vars.ts'), 'utf8');
    try {
      await rm(join(cwd, 'styles'), { recursive: true, maxRetries: 10, retryDelay: 100 });
      await waitFor(() => output.stdout.includes('no files matched input'));
      await new Promise((r) => setTimeout(r, 500));
      await mkdir(join(file, '..'), { recursive: true });
      await writeFile(file, ':root { --b: 1; }');
      await waitFor(async () => (await vars()).includes("b: 'var(--b)'"));
      await writeFile(file, ':root { --b: 1; --c: 2; }');
      await waitFor(async () => (await vars()).includes("c: 'var(--c)'"));
    } finally {
      child.kill();
    }
  });

  it('sees a directory that is created after the start', async () => {
    const { cwd, child, output } = await startWatch({
      'src/a.css': ':root { --a: 1; }',
      'src/other/x.css': ':root { --x: 1; }',
    }, ['--input', 'src/*.css', '--input', 'src/themes/dark/*.css', '--output', 'vars.ts']);
    try {
      await mkdir(join(cwd, 'src/themes/dark'), { recursive: true });
      await writeFile(join(cwd, 'src/themes/dark/b.css'), ':root { --b: 1; }');
      await waitFor(async () => (await readFile(join(cwd, 'vars.ts'), 'utf8')).includes("b: 'var(--b)'"));
    } finally {
      child.kill();
    }
    expect(output.stdout.match(/Added/g)).toHaveLength(1);
  });

  it('regenerates with --prune when a usage file changes, ignoring its own output', async () => {
    const { cwd, child, output } = await startWatch({
      'styles/x.css': ':root { --u: 1; --v: 2; }',
      'src/app.ts': 'cssVars.u;',
    }, ['--input', 'styles/*.css', '--output', 'src/vars.ts', '--prune', '--usage', 'src/**/*.ts']);
    try {
      expect(await readFile(join(cwd, 'src/vars.ts'), 'utf8')).not.toContain('--v');
      await writeFile(join(cwd, 'src/app.ts'), 'cssVars.u; cssVars.v;');
      await waitFor(async () => (await readFile(join(cwd, 'src/vars.ts'), 'utf8')).includes("v: 'var(--v)'"));
      await new Promise((r) => setTimeout(r, 500));
      // One run at startup, one for the edit — writing src/vars.ts didn't trigger another.
      expect(output.stdout.match(/Generated/g)).toHaveLength(2);
    } finally {
      child.kill();
    }
  });
});
