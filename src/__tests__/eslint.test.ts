import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Linter } from 'eslint';
import { globSync } from 'tinyglobby';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import plugin from '../eslint.js';

vi.mock('tinyglobby', async (importOriginal) => {
  const actual = await importOriginal<typeof import('tinyglobby')>();
  return { ...actual, globSync: vi.fn(actual.globSync) };
});

let dir: string;
let css: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-eslint-'));
  css = join(dir, 'tokens.css');
  await writeFile(
    css,
    `:root { --color-primary: red; --gap-md: 8px; }
.dark { --surface-bg: #000; }
@property --radius-sm { syntax: '<length>'; inherits: false; initial-value: 2px; }`,
  );
});

afterAll(async () => {
  await rm(dir, { recursive: true });
});

function lint(code: string, options: Record<string, unknown> = {}, filename = 'app.jsx') {
  const linter = new Linter();
  return linter.verify(
    code,
    [
      {
        files: ['**/*.{js,jsx,ts,tsx}'],
        languageOptions: { ecmaVersion: 2022, sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { 'css-typed-vars': plugin },
        rules: { 'css-typed-vars/no-undefined-var': ['error', { input: css, ...options }] },
      },
    ],
    filename,
  );
}

describe('eslint no-undefined-var', () => {
  it('accepts declared variables, theme blocks, @property and Tailwind shorthand', () => {
    const messages = lint(`
      const a = 'var(--color-primary)';
      const b = 'color: var(--gap-md, 4px)';
      const c = 'bg-(--surface-bg)';
      const d = 'rounded-(--radius-sm)';
      const e = <div className="text-(--color-primary)" />;
    `);
    expect(messages).toEqual([]);
  });

  it('reports undeclared var() and Tailwind shorthand references', () => {
    const messages = lint(`
      const a = 'var(--missing)';
      const b = <div className="bg-(--missing-bg)" />;
    `);
    expect(messages.map((m) => m.messageId)).toEqual(['undefinedVar', 'undefinedVar']);
    expect(messages.map((m) => m.message)).toEqual([
      "CSS variable '--missing' is not declared in the configured CSS files.",
      "CSS variable '--missing-bg' is not declared in the configured CSS files.",
    ]);
    expect(messages[0]).toMatchObject({ line: 2, column: 18 });
  });

  it('ignores references in comments', () => {
    const messages = lint(`
      // var(--commented-out)
      /* bg-(--also-commented) */
      const a = 'var(--color-primary)';
    `);
    expect(messages).toEqual([]);
  });

  it.each([
    ['U+2028', '\u2028'],
    ['U+2029', '\u2029'],
    ['a lone CR', '\r'],
    ['CRLF', '\r\n'],
  ])('reports the right place after %s', (_, terminator) => {
    const messages = lint(`const a = \`${terminator}\`; // var(--commented-out)\nconst b = 'var(--missing)';`);
    expect(messages).toMatchObject([{ messageId: 'undefinedVar', line: 3, column: 12 }]);
  });

  it("doesn't take a decrement in code for a Tailwind shorthand", () => {
    const messages = lint(`
      let i = 9, y = 1;
      const a = y-(--i);
      const b = \`\${y-(--i)}\`;
      const c = <p style={{ top: y-(--i) }}>bg-(--in-text)</p>;
      const d = \`bg-(--in-template) \${y}\`;
      const e = 'bg-(--in-string)';
    `);
    expect(messages.map((m) => m.message.match(/--[\w-]+/)?.[0])).toEqual(['--in-text', '--in-template', '--in-string']);
  });

  it('supports exact ignores and prefix patterns', () => {
    const messages = lint(
      `const a = 'var(--tw-ring)'; const b = 'var(--vendor-x)'; const c = 'var(--real-missing)';`,
      { ignore: ['--tw-*', '--vendor-x'] },
    );
    expect(messages).toHaveLength(1);
    expect(messages[0].message).toContain('--real-missing');
  });

  it('picks up a newly declared variable after the CSS changes', async () => {
    const dynamicCss = join(dir, 'dynamic.css');
    await writeFile(dynamicCss, ':root { --first: 1px; }');
    const linter = new Linter();
    const verify = () =>
      linter.verify(
        `const x = 'var(--second)';`,
        [
          {
            languageOptions: { ecmaVersion: 2022 },
            plugins: { 'css-typed-vars': plugin },
            rules: { 'css-typed-vars/no-undefined-var': ['error', { input: dynamicCss }] },
          },
        ],
        'app.js',
      );

    expect(verify()).toHaveLength(1);
    await writeFile(dynamicCss, ':root { --first: 1px; --second: 2px; }');
    expect(verify()).toEqual([]);
  });

  it('accepts a variable the file sets itself', () => {
    const messages = lint(`
      const a = <div style={{ '--gap': '4px' }} className="gap-(--gap)" />;
      const b = { "--inset": 0, padding: 'var(--inset)' };
      el.style.setProperty('--offset', '1px');
      const c = 'translate(var(--offset))';
      const d = \`<p style="--tone: red; color: var(--tone)">\`;
      const e = 'var(--set-elsewhere)';
    `);
    expect(messages.map((m) => m.message)).toEqual(["CSS variable '--set-elsewhere' is not declared in the configured CSS files."]);
  });

  it('reads an absolute glob, wherever ESLint runs from', async () => {
    const styles = join(dir, 'absolute', 'styles', 'nested');
    await mkdir(styles, { recursive: true });
    await writeFile(join(styles, 'tokens.css'), ':root { --from-absolute-glob: 1px; }');
    const messages = lint(
      `const a = 'var(--from-absolute-glob)'; const b = 'var(--missing)';`,
      { input: join(dir, 'absolute', '**', '*.css') },
    );
    expect(messages.map((m) => m.message)).toEqual(["CSS variable '--missing' is not declared in the configured CSS files."]);
  });

  it('reads an absolute glob below a directory with brackets in its name', async () => {
    const project = join(dir, 'my (app) [x]');
    await mkdir(join(project, 'styles', 'vendor'), { recursive: true });
    await writeFile(join(project, 'styles', 'tokens.css'), ':root { --bracketed: 1px; }');
    await writeFile(join(project, 'styles', 'vendor', 'lib.css'), ':root { --excluded: 1px; }');
    const messages = lint(
      `const a = 'var(--bracketed)'; const b = 'var(--excluded)';`,
      { input: [join(project, '**', '*.css'), `!${join(project, 'styles', 'vendor', '**')}`] },
    );
    expect(messages.map((m) => m.message)).toEqual(["CSS variable '--excluded' is not declared in the configured CSS files."]);
  });

  it('reads a glob with backslashes, as path.join writes it on Windows', async () => {
    const cwd = join(dir, 'backslashes');
    await mkdir(join(cwd, 'styles', '(group)'), { recursive: true });
    await writeFile(join(cwd, 'styles', 'tokens.css'), ':root { --own: 1px; }');
    await writeFile(join(cwd, 'styles', '(group)', 'group.css'), ':root { --grouped: 1px; }');
    const undeclared = (input: string | string[]) =>
      new Linter({ cwd })
        .verify(
          `const a = 'var(--own)'; const b = 'var(--grouped)';`,
          [{ plugins: { 'css-typed-vars': plugin }, rules: { 'css-typed-vars/no-undefined-var': ['error', { input }] } }],
          'app.js',
        )
        .map((m) => m.message.match(/--\w+/)?.[0]);

    expect(undeclared('styles\\**\\*.css')).toEqual([]);
    expect(undeclared('styles\\*.css')).toEqual(['--grouped']);
    // Before a bracket, a backslash is an escape.
    expect(undeclared('styles/\\(group\\)/*.css')).toEqual(['--own']);
    // A plain path isn't a glob, whatever it contains.
    expect(undeclared('styles/(group)/group.css')).toEqual(['--own']);
    expect(() => undeclared(['styles/tokens.css', '!styles/tokens.css'])).toThrow('no files matched input');
  });

  it('excludes the files of a negated glob, as the CLI does', async () => {
    const cwd = join(dir, 'negated');
    await mkdir(join(cwd, 'styles', 'vendor'), { recursive: true });
    await writeFile(join(cwd, 'styles', 'tokens.css'), ':root { --own: 1px; }');
    await writeFile(join(cwd, 'styles', 'vendor', 'lib.css'), ':root { --vendored: 1px; }');
    const undeclared = (input: string[]) =>
      new Linter({ cwd })
        .verify(
          `const a = 'var(--own)'; const b = 'var(--vendored)';`,
          [{ plugins: { 'css-typed-vars': plugin }, rules: { 'css-typed-vars/no-undefined-var': ['error', { input }] } }],
          'app.js',
        )
        .map((m) => m.message.match(/--\w+/)?.[0]);

    expect(undeclared(['styles/**/*.css'])).toEqual([]);
    expect(undeclared(['styles/**/*.css', '!styles/vendor/**'])).toEqual(['--vendored']);
    expect(undeclared(['!**/vendor/**', 'styles/**/*.css'])).toEqual(['--vendored']);
    expect(undeclared([join(cwd, '**', '*.css'), '!**/vendor/**'])).toEqual(['--vendored']);
    expect(undeclared([join(cwd, '**', '*.css'), `!${join(cwd, 'styles', 'vendor', '**')}`])).toEqual(['--vendored']);
    // Also for files outside the working directory.
    const sibling = join(cwd, '..', 'negated-sibling');
    await mkdir(join(sibling, 'vendor'), { recursive: true });
    await writeFile(join(sibling, 'own.css'), ':root { --own: 1px; }');
    await writeFile(join(sibling, 'vendor', 'lib.css'), ':root { --vendored: 1px; }');
    expect(undeclared(['../negated-sibling/**/*.css', '!**/vendor/**'])).toEqual(['--vendored']);
    expect(() => undeclared(['../negated-sibling/vendor/lib.css', '!**/vendor/**'])).toThrow('no files matched input');
    // An extglob, not a negation.
    expect(undeclared(['styles/!(vendor)/*.css', 'styles/*.css'])).toEqual(['--vendored']);
    expect(() => undeclared(['styles/vendor/*.css', '!**/vendor/**'])).toThrow('no files matched input');
  });

  it('reads // as a comment in a file that is neither .css, .scss nor .less, as the CLI does', async () => {
    const input = join(dir, 'tokens.pcss');
    await writeFile(input, "// The brand's color\n:root { --brand: red; }\n// --old: blue;");
    const messages = lint(`const a = 'var(--brand)'; const b = 'var(--old)';`, { input });
    expect(messages.map((m) => m.message)).toEqual(["CSS variable '--old' is not declared in the configured CSS files."]);
  });

  it('fails when input matches no files', () => {
    const cwd = join(dir, 'empty');
    const verify = (input: string | string[], code = `const a = 'var(--color-primary)';`) =>
      new Linter({ cwd }).verify(
        code,
        [{ plugins: { 'css-typed-vars': plugin }, rules: { 'css-typed-vars/no-undefined-var': ['error', { input }] } }],
        'app.js',
      );
    const relativeTo = `(relative to ${cwd.replace(/\\/g, '/')})`;

    expect(() => verify('scr/*.css')).toThrow(`css-typed-vars: no files matched input "scr/*.css" ${relativeTo}`);
    expect(() => verify(['a/*.css', 'b/*.scss'])).toThrow(`no files matched input "a/*.css", "b/*.scss" ${relativeTo}`);
    expect(() => verify(join(dir, 'missing.css'))).toThrow('no files matched input');
    expect(() => verify(join(dir, 'missing', '*.css'))).toThrow('no files matched input');
    // A mistake in the config, whether or not the linted file has a reference.
    expect(() => verify('scr/*.css', 'const a = 1;')).toThrow('no files matched input');
    // One glob that matches is enough, as for the CLI.
    expect(verify(['scr/*.css', css])).toEqual([]);
  });

  describe('with a glob', () => {
    let project: string;
    let count = 0;

    // A project of its own per test: the declarations are cached per working
    // directory and glob.
    const setup = async (): Promise<(code: string) => Linter.LintMessage[]> => {
      project = join(dir, `project-${++count}`);
      await mkdir(join(project, 'styles'), { recursive: true });
      await writeFile(join(project, 'styles', 'tokens.css'), ':root { --first: 1px; }');
      const linter = new Linter({ cwd: project });
      return (code) =>
        linter.verify(
          code,
          [
            {
              languageOptions: { ecmaVersion: 2022 },
              plugins: { 'css-typed-vars': plugin },
              rules: { 'css-typed-vars/no-undefined-var': ['error', { input: 'styles/**/*.css' }] },
            },
          ],
          'app.js',
        );
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('walks the glob once for the files of a run, not once per file', async () => {
      const verify = await setup();
      vi.mocked(globSync).mockClear();
      for (let i = 0; i < 50; i++) expect(verify(`const x = 'var(--first)';`)).toEqual([]);
      expect(verify(`const x = 'var(--second)';`)).toHaveLength(1);
      expect(globSync).toHaveBeenCalledOnce();
    });

    it('sees a change to a matched stylesheet right away', async () => {
      const verify = await setup();
      expect(verify(`const x = 'var(--second)';`)).toHaveLength(1);
      await writeFile(join(project, 'styles', 'tokens.css'), ':root { --first: 1px; --second: 2px; }');
      expect(verify(`const x = 'var(--second)';`)).toEqual([]);
    });

    it('stops counting the variables of a stylesheet that is removed', async () => {
      const verify = await setup();
      expect(verify(`const x = 'var(--first)';`)).toEqual([]);
      await rm(join(project, 'styles', 'tokens.css'));
      expect(verify(`const x = 'var(--first)';`)).toHaveLength(1);
    });

    it('fails while no stylesheet is left, and goes on once there is one', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const verify = await setup();
      const tokens = join(project, 'styles', 'tokens.css');
      expect(verify(`const x = 'var(--first)';`)).toEqual([]);
      await rm(tokens);
      vi.setSystemTime(Date.now() + 1500);
      expect(() => verify(`const x = 'var(--first)';`)).toThrow('no files matched input "styles/**/*.css"');
      await writeFile(tokens, ':root { --second: 1px; }');
      expect(verify(`const x = 'var(--second)';`)).toEqual([]);
    });

    it('picks up a new stylesheet a moment later', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const verify = await setup();
      expect(verify(`const x = 'var(--added)';`)).toHaveLength(1);
      await writeFile(join(project, 'styles', 'added.css'), ':root { --added: 1px; }');
      vi.setSystemTime(Date.now() + 1500);
      expect(verify(`const x = 'var(--added)';`)).toEqual([]);
    });
  });
});
