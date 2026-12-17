import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Linter } from 'eslint';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import plugin from '../eslint.js';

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
});
