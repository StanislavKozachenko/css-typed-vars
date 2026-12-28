import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scanVarNames, scanVarDeclarations, scanUsedKeys, scanUsage, scanCss, createExcludedDirMatcher, createFileMatcher, globBaseDirs, globWatchRoots, noFilesMatchedMessage, findFiles } from '../scanner.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: vi.fn(async (path: string, encoding: BufferEncoding) => {
      if (path.toString().includes('vanished')) {
        throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
      }
      return actual.readFile(path, encoding);
    }),
  };
});

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-'));
  await writeFile(join(dir, 'a.css'), ':root { --color-primary: red; --spacing-md: 8px; }');
  await writeFile(join(dir, 'b.css'), ':root { --color-secondary: blue; --spacing-md: 8px; }');
  await writeFile(join(dir, 'other.txt'), ':root { --ignored: 1px; }');
  await writeFile(join(dir, 'theme.css'), ':root { --color-primary: red; } .dark { --color-primary: #000; --dark-bg: #111; }');
  await mkdir(join(dir, 'syntax'));
  await writeFile(join(dir, 'syntax', 'cdn.css'), ':root { --cdn: //cdn.example.com; --after: 1px; }');
  await writeFile(join(dir, 'syntax', 'cdn.scss'), ':root { --cdn: //cdn.example.com; --after: 1px; }');
  await writeFile(join(dir, 'syntax', 'property-only.css'), '@property --only { syntax: "<color>"; inherits: false; initial-value: red; }');
  await mkdir(join(dir, 'vendor'));
  await writeFile(join(dir, 'vendor', 'lib.css'), ':root { --vendor-color: #fff; }');
  await writeFile(join(dir, 'override-a.css'), ':root { --shared-value: fromA; }');
  await writeFile(join(dir, 'override-b.css'), ':root { --shared-value: fromB; }');
});

afterAll(async () => {
  await rm(dir, { recursive: true });
});

describe('scanVarNames', () => {
  it('finds all custom properties across multiple CSS files', async () => {
    const result = await scanVarNames(`${dir}/*.css`);
    expect(result).toContain('--color-primary');
    expect(result).toContain('--color-secondary');
    expect(result).toContain('--spacing-md');
  });

  it('deduplicates variables found in multiple files', async () => {
    const result = await scanVarNames(`${dir}/*.css`);
    expect(result.filter(n => n === '--spacing-md')).toHaveLength(1);
  });

  it('ignores non-CSS files', async () => {
    const result = await scanVarNames(`${dir}/*.css`);
    expect(result).not.toContain('--ignored');
  });

  it('returns empty array when no files match', async () => {
    const result = await scanVarNames(`${dir}/*.scss`);
    expect(result).toEqual([]);
  });

  it('accepts array of patterns', async () => {
    const result = await scanVarNames([`${dir}/a.css`, `${dir}/b.css`]);
    expect(result).toContain('--color-primary');
    expect(result).toContain('--color-secondary');
  });

  it('excludes files matching exclude pattern', async () => {
    const result = await scanVarNames(`${dir}/**/*.css`, `${dir}/vendor/**`);
    expect(result).not.toContain('--vendor-color');
    expect(result).toContain('--color-primary');
  });

  it('excludes files matching array of exclude patterns', async () => {
    const result = await scanVarNames(`${dir}/**/*.css`, [`${dir}/vendor/**`]);
    expect(result).not.toContain('--vendor-color');
  });

  it('returns all files when exclude is undefined', async () => {
    const result = await scanVarNames(`${dir}/**/*.css`);
    expect(result).toContain('--vendor-color');
    expect(result).toContain('--color-primary');
  });

  it('picks up variables from additional selectors', async () => {
    const result = await scanVarNames(`${dir}/theme.css`, undefined, ['.dark']);
    expect(result).toContain('--color-primary');
    expect(result).toContain('--dark-bg');
  });

  it('without selectors option ignores non-root blocks', async () => {
    const result = await scanVarNames(`${dir}/theme.css`);
    expect(result).not.toContain('--dark-bg');
    expect(result).toContain('--color-primary');
  });

  it('skips a file that fails to read instead of aborting the whole scan', async () => {
    await writeFile(join(dir, 'vanished.css'), ':root { --should-not-appear: 1px; }');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await scanVarNames(`${dir}/*.css`);
    expect(result).not.toContain('--should-not-appear');
    expect(result).toContain('--color-primary');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('vanished.css'));
    warn.mockRestore();
    await rm(join(dir, 'vanished.css'));
  });

  it('includes a variable declared only by an @property rule', async () => {
    expect(await scanVarNames(`${dir}/syntax/property-only.css`)).toEqual(['--only']);
  });

  it('reads // in a value as CSS in a .css file, and as a comment in .scss', async () => {
    const css = await scanCss(`${dir}/syntax/cdn.css`);
    expect(css.declarations.get('--cdn')).toBe('//cdn.example.com');
    expect(css.declarations.get('--after')).toBe('1px');
    const scss = await scanCss(`${dir}/syntax/cdn.scss`);
    expect(scss.declarations.get('--cdn')).not.toBe('//cdn.example.com');
    expect(scss.declarations.has('--after')).toBe(false);
  });

  it('returns variables in stable sorted order across multiple runs', async () => {
    const first = await scanVarNames(`${dir}/*.css`);
    const second = await scanVarNames(`${dir}/*.css`);
    expect(first).toEqual(second);
    expect(first).toEqual([...first].sort());
  });
});

describe('scanVarDeclarations', () => {
  it('captures declared values alongside names', async () => {
    const result = await scanVarDeclarations(`${dir}/a.css`);
    expect(result.get('--color-primary')).toBe('red');
    expect(result.get('--spacing-md')).toBe('8px');
  });

  it('resolves a name declared differently in multiple files by file order, not read-completion timing', async () => {
    const aThenB = await scanVarDeclarations([`${dir}/override-a.css`, `${dir}/override-b.css`]);
    expect(aThenB.get('--shared-value')).toBe('fromB');

    const bThenA = await scanVarDeclarations([`${dir}/override-b.css`, `${dir}/override-a.css`]);
    expect(bThenA.get('--shared-value')).toBe('fromA');
  });

  it('skips a file that fails to read instead of aborting the whole scan', async () => {
    await writeFile(join(dir, 'vanished2.css'), ':root { --should-not-appear: 1px; }');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await scanVarDeclarations(`${dir}/vanished2.css`);
    expect(result.has('--should-not-appear')).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('vanished2.css'));
    warn.mockRestore();
    await rm(join(dir, 'vanished2.css'));
  });
});

describe('scanUsedKeys', () => {
  let usageDir: string;

  beforeAll(async () => {
    usageDir = await mkdtemp(join(tmpdir(), 'css-typed-vars-usage-'));
    await writeFile(join(usageDir, 'a.tsx'), `
      import { cssVars } from './cssVars';
      const style = { color: cssVars.colorPrimary };
    `);
    await writeFile(join(usageDir, 'b.ts'), `
      const key = cssVars['color-secondary'];
      const other = cssVars["spacing_md"];
      const templ = cssVars\`not-a-match\`;
    `);
    await writeFile(join(usageDir, 'c.ts'), `cssVars.spacingLg /* dup across files */`);
  });

  afterAll(async () => {
    await rm(usageDir, { recursive: true });
  });

  it('finds dot-access usage', async () => {
    const result = await scanUsedKeys(`${usageDir}/*.{ts,tsx}`);
    expect(result.has('colorPrimary')).toBe(true);
  });

  it('finds single- and double-quoted bracket-access usage', async () => {
    const result = await scanUsedKeys(`${usageDir}/*.{ts,tsx}`);
    expect(result.has('color-secondary')).toBe(true);
    expect(result.has('spacing_md')).toBe(true);
  });

  it('unions usage across multiple files', async () => {
    const result = await scanUsedKeys(`${usageDir}/*.{ts,tsx}`);
    expect(result.has('spacingLg')).toBe(true);
  });

  it('does not match a template-literal call on cssVars', async () => {
    const result = await scanUsedKeys(`${usageDir}/*.{ts,tsx}`);
    expect(result.has('not-a-match')).toBe(false);
  });

  it('returns an empty set when no files match', async () => {
    const result = await scanUsedKeys(`${usageDir}/*.vue`);
    expect(result.size).toBe(0);
  });

  it('excludes files matching exclude pattern', async () => {
    const result = await scanUsedKeys(`${usageDir}/*.{ts,tsx}`, `${usageDir}/c.ts`);
    expect(result.has('spacingLg')).toBe(false);
    expect(result.has('colorPrimary')).toBe(true);
  });
});

describe('scanUsage', () => {
  let usageDir: string;

  beforeAll(async () => {
    usageDir = await mkdtemp(join(tmpdir(), 'css-typed-vars-nested-'));
    await writeFile(join(usageDir, 'a.ts'), `
      const a = cssVars.color.primary;
      const b = cssVars['spacing']["md"];
      const c = cssVars.radius;
      const d = cssVars.font.size.toUpperCase();
    `);
  });

  afterAll(async () => {
    await rm(usageDir, { recursive: true });
  });

  it('records second-level access as a path', async () => {
    const { paths } = await scanUsage(`${usageDir}/*.ts`);
    expect(paths.has('color\0primary')).toBe(true);
    expect(paths.has('spacing\0md')).toBe(true);
    expect(paths.has('font\0size')).toBe(true);
  });

  it('records keys referenced without further access as whole keys', async () => {
    const { wholeKeys } = await scanUsage(`${usageDir}/*.ts`);
    expect([...wholeKeys]).toEqual(['radius']);
  });

  it('records every first-level key, matching scanUsedKeys', async () => {
    const { keys } = await scanUsage(`${usageDir}/*.ts`);
    expect(keys).toEqual(await scanUsedKeys(`${usageDir}/*.ts`));
    expect([...keys].sort()).toEqual(['color', 'font', 'radius', 'spacing']);
  });
});

describe('scanCss', () => {
  let propsDir: string;

  beforeAll(async () => {
    propsDir = await mkdtemp(join(tmpdir(), 'css-typed-vars-props-'));
    await writeFile(join(propsDir, 'a.css'), `
      @property --color-primary { syntax: '<color>'; inherits: false; initial-value: #3b82f6; }
      :root { --color-primary: #3b82f6; --spacing-md: 8px; }
    `);
    await writeFile(join(propsDir, 'b.css'), `@property --color-primary { syntax: '<length>'; }`);
  });

  afterAll(async () => {
    await rm(propsDir, { recursive: true });
  });

  it('returns both declarations and property rules from a single scan', async () => {
    const result = await scanCss(`${propsDir}/a.css`);
    expect(result.declarations.get('--color-primary')).toBe('#3b82f6');
    expect(result.declarations.get('--spacing-md')).toBe('8px');
    expect(result.properties.get('--color-primary')?.syntax).toBe("'<color>'");
  });

  it('resolves conflicting property rules by file order, not read-completion timing', async () => {
    const aThenB = await scanCss([`${propsDir}/a.css`, `${propsDir}/b.css`]);
    expect(aThenB.properties.get('--color-primary')?.syntax).toBe("'<length>'");

    const bThenA = await scanCss([`${propsDir}/b.css`, `${propsDir}/a.css`]);
    expect(bThenA.properties.get('--color-primary')?.syntax).toBe("'<color>'");
  });

  it('keeps an unconditional value over a conditional one from a later file', async () => {
    await writeFile(join(propsDir, 'c-dark.css'), `@media (prefers-color-scheme: dark) { :root { --spacing-md: 6px; --ink: white; } }`);
    await writeFile(join(propsDir, 'd-print.css'), `:root { @media print { --ink: black; } }`);
    const result = await scanCss([`${propsDir}/a.css`, `${propsDir}/c-dark.css`, `${propsDir}/d-print.css`, `${propsDir}/a.css`]);
    expect(result.declarations.get('--spacing-md')).toBe('8px');
    const reversed = await scanCss([`${propsDir}/a.css`, `${propsDir}/c-dark.css`, `${propsDir}/d-print.css`]);
    expect(reversed.declarations.get('--spacing-md')).toBe('8px');
    expect(reversed.declarations.get('--ink')).toBe('black');
  });

  it('returns an empty properties map when there are no @property rules', async () => {
    const result = await scanCss(`${dir}/a.css`);
    expect(result.properties.size).toBe(0);
  });
});

describe('scanCss called again', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-rescan-'));
    await writeFile(join(dir, 'a.css'), ':root { --a: 1; } .dark { --a: 2; --dark-only: 3; }');
    await writeFile(join(dir, 'b.css'), ':root { --b: 1; }');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('reads a changed file anew and keeps the others', async () => {
    const first = await scanCss(`${dir}/*.css`);
    expect(first.declarations).toEqual(new Map([['--a', '1'], ['--b', '1']]));

    await writeFile(join(dir, 'a.css'), ':root { --a: 5; --c: 6; }');
    const second = await scanCss(`${dir}/*.css`);
    expect(second.declarations).toEqual(new Map([['--a', '5'], ['--c', '6'], ['--b', '1']]));
    // The earlier result isn't touched by the later scan.
    expect(first.declarations).toEqual(new Map([['--a', '1'], ['--b', '1']]));
  });

  it('reads an unchanged file anew for other selectors or themes', async () => {
    await writeFile(join(dir, 'a.css'), ':root { --a: 1; } .dark { --a: 2; --dark-only: 3; }');
    expect((await scanCss(`${dir}/a.css`)).declarations).toEqual(new Map([['--a', '1']]));
    expect((await scanCss(`${dir}/a.css`, undefined, ['.dark'])).declarations).toEqual(new Map([['--a', '2'], ['--dark-only', '3']]));
    const themed = await scanCss(`${dir}/a.css`, undefined, undefined, { dark: '.dark' });
    expect(themed.declarations).toEqual(new Map([['--a', '1']]));
    expect(themed.themes.get('dark')).toEqual(new Map([['--a', '2'], ['--dark-only', '3']]));
    expect((await scanCss(`${dir}/a.css`)).themes).toEqual(new Map());
  });

  it('warns about a skipped name on every scan', async () => {
    await writeFile(join(dir, 'c.css'), ':root { --x\\:y: 1; }');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await scanCss(`${dir}/c.css`);
    await scanCss(`${dir}/c.css`);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe('empty selectors and theme selectors', () => {
  it('rejects an empty or blank selector', async () => {
    for (const selectors of [[''], ['   '], ['.dark', '']]) {
      await expect(scanCss(`${dir}/*.css`, undefined, selectors))
        .rejects.toThrow('css-typed-vars: "selectors" must not contain an empty selector.');
    }
  });

  it('rejects an empty or blank theme selector', async () => {
    for (const selector of ['', '   ']) {
      await expect(scanCss(`${dir}/*.css`, undefined, undefined, { dark: selector }))
        .rejects.toThrow('css-typed-vars: "themes" must not contain an empty selector (theme "dark").');
    }
  });

  it('rejects an empty or blank theme name', async () => {
    for (const name of ['', '   ']) {
      await expect(scanCss(`${dir}/*.css`, undefined, undefined, { [name]: '.dark' }))
        .rejects.toThrow('css-typed-vars: "themes" must not contain an empty theme name.');
    }
  });

  it('accepts empty selectors and themes', async () => {
    const result = await scanCss(`${dir}/theme.css`, undefined, [], {});
    expect(result.declarations).toEqual(new Map([['--color-primary', 'red']]));
    expect(result.themes).toEqual(new Map());
  });
});

describe('scanCss merging the values of several files', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-merge-'));
    await writeFile(join(dir, 'a-overrides.css'), ':root { --plain-first: plain; --important-first: 1 !important; }');
    await writeFile(join(dir, 'b-tokens.css'), '@layer tokens { :root { --plain-first: layered; --layered-first: layered; } } :root { --important-first: 2; }');
    await writeFile(join(dir, 'c-print.css'), '@media print { :root { --layered-first: print; } } :root { --last: c; }');
    await writeFile(join(dir, 'd-last.css'), ':root { --last: d; }');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('keeps an unlayered or !important value over a later file\'s layered or plain one', async () => {
    const { declarations } = await scanCss(`${dir}/*.css`);
    expect(declarations).toEqual(new Map([
      ['--plain-first', 'plain'], ['--important-first', '1'], ['--layered-first', 'layered'], ['--last', 'd'],
    ]));
  });
});

describe('scanCss doc comments', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-docs-'));
    await writeFile(join(dir, 'a-base.css'), `
      :root {
        /** Base A. */ --ranked: a;
        /** Base doc. */ --themed: 1;
        /** Doc A. */ --docless: 1;
      }
    `);
    await writeFile(join(dir, 'a-conditional.css'), '@media (prefers-color-scheme: dark) { :root { /** Conditional C. */ --plain-later: 1; } }');
    await writeFile(join(dir, 'b-later.css'), `
      @media (prefers-color-scheme: dark) { :root { /** Conditional B. */ --ranked: b; } }
      .dark {
        /** Theme doc. */ --themed: 2;
        /** Theme only. */ --theme-only: 3;
      }
      :root { --docless: 2; --plain-later: 2; }
    `);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('keeps the doc of the winning declaration, not of a conditional loser', async () => {
    const { declarations, docs } = await scanCss(`${dir}/*.css`, undefined, undefined, { dark: '.dark' });
    expect(declarations.get('--ranked')).toBe('a');
    expect(docs.get('--ranked')).toEqual({ description: 'Base A.' });
  });

  it('keeps the base doc over a theme doc for the same name', async () => {
    const { declarations, docs } = await scanCss(`${dir}/*.css`, undefined, undefined, { dark: '.dark' });
    expect(declarations.get('--themed')).toBe('1');
    expect(docs.get('--themed')).toEqual({ description: 'Base doc.' });
  });

  it('keeps the nearest earlier doc when the winner has none', async () => {
    const { declarations, docs } = await scanCss(`${dir}/*.css`, undefined, undefined, { dark: '.dark' });
    expect(declarations.get('--docless')).toBe('2');
    expect(docs.get('--docless')).toEqual({ description: 'Doc A.' });
  });

  it('keeps the theme doc for a name declared only in a theme', async () => {
    const { declarations, docs } = await scanCss(`${dir}/*.css`, undefined, undefined, { dark: '.dark' });
    expect(declarations.has('--theme-only')).toBe(false);
    expect(docs.get('--theme-only')).toEqual({ description: 'Theme only.' });
  });

  it('compares docs by rank across files, not by read order', async () => {
    const { declarations, docs } = await scanCss(`${dir}/*.css`, undefined, undefined, { dark: '.dark' });
    expect(declarations.get('--plain-later')).toBe('2');
    expect(docs.has('--plain-later')).toBe(false);
  });
});

describe('scanCss doc fallback when the winner has none', () => {
  const run = async (files: Record<string, string>, themes?: Record<string, string>) => {
    const root = await mkdtemp(join(tmpdir(), 'css-typed-vars-doc-fallback-'));
    for (const [name, css] of Object.entries(files)) await writeFile(join(root, name), css);
    try {
      return await scanCss(`${root}/*.css`, undefined, undefined, themes);
    } finally {
      await rm(root, { recursive: true });
    }
  };

  it('keeps an earlier base doc when a later docless declaration wins', async () => {
    const { declarations, docs } = await run({
      'a.css': ':root { /** Brand color */ --brand: blue; }',
      'b.css': ':root { --brand: navy; }',
    });
    expect(declarations.get('--brand')).toBe('navy');
    expect(docs.get('--brand')).toEqual({ description: 'Brand color' });
  });

  it("does not take a losing declaration's doc", async () => {
    const { declarations, docs } = await run({
      'a.css': ':root { --brand: blue; }',
      'b.css': '@media print { :root { /** print brand */ --brand: navy; } }',
    });
    expect(declarations.get('--brand')).toBe('blue');
    expect(docs.has('--brand')).toBe(false);
  });

  it('keeps the base doc over a later theme doc', async () => {
    const { declarations, docs } = await run({
      'a.css': ':root { /** Base brand */ --brand: blue; }',
      'b.css': '.dark { /** Theme brand */ --brand: navy; }',
    }, { dark: '.dark' });
    expect(declarations.get('--brand')).toBe('blue');
    expect(docs.get('--brand')).toEqual({ description: 'Base brand' });
  });
});

describe('createFileMatcher', () => {
  const cwd = join(tmpdir(), 'project');

  it('matches files relative to cwd and absolute paths', () => {
    const isMatch = createFileMatcher('styles/**/*.pcss', undefined, cwd);
    expect(isMatch('styles/a.pcss')).toBe(true);
    expect(isMatch(join(cwd, 'styles', 'nested', 'b.pcss'))).toBe(true);
    expect(isMatch(join(cwd, 'styles', 'a.css'))).toBe(false);
    expect(isMatch(join(cwd, 'other', 'a.pcss'))).toBe(false);
  });

  it('supports brace patterns, a leading ./ and backslash separators', () => {
    const isMatch = createFileMatcher(['.\\styles\\*.{css,scss}'], undefined, cwd);
    expect(isMatch(join(cwd, 'styles', 'a.css'))).toBe(true);
    expect(isMatch(join(cwd, 'styles', 'a.scss'))).toBe(true);
    expect(isMatch(join(cwd, 'styles', 'a.less'))).toBe(false);
  });

  it('honors exclude', () => {
    const isMatch = createFileMatcher('styles/**/*.css', 'styles/vendor/**', cwd);
    expect(isMatch(join(cwd, 'styles', 'a.css'))).toBe(true);
    expect(isMatch(join(cwd, 'styles', 'vendor', 'lib.css'))).toBe(false);
  });

  it('matches patterns outside cwd and absolute patterns', () => {
    expect(createFileMatcher('../shared/*.css', undefined, cwd)(join(cwd, '..', 'shared', 'a.css'))).toBe(true);
    const absolute = join(cwd, 'styles').split('\\').join('/') + '/*.css';
    expect(createFileMatcher(absolute, undefined, cwd)(join(cwd, 'styles', 'a.css'))).toBe(true);
  });
});

describe('createFileMatcher with a negated glob', () => {
  const cwd = join(tmpdir(), 'project');

  it('reads it as an exclusion', () => {
    const isMatch = createFileMatcher(['styles/**/*.css', '!styles/vendor/**'], undefined, cwd);
    expect(isMatch(join(cwd, 'styles', 'a.css'))).toBe(true);
    expect(isMatch(join(cwd, 'styles', 'vendor', 'lib.css'))).toBe(false);
    expect(isMatch(join(cwd, 'styles', 'a.ts'))).toBe(false);
    expect(isMatch(join(cwd, 'src', 'main.ts'))).toBe(false);
  });

  it('matches nothing without a positive glob', () => {
    expect(createFileMatcher('!styles/vendor/**', undefined, cwd)(join(cwd, 'styles', 'a.css'))).toBe(false);
  });
});

describe('createExcludedDirMatcher', () => {
  const cwd = join(tmpdir(), 'dist', 'project');
  const isExcluded = (dir: string, input: string | string[], exclude?: string | string[]) => createExcludedDirMatcher(input, exclude, cwd)(join(cwd, dir));

  it('matches a directory whose whole content is excluded', () => {
    expect(isExcluded('node_modules', '**/*.css', '**/node_modules/**')).toBe(true);
    expect(isExcluded('packages/ui/node_modules', '**/*.css', '**/node_modules/**')).toBe(true);
    expect(isExcluded('../ui/node_modules', '../ui/**/*.css', '**/node_modules/**')).toBe(true);
    expect(isExcluded('vendor', ['**/*.css', '!vendor/**'])).toBe(true);
    expect(isExcluded('vendor', join(cwd, '**/*.css'), join(cwd, 'vendor/**'))).toBe(true);
  });

  it("doesn't match one that can hold a scanned file", () => {
    expect(isExcluded('', '**/*.css', ['**/node_modules/**', '**/dist/**'])).toBe(false);
    expect(isExcluded('src', '**/*.css')).toBe(false);
    expect(isExcluded('vendor', '**/*.css', ['vendor/*', 'vendor/**/*.min.css', '!vendor/**'])).toBe(false);
  });
});

describe('globBaseDirs', () => {
  const cwd = join(tmpdir(), 'project', 'app');

  it('returns the static directory of each glob, absolute and deduplicated', () => {
    expect(globBaseDirs(['../shared/**/*.css', '../shared/*.scss', 'styles/*.css', '*.css'], cwd)).toEqual([
      join(cwd, '..', 'shared'),
      join(cwd, 'styles'),
      cwd,
    ]);
  });

  it('handles brace patterns and a plain file path', () => {
    expect(globBaseDirs('src/{a,b}/*.css', cwd)).toEqual([join(cwd, 'src')]);
    expect(globBaseDirs('theme.css', cwd)).toEqual([cwd]);
  });
});

describe('scanUsage through a renamed import', () => {
  let aliasDir: string;

  beforeAll(async () => {
    aliasDir = await mkdtemp(join(tmpdir(), 'css-typed-vars-alias-'));
    await writeFile(join(aliasDir, 'a.ts'), [
      "import { cssVars as vars } from './cssVars';",
      'const a = vars.colorPrimary;',
      "const b = vars['spacing-md'];",
      'const c = vars.color.secondary;',
    ].join('\n'));
    await writeFile(join(aliasDir, 'b.ts'), [
      'import Default, {',
      '  type CssVarName,',
      '  cssVars as $v,',
      "} from './cssVars';",
      'const d = $v.radiusSm;',
    ].join('\n'));
    // No alias here: `vars` is an unrelated object, and `obj.vars` a property.
    await writeFile(join(aliasDir, 'c.ts'), 'const vars = { notACssVar: 1 }; vars.notACssVar; obj.$v.alsoNot;');
    await writeFile(join(aliasDir, 'd.ts'), 'import { cssVars as tokens } from "./cssVars"; othertokens.nope; tokens.fontBody;');
  });

  afterAll(async () => {
    await rm(aliasDir, { recursive: true });
  });

  it('finds usage through the alias, in the file that declares it only', async () => {
    const { keys, paths } = await scanUsage(`${aliasDir}/*.ts`);
    expect([...keys].sort()).toEqual(['color', 'colorPrimary', 'fontBody', 'radiusSm', 'spacing-md']);
    expect(paths.has(['color', 'secondary'].join(String.fromCharCode(0)))).toBe(true);
  });
});

describe('scanUsage through destructuring and optional chaining', () => {
  let dir: string;
  const path = (...keys: string[]) => keys.join(String.fromCharCode(0));

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-destructure-'));
    await writeFile(join(dir, 'flat.ts'), [
      "import { cssVars } from './cssVars';",
      'const { colorPrimary, gap: g, radius = "4px" } = cssVars;',
      'const {',
      "  'spacing-md': md, // a comment, with a comma",
      '  fontBody = pick(a, b),',
      '  ...rest',
      '} = cssVars;',
      'let shadow;',
      '({ shadow } = cssVars);',
      'const a = cssVars?.zIndex;',
      "const b = cssVars?.['line-height'];",
    ].join('\n'));
    await writeFile(join(dir, 'alias.ts'), "import { cssVars as vars } from './cssVars';\nconst { viaAlias } = vars;");
    // Not destructured from cssVars: another object, a comparison, an arrow body, a nested pattern.
    await writeFile(join(dir, 'not.ts'), [
      'const { other } = theme;',
      'if ({ compared } == cssVars) {}',
      'const f = ({ param }) => cssVars;',
      'const { outer: { inner } } = cssVars;',
    ].join('\n'));
    await writeFile(join(dir, 'group.ts'), [
      'const { primary, secondary: s } = cssVars.color;',
      'const { spacing } = cssVars;',
      'const c = cssVars?.font?.size;',
    ].join('\n'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('records the keys of an object pattern assigned from cssVars or its alias', async () => {
    const { keys } = await scanUsage([`${dir}/flat.ts`, `${dir}/alias.ts`]);
    expect([...keys].sort()).toEqual([
      'colorPrimary', 'fontBody', 'gap', 'line-height', 'radius', 'shadow', 'spacing-md', 'viaAlias', 'zIndex',
    ]);
  });

  it("doesn't read a pattern that isn't assigned from cssVars, or a nested one", async () => {
    const { keys } = await scanUsage(`${dir}/not.ts`);
    expect([...keys]).toEqual([]);
  });

  it('records a pattern assigned from a group as paths, not as the whole group', async () => {
    const { keys, paths, wholeKeys } = await scanUsage(`${dir}/group.ts`);
    expect([...keys].sort()).toEqual(['color', 'font', 'spacing']);
    expect([...paths].sort()).toEqual([path('color', 'primary'), path('color', 'secondary'), path('font', 'size')]);
    expect([...wholeKeys]).toEqual(['spacing']);
  });
});

describe('scanUsage of the object as a whole', () => {
  let dir: string;
  const whole = async (name: string, text: string) => {
    await writeFile(join(dir, name), text);
    return (await scanUsage(`${dir}/${name}`)).whole;
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-whole-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('flags a computed access', async () => {
    expect(await whole('computed.ts', 'const a = cssVars[key];')).toBe(true);
    expect(await whole('optional.ts', 'const a = cssVars?.[key];')).toBe(true);
    expect(await whole('template.ts', 'const a = cssVars[`color${name}`];')).toBe(true);
  });

  it('flags a spread or an enumeration', async () => {
    expect(await whole('spread.ts', 'const all = { ...cssVars, extra };')).toBe(true);
    expect(await whole('keys.ts', 'for (const key of Object.keys(cssVars)) {}')).toBe(true);
    expect(await whole('values.ts', 'Object.values( cssVars ).map(String);')).toBe(true);
    expect(await whole('entries.ts', 'Object.entries(cssVars);')).toBe(true);
  });

  it('follows a renamed import', async () => {
    const importAs = "import { cssVars as vars } from './cssVars';\n";
    expect(await whole('alias-computed.ts', `${importAs}const a = vars[key];`)).toBe(true);
    expect(await whole('alias-spread.ts', `${importAs}const all = { ...vars };`)).toBe(true);
    expect(await whole('alias-property.ts', `${importAs}const a = theme.vars[key];`)).toBe(false);
  });

  it("doesn't flag a literal access, an import, a declaration or a type", async () => {
    expect(await whole('literal.ts', [
      "import { cssVars } from './cssVars';",
      "const a = cssVars.gap + cssVars['color-primary'] + cssVars[`radius`];",
      'const { shadow, ...rest } = cssVars;',
      'type Value = typeof cssVars[keyof typeof cssVars];',
    ].join('\n'))).toBe(false);
    expect(await whole('generated.ts', 'export const cssVars = {\n  gap: \'var(--gap)\',\n} as const;\n\nexport type CssVarName = keyof typeof cssVars;\n')).toBe(false);
  });

  it('reads a dynamic access to a group as the whole group', async () => {
    await writeFile(join(dir, 'group.ts'), 'const a = cssVars.color[name];\nconst b = cssVars.space[`size${n}`];\nconst c = Object.keys(cssVars.font);');
    const usage = await scanUsage(`${dir}/group.ts`);
    expect(usage.whole).toBe(false);
    expect([...usage.wholeKeys].sort()).toEqual(['color', 'font', 'space']);
    expect([...usage.paths]).toEqual([]);
  });
});

describe('scanUsage of bare mentions and typed patterns', () => {
  let dir: string;
  const whole = async (name: string, text: string) => {
    await writeFile(join(dir, name), text);
    return (await scanUsage(`${dir}/${name}`)).whole;
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-bare-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('reads a type annotation between an object pattern and the assignment', async () => {
    await writeFile(join(dir, 'typed.ts'), 'const { colorPrimary }: Props = cssVars;');
    const { keys, wholeKeys } = await scanUsage(`${dir}/typed.ts`);
    expect([...keys]).toEqual(['colorPrimary']);
    expect([...wholeKeys]).toEqual(['colorPrimary']);
  });

  it.each([
    ['console.log(cssVars);'],
    ['JSON.stringify(cssVars);'],
    ['for (const k in cssVars) {}'],
    ['Reflect.get(cssVars, k);'],
    ['const { [k]: v } = cssVars;'],
    ['const value = cssVars;'],
    ['export default cssVars;'],
    ['const wrapped = { cssVars };'],
  ])('treats %s as a whole use', async (text) => {
    expect(await whole('bare.ts', text)).toBe(true);
  });

  it.each([
    ["import { cssVars } from './vars';"],
    ["import Default, { cssVars } from './vars';"],
    ["import cssVars from './vars';"],
    ["export { cssVars } from './vars';"],
    ["export type { cssVars } from './vars';"],
    ['type Value = typeof cssVars;'],
    ['export const cssVars = { a: 1 } as const;'],
    ['export declare const cssVars: { a: number };'],
  ])('does not treat %s as a whole use', async (text) => {
    expect(await whole('binding.ts', text)).toBe(false);
  });

  it('ignores a cssVars that only appears inside a string or a comment', async () => {
    expect(await whole('string.ts', "import { tokens } from './cssVars';\nconst name = 'cssVars';\n")).toBe(false);
    expect(await whole('comment-only.ts', '// call cssVars here\nconst x = 1;\n')).toBe(false);
  });

  it("doesn't let an apostrophe in a comment hide a later bare use", async () => {
    expect(await whole('comment.ts', "// don't forget\nconsole.log(cssVars);\n")).toBe(true);
  });
});

describe('non-ASCII and escaped names', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'css-typed-vars-unicode-'));
    await writeFile(join(dir, 'a.css'), ':root { --café: brown; --a\\:b: 1; --\\31 0: ten; }');
    await writeFile(join(dir, 'a.ts'), "const a = cssVars.café;\nconst b = cssVars?.цвет.фона;\nconst { ключ, 'kebab-é': c } = cssVars;\nconst d = cssVars['🎨'];");
  });

  afterAll(async () => {
    await rm(dir, { recursive: true });
  });

  it('scans them, warning about a name that needs an escape', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { declarations } = await scanCss(`${dir}/a.css`);
    const warnings = warn.mock.calls.map(([message]) => String(message));
    warn.mockRestore();

    expect(declarations).toEqual(new Map([['--café', 'brown'], ['--10', 'ten']]));
    expect(warnings).toEqual([expect.stringMatching(/^css-typed-vars: skipping "--a\\:b" in ".*a\.css": a name that needs an escape isn't supported\.$/)]);
  });

  it('reads a non-ASCII key in dot access and destructuring', async () => {
    const { keys, paths } = await scanUsage(`${dir}/a.ts`);
    expect([...keys].sort()).toEqual(['café', 'kebab-é', 'ключ', 'цвет', '🎨'].sort());
    expect([...paths]).toEqual([['цвет', 'фона'].join(String.fromCharCode(0))]);
  });
});

describe('globWatchRoots', () => {
  const cwd = join(tmpdir(), 'project', 'app');

  it('limits the depth to what the glob can match', () => {
    expect(globWatchRoots(['*.css', 'styles/*/theme.css', 'theme.css'], cwd)).toEqual([
      { dir: cwd, depth: 0 },
      { dir: join(cwd, 'styles'), depth: 1 },
    ]);
  });

  it('has no depth limit for a globstar or a brace spanning directories', () => {
    expect(globWatchRoots('src/**/*.css', cwd)).toEqual([{ dir: join(cwd, 'src') }]);
    expect(globWatchRoots('src/{a/b,c}/*.css', cwd)).toEqual([{ dir: join(cwd, 'src') }]);
    expect(globWatchRoots('src/{a,b}/*.css', cwd)).toEqual([{ dir: join(cwd, 'src'), depth: 1 }]);
  });

  it('has no root for a negated glob', () => {
    expect(globWatchRoots(['src/*.css', '!vendor/**', '!src/legacy/**/*.css'], cwd)).toEqual([{ dir: join(cwd, 'src'), depth: 0 }]);
  });

  it('keeps the deepest depth for globs sharing a directory', () => {
    expect(globWatchRoots(['src/*.css', 'src/*/*/x.css'], cwd)).toEqual([{ dir: join(cwd, 'src'), depth: 2 }]);
    expect(globWatchRoots(['src/*.css', 'src/**/*.ts', 'src/*/x.css'], cwd)).toEqual([{ dir: join(cwd, 'src') }]);
  });
});

describe('findFiles', () => {
  let root: string;
  // Absolute glob for a path under root, with forward slashes.
  const at = (path: string) => join(root, path).replace(/\\/g, '/');
  const names = (files: string[]) => files.map((file) => file.slice(at('').length + 1));

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'css-typed-vars-order-'));
    await mkdir(join(root, 'themes', 'vendor'), { recursive: true });
    for (const file of ['tokens.css', 'b.css', 'themes/dark.css', 'themes/vendor/v.css']) {
      await writeFile(join(root, file), ':root { --x: 1; }');
    }
  });

  afterAll(async () => {
    await rm(root, { recursive: true });
  });

  it("orders a directory's files before its subdirectories', alphabetically", async () => {
    expect(names(await findFiles(at('**/*.css')))).toEqual(['b.css', 'tokens.css', 'themes/dark.css', 'themes/vendor/v.css']);
  });

  it('keeps glob order, moving a file matched again to the later glob', async () => {
    expect(names(await findFiles([at('themes/*.css'), at('*.css')]))).toEqual(['themes/dark.css', 'b.css', 'tokens.css']);
    expect(names(await findFiles([at('*.css'), at('b.css')]))).toEqual(['tokens.css', 'b.css']);
  });

  it('applies negated globs and exclude to every glob, including an absolute one', async () => {
    expect(names(await findFiles([at('**/*.css'), '!**/vendor/**']))).toEqual(['b.css', 'tokens.css', 'themes/dark.css']);
    expect(names(await findFiles(at('**/*.css'), ['**/themes/**', at('b.css')]))).toEqual(['tokens.css']);
  });

  it('lets a variable in a nested file override one declared above it', async () => {
    await writeFile(join(root, 'themes', 'dark.css'), ':root { --x: 2; }');
    expect((await scanCss(at('**/*.css'), '**/vendor/**')).declarations.get('--x')).toBe('2');
  });
});

describe('createFileMatcher agrees with what the globs scan', () => {
  let root: string;
  let everyFile: string[];
  const previousCwd = process.cwd();

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'css-typed-vars-agree-'));
    await mkdir(join(root, 'vendor'), { recursive: true });
    await mkdir(join(root, 'src'), { recursive: true });
    for (const file of ['a.css', 'b.css', 'src/c.css', 'vendor/lib.css', 'vendor/v.css', 'readme.md']) {
      await writeFile(join(root, file), ':root { --x: 1; }');
    }
    // findFiles resolves a relative glob against the working directory.
    process.chdir(root);
    const walk = async (dir: string, prefix = ''): Promise<string[]> => {
      const entries = await readdir(dir, { withFileTypes: true });
      const nested = await Promise.all(entries.map(async (entry) => {
        const name = prefix ? `${prefix}/${entry.name}` : entry.name;
        return entry.isDirectory() ? walk(join(dir, entry.name), name) : [name];
      }));
      return nested.flat();
    };
    everyFile = (await walk(root)).sort();
  });

  afterAll(async () => {
    process.chdir(previousCwd);
    await rm(root, { recursive: true });
  });

  // What a scan reads, and what the matcher accepts, as relative names.
  const names = (files: string[]) => files.map((file) => file.replace(/\\/g, '/').slice(root.length + 1)).sort();
  const scanned = async (input: string | string[], exclude?: string | string[]) => names(await findFiles(input, exclude));
  const matched = (input: string | string[], exclude?: string | string[]) => {
    const isMatch = createFileMatcher(input, exclude, root);
    return everyFile.filter((file) => isMatch(join(root, file).replace(/\\/g, '/'))).sort();
  };

  it.each([
    ['a plain exclude', ['**/*.css'], ['vendor/**']],
    ['a negated exclude, which excludes nothing', ['**/*.css'], ['!vendor/**']],
    ['a negated exclude among plain ones', ['**/*.css'], ['vendor/**', '!vendor/v.css']],
    ['a negated input glob', ['**/*.css', '!vendor/**'], undefined],
    ['a negated input glob with an exclude', ['**/*.css', '!vendor/v.css'], ['vendor/**']],
  ])('agrees with findFiles on %s', async (_name, input, exclude) => {
    expect(matched(input, exclude)).toEqual(await scanned(input, exclude));
  });

  it('agrees with findFiles on a ./-prefixed glob and an absolute one', async () => {
    expect(matched(['./**/*.css'], ['vendor/**'])).toEqual(await scanned(['./**/*.css'], ['vendor/**']));
    const absolute = join(root, '**/*.css').replace(/\\/g, '/');
    expect(matched(absolute, ['**/vendor/**', '!**/vendor/v.css'])).toEqual(await scanned(absolute, ['**/vendor/**', '!**/vendor/v.css']));
  });

  it('agrees with scanCss on the reported exclude shapes', async () => {
    expect(names((await scanCss('**/*.css', '!vendor/**')).files)).toEqual(matched('**/*.css', '!vendor/**'));
    expect(names((await scanCss('**/*.css', ['vendor/**', '!vendor/v.css'])).files)).toEqual(matched('**/*.css', ['vendor/**', '!vendor/v.css']));
  });

  describe('in a directory whose name reads as a glob', () => {
    const special = 'my (app) [x]{y}';

    beforeAll(async () => {
      for (const file of ['src/a.css', 'src/vendor/v.css']) {
        await mkdir(join(root, special, file, '..'), { recursive: true });
        await writeFile(join(root, special, file), ':root { --x: 1; }');
      }
      process.chdir(join(root, special));
    });

    afterAll(async () => {
      process.chdir(root);
      await rm(join(root, special), { recursive: true });
    });

    it.each<[string, string | string[], string[]]>([
      ['an absolute glob', '<cwd>/src/**/*.css', ['**/vendor/**']],
      ['an absolute glob with backslashes', '<cwd>\\src\\**\\*.css', ['**\\vendor\\**']],
      ['a glob in the directory name itself', '<root>/my*/src/*.css', []],
      ['an absolute exclude', '<cwd>/src/**/*.css', ['<cwd>/src/vendor/**']],
      ['a relative glob with an absolute exclude', 'src/**/*.css', ['<cwd>/src/vendor/**']],
      ['an absolute negated glob', ['<cwd>/src/**/*.css', '!<cwd>/src/vendor/**'], []],
      ['an absolute path', '<cwd>/src/a.css', []],
    ])('reads %s', async (_name, input, exclude) => {
      const fill = (globs: string[]) => globs.map((p) => p.replace('<root>', root).replace('<cwd>', join(root, special)));
      const [include, ignore] = [fill([input].flat()), fill(exclude)];
      expect(names(await findFiles(include, ignore))).toEqual([`${special}/src/a.css`]);
      const isMatch = createFileMatcher(include, ignore);
      expect(isMatch(join(root, special, 'src/a.css'))).toBe(true);
      expect(isMatch(join(root, special, 'src/vendor/v.css'))).toBe(false);
    });

    it('watches the directory by its name, and names the glob as it was written', async () => {
      const glob = `${join(root, special).replace(/\\/g, '/')}/src/*.css`;
      expect(globWatchRoots(glob)).toEqual([{ dir: join(root, special, 'src'), depth: 0 }]);
      expect(noFilesMatchedMessage('input', glob)).toContain(`"${glob}"`);
    });
  });

  describe('from a working directory below others', () => {
    // `dist` is a name that an exclude is likely to have.
    const cwdName = 'dist/app';

    beforeAll(async () => {
      for (const file of ['dist/app/src/a.css', 'dist/app/src/dist/b.css', 'dist/ui/u.css', 'dist/ui/vendor/v.css', 'dist/ui/src/dist/w.css']) {
        await mkdir(join(root, file, '..'), { recursive: true });
        await writeFile(join(root, file), ':root { --x: 1; }');
      }
      process.chdir(join(root, cwdName));
    });

    afterAll(() => process.chdir(root));

    it.each<[string, string | string[], string[], string[]]>([
      ['a **/ exclude and a ../ glob', '../ui/**/*.css', ['**/vendor/**'], ['dist/ui/src/dist/w.css', 'dist/ui/u.css']],
      ['a **/ exclude and a ../../ glob', '../../dist/ui/**/*.css', ['**/vendor/**'], ['dist/ui/src/dist/w.css', 'dist/ui/u.css']],
      ['a negated glob and a ../ glob', ['../ui/**/*.css', '!**/vendor/**'], [], ['dist/ui/src/dist/w.css', 'dist/ui/u.css']],
      ["an exclude of the working directory's own", '../ui/**/*.css', ['vendor/**'], ['dist/ui/src/dist/w.css', 'dist/ui/u.css', 'dist/ui/vendor/v.css']],
      ['an exclude that a parent directory matches', ['src/**/*.css', '../ui/*.css'], ['**/dist/**'], ['dist/app/src/a.css', 'dist/ui/u.css']],
      ['an absolute exclude', 'src/**/*.css', ['<root>/dist/app/src/dist/**'], ['dist/app/src/a.css']],
      ['a glob that is not normalized', ['./../app/src//*.css', 'src/../../ui/./*.css'], [], ['dist/app/src/a.css', 'dist/ui/u.css']],
    ])('agrees with findFiles on %s', async (_name, input, exclude, expected) => {
      const ignore = exclude.map((p) => p.replace('<root>', root.replace(/\\/g, '/')));
      expect(names(await findFiles(input, ignore))).toEqual(expected);
      const isMatch = createFileMatcher(input, ignore);
      const files = ['app/src/a.css', 'app/src/dist/b.css', 'ui/u.css', 'ui/vendor/v.css', 'ui/src/dist/w.css'];
      expect(files.map((file) => `dist/${file}`).filter((file) => isMatch(join(root, file))).sort()).toEqual(expected);
    });
  });
});
