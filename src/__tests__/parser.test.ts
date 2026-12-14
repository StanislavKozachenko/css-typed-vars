import { describe, it, expect } from 'vitest';
import { parseVarNames, parseVarDeclarations, parsePropertyRules, parseThemedDeclarations, parseVarReferences, parseDeclaredNames, parseSourceVarReferences, parseSourceDeclaredNames } from '../parser.js';

describe('parseVarNames', () => {
  it('extracts custom properties from :root block', () => {
    const css = `:root {
      --color-primary: #3b82f6;
      --spacing-md: 8px;
    }`;
    expect(parseVarNames(css)).toEqual(['--color-primary', '--spacing-md']);
  });

  it('returns empty array when no :root block', () => {
    const css = `.foo { --color: red; }`;
    expect(parseVarNames(css)).toEqual([]);
  });

  it('ignores variables outside :root', () => {
    const css = `
      :root { --color-primary: red; }
      .foo { --local-var: blue; }
    `;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('deduplicates variables across multiple :root blocks', () => {
    const css = `
      :root { --color: red; }
      :root { --color: blue; --spacing: 8px; }
    `;
    expect(parseVarNames(css)).toEqual(['--color', '--spacing']);
  });

  it('returns empty array for empty css', () => {
    expect(parseVarNames('')).toEqual([]);
  });

  it('ignores variables inside CSS block comments', () => {
    const css = `:root {
      /* --fake-var: #fff; */
      --color-primary: red;
    }`;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('ignores variables inside SCSS single-line comments', () => {
    const css = `:root {
      // --fake-var: #fff;
      --color-primary: red;
    }`;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('does not treat http:// or https:// URLs as comment starts', () => {
    const css = `:root { --logo: url(http://example.com/logo.png); --color-primary: #3b82f6; }`;
    expect(parseVarNames(css)).toEqual(['--logo', '--color-primary']);
  });

  it('handles :root with attribute selector', () => {
    const css = `:root[data-theme="dark"] { --color-primary: #000; }`;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('handles :root inside @media block', () => {
    const css = `
      @media (prefers-color-scheme: dark) {
        :root { --color-primary: #000; }
      }
    `;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('handles variable names with uppercase and underscores', () => {
    const css = `:root { --colorPrimary: red; --color_secondary: blue; }`;
    expect(parseVarNames(css)).toEqual(['--colorPrimary', '--color_secondary']);
  });

  it('picks up variables from additional selectors', () => {
    const css = `
      :root { --color-primary: red; }
      .dark { --color-primary: #000; --color-bg: #111; }
    `;
    const result = parseVarNames(css, ['.dark']);
    expect(result).toContain('--color-primary');
    expect(result).toContain('--color-bg');
  });

  it('without selectors option still ignores non-root blocks', () => {
    const css = `
      :root { --color-primary: red; }
      .dark { --color-bg: #111; }
    `;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('supports attribute selector syntax', () => {
    const css = `[data-theme="dark"] { --color-bg: #111; --color-text: #fff; }`;
    const result = parseVarNames(css, ['[data-theme="dark"]']);
    expect(result).toContain('--color-bg');
    expect(result).toContain('--color-text');
  });

  it('picks up variables from a Tailwind v4 @theme block without selectors option', () => {
    const css = `@theme {
      --color-primary: #3b82f6;
      --spacing-md: 8px;
    }`;
    expect(parseVarNames(css)).toEqual(['--color-primary', '--spacing-md']);
  });

  it('supports @theme block modifiers like "inline"', () => {
    const css = `@theme inline { --color-primary: #3b82f6; }`;
    expect(parseVarNames(css)).toEqual(['--color-primary']);
  });

  it('does not match an at-rule whose name merely starts with "theme"', () => {
    const css = `@themeOverride { --color-primary: #3b82f6; }`;
    expect(parseVarNames(css)).toEqual([]);
  });

  it('combines @theme and :root declarations', () => {
    const css = `
      @theme { --color-primary: #3b82f6; }
      :root { --spacing-md: 8px; }
    `;
    const result = parseVarNames(css);
    expect(result).toContain('--color-primary');
    expect(result).toContain('--spacing-md');
    expect(result).toHaveLength(2);
  });

  it('keeps properties declared after a nested block inside :root', () => {
    const css = `:root {
      --color: red;
      @media (prefers-color-scheme: dark) { --color: blue; }
      --spacing: 8px;
    }`;
    expect(parseVarNames(css)).toEqual(['--color', '--spacing']);
  });

  it('does not lose properties after a string value containing a brace', () => {
    const css = `:root { --content: "a}b"; --after: 1px; }`;
    expect(parseVarNames(css)).toEqual(['--content', '--after']);
  });

  it('does not let a // inside a quoted value break quote tracking', () => {
    const css = `:root {
      --content: "a // b";
    }
    .foo {
      --leak: 1px;
    }`;
    expect(parseVarNames(css)).toEqual(['--content']);
  });

  it('does not treat a protocol-relative url() as a comment start', () => {
    const css = `:root { --bg: url(//cdn.example.com/img.png); --after: 1px; }`;
    expect(parseVarNames(css)).toEqual(['--bg', '--after']);
  });

  it('does not desync on a literal ) inside a quoted url()', () => {
    const css = `:root { --bg: url("weird)name.png"); --after: 1px; }`;
    expect(parseVarNames(css)).toEqual(['--bg', '--after']);
  });

  it('does not treat a declaration-like substring inside a quoted value as a real variable', () => {
    const css = `:root { --desc: "see --brand-color: red for branding"; --after: 1px; }`;
    expect(parseVarNames(css)).toEqual(['--desc', '--after']);
  });

  it('does not match a selector that is a prefix of another selector', () => {
    const css = `.darkMode { --x: 1px; }`;
    expect(parseVarNames(css, ['.dark'])).toEqual([]);
  });

  it('deduplicates variables across :root and extra selectors', () => {
    const css = `
      :root { --color: red; }
      .dark { --color: #000; --extra: 1px; }
    `;
    const result = parseVarNames(css, ['.dark']);
    expect(result.filter(n => n === '--color')).toHaveLength(1);
    expect(result).toContain('--extra');
  });
});

describe('descendants and siblings of a target', () => {
  it.each([
    [':root .child'],
    [':root > .child'],
    [':root + .child'],
    [':root ~ .child'],
    [':root\t.child'],
    [':root\n.child'],
  ])('does not read %s as a :root block', (selector) => {
    const css = `:root { --bg: white; } ${selector} { --card-bg: black; }`;
    const declarations = parseVarDeclarations(css);
    expect(declarations.get('--bg')).toBe('white');
    expect(declarations.has('--card-bg')).toBe(false);
    expect(parseVarNames(css)).toEqual(['--bg']);
  });

  it('keeps accepting an @theme prelude, as before', () => {
    expect(parseVarNames('@theme .child { --x: 1px; }')).toEqual(['--x']);
    expect(parseVarNames('@theme inline { --y: 2px; }')).toEqual(['--y']);
  });

  it('does not read a descendant of a theme selector as the theme block', () => {
    const css = '.dark { --dark-bg: #111; } .dark .card { --card-bg: #000; }';
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')).toEqual(new Map([['--dark-bg', '#111']]));
    expect(declarations.size).toBe(0);
  });

  it('accepts a target that is one selector of a list', () => {
    const css = ':root { --bg: white; } :root, .dark .card { --on-root: 1px; }';
    expect(parseVarDeclarations(css)).toEqual(new Map([['--bg', 'white'], ['--on-root', '1px']]));
  });

  it('rejects a target that only has a descendant in the list', () => {
    const css = ':root { --bg: white; } :root .card, .dark { --card-only: 1px; }';
    expect(parseVarDeclarations(css)).toEqual(new Map([['--bg', 'white']]));
  });

  it('accepts a target with compound suffixes', () => {
    expect(parseVarDeclarations(':root[data-theme="dark"] { --a: 1; }').get('--a')).toBe('1');
    expect(parseVarDeclarations(':root.dark { --b: 2; }').get('--b')).toBe('2');
    expect(parseVarDeclarations('.foo:root { --c: 3; }').get('--c')).toBe('3');
    expect(parseVarDeclarations(':root:hover { --d: 4; }').get('--d')).toBe('4');
  });

  it('does not lose a block found by two selectors', () => {
    const css = ':root, .dark { --shared: 1px; }';
    expect(parseVarDeclarations(css, ['.dark'])).toEqual(new Map([['--shared', '1px']]));
  });
});

describe('a target inside :is() or :where()', () => {
  it('reads :where(:root) and :is(:root, .x) as base blocks', () => {
    expect(parseVarDeclarations(':where(:root) { --a: 1; }').get('--a')).toBe('1');
    expect(parseVarDeclarations(':is(:root, .x) { --b: 2; }').get('--b')).toBe('2');
  });

  it('reads a theme selector as an argument of :where()/:is()', () => {
    const css = ':where(.dark, [data-theme="dark"]) { --bg: #000; }';
    const { themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
  });

  it('reads a target that is the subject with a combinator before it', () => {
    for (const selector of ['html .dark', ':root .dark']) {
      const { themes } = parseThemedDeclarations(`${selector} { --bg: #000; }`, undefined, { dark: '.dark' });
      expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    }
    expect(parseVarDeclarations('html :root { --a: 1; }').get('--a')).toBe('1');
  });

  it('still rejects a target followed by a combinator, including inside :is()', () => {
    expect(parseVarDeclarations(':not(:root) { --a: 1; }').has('--a')).toBe(false);
    expect(parseVarDeclarations(':is(:root .foo) { --b: 2; }').has('--b')).toBe(false);
    expect(parseVarDeclarations(':where(:root) .card { --c: 3; }').has('--c')).toBe(false);
    expect(parseVarDeclarations(':root .card { --d: 4; }').has('--d')).toBe(false);
    const themed = parseThemedDeclarations('.dark .card { --e: 5; }', undefined, { dark: '.dark' });
    expect(themed.themes.get('dark')?.size).toBe(0);
    expect(themed.declarations.has('--e')).toBe(false);
  });

  it('keeps accepting compound suffixes after the target', () => {
    expect(parseVarDeclarations(':where(:root).dark { --a: 1; }').get('--a')).toBe('1');
    expect(parseVarDeclarations(':is(:root)[data-x] { --b: 2; }').get('--b')).toBe('2');
    expect(parseVarDeclarations(':root:hover { --c: 3; }').get('--c')).toBe('3');
  });

  it.each([
    [':is(:root, .x) .card'],
    [':where(:root, :host) > .card'],
    [':is(:root, :not(.x)) .card'],
    [':is(:where(:root, .x)) .card'],
    [':is(:where(:root, .x), .y) + .card'],
  ])('does not read %s as a :root block', (selector) => {
    expect(parseVarNames(`${selector} { --a: 1; }`)).toEqual([]);
  });

  it('does not read a descendant of a list that holds the theme selector as the theme block', () => {
    const css = ':is(.dark, [data-theme="dark"]) .card { --card-bg: #000; }';
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')?.size).toBe(0);
    expect(declarations.size).toBe(0);
  });

  it('keeps a target whose list is the subject, whatever its other arguments are', () => {
    expect(parseVarNames(':is(:root, .x .y) { --a: 1; }')).toEqual(['--a']);
    expect(parseVarNames(':where(:root, :host):not(.light) { --a: 1; }')).toEqual(['--a']);
    expect(parseVarNames(':is( :root , .x ) { --a: 1; }')).toEqual(['--a']);
    expect(parseVarNames(':is(:where(:root, .x), .y) { --a: 1; }')).toEqual(['--a']);
    expect(parseVarNames('html :is(.dark, [data-theme="dark"]) { --a: 1; }', ['.dark'])).toEqual(['--a']);
  });
});

describe('a target inside :host()', () => {
  it('reads :host(.dark) as the .dark block', () => {
    const css = ':host { --bg: #fff; } :host(.dark) { --bg: #000; } :host([data-theme="dim"]) { --bg: #333; }';
    const { declarations, themes } = parseThemedDeclarations(css, [':host'], { dark: '.dark', dim: '[data-theme="dim"]' });
    expect(declarations).toEqual(new Map([['--bg', '#fff']]));
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    expect(themes.get('dim')).toEqual(new Map([['--bg', '#333']]));
    expect(parseVarNames(':host(.dark) { --a: 1; }', ['.dark'])).toEqual(['--a']);
  });

  it('does not read a descendant of :host(.dark) or :host-context(.dark) as the .dark block', () => {
    expect(parseVarNames(':host(.dark) .card { --a: 1; }', ['.dark'])).toEqual([]);
    expect(parseVarNames(':host(.dark) ::slotted(p) { --a: 1; }', ['.dark'])).toEqual([]);
    expect(parseVarNames(':host-context(.dark) { --a: 1; }', ['.dark'])).toEqual([]);
  });
});

describe('parseVarDeclarations', () => {
  it('captures the declared value alongside the name', () => {
    const css = `:root { --color-primary: red; --spacing-md: 8px; }`;
    const result = parseVarDeclarations(css);
    expect(result.get('--color-primary')).toBe('red');
    expect(result.get('--spacing-md')).toBe('8px');
  });

  it('trims surrounding whitespace from the value', () => {
    const css = `:root {\n  --color-primary:   red  ;\n}`;
    expect(parseVarDeclarations(css).get('--color-primary')).toBe('red');
  });

  it('preserves a quoted value verbatim including its quotes', () => {
    const css = `:root { --content: "hello world"; }`;
    expect(parseVarDeclarations(css).get('--content')).toBe('"hello world"');
  });

  it('does not stop at a semicolon inside a quoted value', () => {
    const css = `:root { --content: "a;b"; --after: 1px; }`;
    expect(parseVarDeclarations(css).get('--content')).toBe('"a;b"');
    expect(parseVarDeclarations(css).get('--after')).toBe('1px');
  });

  it('captures a value containing nested parens like calc() or var()', () => {
    const css = `:root { --double: calc(1px * 2); --fallback: var(--x, blue); }`;
    expect(parseVarDeclarations(css).get('--double')).toBe('calc(1px * 2)');
    expect(parseVarDeclarations(css).get('--fallback')).toBe('var(--x, blue)');
  });

  it('does not stop at a semicolon inside brackets, such as an unquoted data URI', () => {
    const css = `:root { --bg: url(data:image/png;base64,iVBOR); --list: [a;b]; --after: 1px; }`;
    const result = parseVarDeclarations(css);
    expect(result.get('--bg')).toBe('url(data:image/png;base64,iVBOR)');
    expect(result.get('--list')).toBe('[a;b]');
    expect(result.get('--after')).toBe('1px');
  });

  it('keeps SCSS interpolation in a value whole', () => {
    const css = `:root { --color: #{$primary}; --shadow: 0 0 #{$s} rgba(#{$c}, .5); --after: 1px; }`;
    const result = parseVarDeclarations(css);
    expect(result.get('--color')).toBe('#{$primary}');
    expect(result.get('--shadow')).toBe('0 0 #{$s} rgba(#{$c}, .5)');
    expect(result.get('--after')).toBe('1px');
  });

  it('drops a trailing !important from the value', () => {
    const css = `:root { --a: red !important; --b: 1px ! IMPORTANT; --c: "x !important"; }`;
    const result = parseVarDeclarations(css);
    expect(result.get('--a')).toBe('red');
    expect(result.get('--b')).toBe('1px');
    expect(result.get('--c')).toBe('"x !important"');
  });

  it('ends a value at an unmatched closing brace even inside an open paren', () => {
    const css = `:root { --broken: calc(1px }`;
    expect(parseVarDeclarations(css).get('--broken')).toBe('calc(1px');
  });

  it('keeps only the last declared value when a name is declared twice', () => {
    const css = `:root { --color: red; } :root { --color: blue; }`;
    expect(parseVarDeclarations(css).get('--color')).toBe('blue');
  });

  it('strips comments from the surrounding block without corrupting the value', () => {
    const css = `:root {\n  /* a comment */\n  --color-primary: red; // trailing SCSS comment\n}`;
    expect(parseVarDeclarations(css).get('--color-primary')).toBe('red');
  });

  it('keeps // inside a plain CSS value, and no longer treats what follows as a comment', () => {
    const css = ':root { --cdn: //cdn.example.com; --after: 1 }';
    const declarations = parseVarDeclarations(css, undefined, 'css');
    expect(declarations.get('--cdn')).toBe('//cdn.example.com');
    expect(declarations.get('--after')).toBe('1');
  });

  it('still reads // as a line comment in SCSS and Less', () => {
    const css = ':root { --cdn: //cdn.example.com; --after: 1 }';
    for (const syntax of ['scss', 'less'] as const) {
      const declarations = parseVarDeclarations(css, undefined, syntax);
      expect(declarations.get('--cdn')).not.toBe('//cdn.example.com');
      expect(declarations.has('--after')).toBe(false);
    }
  });

  it('defaults to the SCSS behavior', () => {
    const css = ':root { --cdn: //cdn.example.com; --after: 1 }';
    expect(parseVarDeclarations(css)).toEqual(parseVarDeclarations(css, undefined, 'scss'));
    expect(parseVarNames(css)).toEqual(parseVarNames(css, undefined, 'scss'));
  });

  it('keeps a space where a comment was, instead of gluing the tokens around it', () => {
    expect(parseVarDeclarations(':root { --x: 1px/*c*/solid; }').get('--x')).toBe('1px solid');
  });

  it('keeps reading a block whose opening brace follows a comment', () => {
    expect(parseVarDeclarations(':root/*c*/{ --x: 1 }').get('--x')).toBe('1');
  });

  it('handles a declaration at the end of a block with no trailing semicolon', () => {
    const css = `:root { --color-primary: red }`;
    expect(parseVarDeclarations(css).get('--color-primary')).toBe('red');
  });

  it('finds consecutive declarations and ones after a nested rule', () => {
    expect(parseVarDeclarations(':root{--a:1;--b:2}')).toEqual(new Map([['--a', '1'], ['--b', '2']]));
    expect(parseVarDeclarations(':root { .x {} --y: 2 }')).toEqual(new Map([['--y', '2']]));
  });

  it('does not mistake a brace in a value for a nested rule', () => {
    expect(parseVarDeclarations(':root { --x: {a:1}; --b: 2 }')).toEqual(new Map([['--x', '{a:1}'], ['--b', '2']]));
  });

  it('keeps !important working after a nested rule', () => {
    expect(parseVarDeclarations(':root { .x {} --y: 2 !important; }').get('--y')).toBe('2');
  });

  it('keeps an !important conditional declaration over a later one without it', () => {
    const css = ':root { @media (min-width: 1px) { --x: red !important; --x: blue; } }';
    expect(parseVarDeclarations(css).get('--x')).toBe('red');
  });

  it('lets a later !important conditional declaration win', () => {
    const css = ':root { @media (min-width: 1px) { --x: red; --x: blue !important; } }';
    expect(parseVarDeclarations(css).get('--x')).toBe('blue');
  });

  it('does not let a conditional !important replace an unconditional value', () => {
    const css = ':root { --x: white; @media (min-width: 1px) { --x: red !important; } }';
    expect(parseVarDeclarations(css).get('--x')).toBe('white');
  });

  it('still marks a conditional !important value as conditional', () => {
    for (const declarations of ['--x: red !important; --x: blue', '--x: red; --x: blue !important']) {
      const css = `:root { @media (min-width: 1px) { ${declarations}; } }`;
      expect(parseThemedDeclarations(css, undefined, {}).conditional.has('--x')).toBe(true);
    }
  });

  // A regression guard, not a benchmark: a quadratic lookbehind takes ~16 s on
  // this input, the linear scan ~10 ms, so even a slow CI runner stays well
  // under the bound while a regression still trips it.
  it('parses a long whitespace run in linear time', () => {
    const css = `:root{${' '.repeat(200_000)}--x:1}`;
    const start = performance.now();
    const declarations = parseVarDeclarations(css);
    const elapsed = performance.now() - start;
    expect(declarations.get('--x')).toBe('1');
    expect(elapsed).toBeLessThan(10_000);
  }, 30_000);
});

describe('parseThemedDeclarations', () => {
  const css = `
    :root { --color-bg: #fff; --color-text: #111; }
    [data-theme="dark"] { --color-bg: #000; --dark-only: 1px; }
    :root[data-theme="dim"] { --color-bg: #333; }
    @media (prefers-color-scheme: dark) {
      :root { --color-text: #eee; }
    }
    @media (min-width: 600px) { :root { --gutter: 24px; } }
  `;

  it('collects selector theme values separately from the base values', () => {
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dark: '[data-theme="dark"]', dim: '[data-theme="dim"]' });
    expect(declarations.get('--color-bg')).toBe('#fff');
    expect(themes.get('dark')).toEqual(new Map([['--color-bg', '#000'], ['--dark-only', '1px']]));
  });

  it('drops a trailing !important from theme values', () => {
    const { themes } = parseThemedDeclarations('.dark { --color-bg: #000 !important; }', undefined, { dark: '.dark' });
    expect(themes.get('dark')?.get('--color-bg')).toBe('#000');
  });

  it('keeps a :root[...] theme block out of the base values', () => {
    // Without themes, the default :root scan picks up :root[data-theme="dim"] and it wins.
    expect(parseVarDeclarations(css).get('--color-bg')).toBe('#333');
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dim: '[data-theme="dim"]' });
    expect(declarations.get('--color-bg')).toBe('#fff');
    expect(themes.get('dim')?.get('--color-bg')).toBe('#333');
  });

  it('reads :root inside a matching @media theme, ignoring whitespace and case', () => {
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dark: '@MEDIA (prefers-color-scheme:dark)' });
    expect(declarations.get('--color-text')).toBe('#111');
    expect(themes.get('dark')).toEqual(new Map([['--color-text', '#eee']]));
  });

  it('leaves non-theme @media blocks in the base values', () => {
    const { declarations } = parseThemedDeclarations(css, undefined, { dark: '@media (prefers-color-scheme: dark)' });
    expect(declarations.get('--gutter')).toBe('24px');
  });

  it('finds a theme @media block nested inside another @media block', () => {
    const nested = '@media screen { @media (prefers-color-scheme: dark) { :root { --x: 1; } } }';
    const { themes } = parseThemedDeclarations(nested, undefined, { dark: '@media (prefers-color-scheme: dark)' });
    expect(themes.get('dark')?.get('--x')).toBe('1');
  });

  it('returns an empty map for a theme with no matching blocks', () => {
    const { themes } = parseThemedDeclarations(css, undefined, { sepia: '.sepia' });
    expect(themes.get('sepia')?.size).toBe(0);
  });

  it('matches parseVarDeclarations when no themes are given', () => {
    expect(parseThemedDeclarations(css, ['.x'], {}).declarations).toEqual(parseVarDeclarations(css, ['.x']));
  });

  it('keeps a block shared by :root and a theme in the base values and the theme', () => {
    for (const shared of [':root, [data-theme="dark"]', '[data-theme="dark"], :root']) {
      const { declarations, themes } = parseThemedDeclarations(`${shared} { --bg: #fff; }`, undefined, { dark: '[data-theme="dark"]' });
      expect(declarations.get('--bg')).toBe('#fff');
      expect(themes.get('dark')).toEqual(new Map([['--bg', '#fff']]));
    }
  });

  it('ignores a nested rule inside a theme block for the theme value', () => {
    const css = '.dark { --bg: #000; @media (prefers-color-scheme: dark) { --bg: #111; } &:hover { --bg: #222; } }';
    const { themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
  });

  it('still lets a later normal theme block win', () => {
    const css = '.dark { --bg: #000; } .dark { --bg: #111; }';
    expect(parseThemedDeclarations(css, undefined, { dark: '.dark' }).themes.get('dark')?.get('--bg')).toBe('#111');
  });

  it('keeps a theme value declared only in a nested rule', () => {
    const css = '.dark { &:hover { --b: 1; } }';
    const { themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')).toEqual(new Map([['--b', '1']]));
  });

  it('collects own and nested theme values together', () => {
    const css = '.dark { --bg: #000; &:hover { --b: 1; } }';
    const { themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000'], ['--b', '1']]));
  });

  it('lets an own theme value win over a nested one for the same name', () => {
    const css = '.dark { --b: 1; &:hover { --b: 2; } }';
    const { themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect(themes.get('dark')?.get('--b')).toBe('1');
  });

  it('reads a `selectors` block inside an @media theme into the theme, like :root', () => {
    const css = `
      :root { --bg: #fff; }
      .app { --fg: #000; --gap: 4px; }
      @media (prefers-color-scheme: dark) {
        :root { --bg: #000; }
        .app { --fg: #fff; }
        .app.wide { --gap: 8px; }
        .app .card { --card: 1; }
        .other { --other: 1; }
      }
    `;
    const media = { dark: '@media (prefers-color-scheme: dark)' };
    const { declarations, themes, conditional } = parseThemedDeclarations(css, ['.app'], media, 'css');
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000'], ['--fg', '#fff'], ['--gap', '8px']]));
    expect(declarations).toEqual(new Map([['--bg', '#fff'], ['--fg', '#000'], ['--gap', '4px']]));
    expect(conditional.size).toBe(0);
  });

  it('reads an @media theme the same without `selectors` as before', () => {
    const css = `
      :root { --bg: #fff; }
      @media (prefers-color-scheme: dark) {
        :root { --bg: #000; }
        .app { --fg: #fff; }
        @theme { --tw: 1; }
      }
    `;
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dark: '@media (prefers-color-scheme: dark)' }, 'css');
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000'], ['--tw', '1']]));
    expect(declarations).toEqual(new Map([['--bg', '#fff']]));
  });

  it('keeps a theme value declared only in a rule nested in an @media theme block', () => {
    const css = '@media (prefers-color-scheme: dark) { :root { --bg: #000; &:hover { --hover-bg: #111; } } }';
    const { themes } = parseThemedDeclarations(css, undefined, { dark: '@media (prefers-color-scheme: dark)' });
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000'], ['--hover-bg', '#111']]));
  });
});

describe('real-world theme patterns', () => {
  const css = `
    :root {
      --bs-body-bg: #fff;
      --bs-body-color: #212529;
      --bs-border-radius: 0.375rem;
    }

    [data-bs-theme="dark"] {
      --bs-body-bg: #212529;
      --bs-body-color: #dee2e6;
      --dark-only: 1;
    }

    @theme {
      --color-primary-500: #3b82f6;
      --spacing-4: 1rem;
    }

    :where(:root) { --where-color: rebeccapurple; }
    :is(:root, .app) { --is-color: hotpink; }
    html.dark { --html-dark-bg: #000; }

    :root .card { --card-scoped: 1; }
    :not(:root) { --not-root: 1; }
  `;

  it('finds base and theme names, leaving scoped and :not() rules out', () => {
    const { declarations, themes } = parseThemedDeclarations(css, undefined, {
      bsDark: '[data-bs-theme="dark"]',
      dark: 'html.dark',
    });
    expect([...declarations.keys()]).toEqual(expect.arrayContaining([
      '--bs-body-bg', '--bs-body-color', '--bs-border-radius',
      '--color-primary-500', '--spacing-4', '--where-color', '--is-color',
    ]));
    expect(declarations.has('--card-scoped')).toBe(false);
    expect(declarations.has('--not-root')).toBe(false);
    expect(declarations.has('--dark-only')).toBe(false);
    expect(declarations.has('--html-dark-bg')).toBe(false);
    expect(themes.get('bsDark')).toEqual(new Map([
      ['--bs-body-bg', '#212529'],
      ['--bs-body-color', '#dee2e6'],
      ['--dark-only', '1'],
    ]));
    expect(themes.get('dark')).toEqual(new Map([['--html-dark-bg', '#000']]));
  });
});

describe('a selector that is part of a longer name', () => {
  const themes = { dark: '.dark' };

  it("doesn't read an escaped class that starts with the theme's as the theme", () => {
    // Tailwind's `dark:bg-gray-800` utility, as it's written in a stylesheet.
    const css = String.raw`
      .dark\:bg-gray-800 { --tw-bg-opacity: 1; }
      .dark\/50 { --half: 1; }
      .dark { --bg: #000; }
    `;
    const { themes: values, declarations } = parseThemedDeclarations(css, undefined, themes, 'css');
    expect(values.get('dark')).toEqual(new Map([['--bg', '#000']]));
    expect(declarations.size).toBe(0);
  });

  it("doesn't read a class whose name ends with an escaped selector as the theme", () => {
    const css = String.raw`
      .w-1\.dark { --a: 1; }
      .\.dark { --b: 1; }
      .x\#app { --c: 1; }
      .x\:root { --d: 1; }
    `;
    const { themes: values, declarations } = parseThemedDeclarations(css, ['#app'], themes, 'css');
    expect(values.get('dark')).toEqual(new Map());
    expect(declarations.size).toBe(0);
  });

  it('still reads a selector after an escaped backslash', () => {
    // `.x\\` is the class `x\`; the `.dark` after it is a class of its own.
    const css = String.raw`.x\\.dark { --a: 1; }`;
    expect(parseThemedDeclarations(css, undefined, themes, 'css').themes.get('dark')).toEqual(new Map([['--a', '1']]));
  });

  it("doesn't read a longer non-ASCII name as the selector", () => {
    const css = '.darké { --a: 1; } :rooté { --b: 1; } .dark { --c: 1; }';
    const { themes: values, declarations } = parseThemedDeclarations(css, undefined, themes, 'css');
    expect(values.get('dark')).toEqual(new Map([['--c', '1']]));
    expect(declarations.size).toBe(0);
  });

  it("doesn't read a type selector inside a longer name, a class or an id", () => {
    const css = `
      tbody { --a: 1; }
      .body { --b: 1; }
      #body { --c: 1; }
      x-body { --d: 1; }
      %body { --e: 1; }
      .card:body { --f: 1; }
    `;
    expect(parseVarNames(css, ['body'])).toEqual([]);
  });

  it('still reads a type selector on its own, in a compound, a list or after a combinator', () => {
    const css = `
      body { --a: 1; }
      html body { --b: 1; }
      html>body { --c: 1; }
      .x,body { --d: 1; }
      :is(body) { --e: 1; }
      body.home { --f: 1; }
      }body{ --g: 1; }
    `;
    expect(parseVarNames(css, ['body'])).toEqual(['--a', '--b', '--c', '--d', '--e', '--f', '--g']);
  });

  it('still reads a class or an attribute selector compounded onto another', () => {
    const css = 'html.dark { --a: 1; } .app.dark { --b: 1; } &.dark { --c: 1; } *[data-theme="dark"] { --d: 1; }';
    const { themes: values } = parseThemedDeclarations(css, undefined, { dark: '.dark', attr: '[data-theme="dark"]' }, 'css');
    expect([...values.get('dark')!.keys()]).toEqual(['--a', '--b', '--c']);
    expect([...values.get('attr')!.keys()]).toEqual(['--d']);
  });
});

describe('keywords in another case', () => {
  it('reads :ROOT and @THEME as :root and @theme', () => {
    const css = ':ROOT { --a: 1; } :Root { --b: 2; } @THEME { --c: 3; } @Theme inline { --d: 4; } html:ROOT { --e: 5; }';
    expect(parseVarDeclarations(css, undefined, 'css')).toEqual(new Map([['--a', '1'], ['--b', '2'], ['--c', '3'], ['--d', '4'], ['--e', '5']]));
  });

  it('ranks an @THEME declaration as layered, like @theme', () => {
    const css = ':root { --a: plain; } @THEME { --a: layered; --t: 1; }';
    expect(parseVarDeclarations(css, undefined, 'css')).toEqual(new Map([['--a', 'plain'], ['--t', '1']]));
  });

  it('reads a pseudo-class of a configured selector in any case, but not a class, an id or an attribute', () => {
    const themes = { dark: ':root.dark', where: ':where(.contrast)', attr: '[data-theme="dark"]' };
    const css = `
      :ROOT.dark { --a: 1; }
      :root.DARK { --b: 1; }
      :WHERE(.contrast) { --c: 1; }
      :where(.CONTRAST) { --d: 1; }
      [DATA-THEME="dark"] { --e: 1; }
      .Dark { --f: 1; }
    `;
    const { themes: values, declarations } = parseThemedDeclarations(css, ['.dark'], themes, 'css');
    expect(values.get('dark')).toEqual(new Map([['--a', '1']]));
    expect(values.get('where')).toEqual(new Map([['--c', '1']]));
    expect(values.get('attr')).toEqual(new Map());
    // `:root.DARK` is still a :root block — of another class than the theme's.
    expect(declarations).toEqual(new Map([['--b', '1']]));
  });

  it('keeps an escaped colon in a class name as written', () => {
    const css = String.raw`.sm\:DARK { --a: 1; } .sm\:dark { --b: 1; }`;
    expect(parseVarNames(css, [String.raw`.sm\:dark`], 'css')).toEqual(['--b']);
  });

  it('keeps custom property names case-sensitive', () => {
    const css = ':ROOT { --Brand: 1; --brand: 2; } @PROPERTY --Brand { SYNTAX: "<number>"; INHERITS: false; INITIAL-VALUE: 0; }';
    expect([...parseVarDeclarations(css, undefined, 'css').keys()]).toEqual(['--Brand', '--brand']);
    expect([...parsePropertyRules(css, 'css').keys()]).toEqual(['--Brand']);
  });

  it('reads @PROPERTY and its descriptors in any case', () => {
    const css = `
      @PROPERTY --a { SYNTAX: '<color>'; Inherits: false; Initial-Value: red; }
      @Property --b { syntax: "<length>"; INHERITS: true; }
    `;
    expect(parsePropertyRules(css, 'css')).toEqual(new Map([
      ['--a', { syntax: "'<color>'", inherits: 'false', initialValue: 'red' }],
      ['--b', { syntax: '"<length>"', inherits: 'true' }],
    ]));
    expect([...parseDeclaredNames('@PROPERTY --only { syntax: "*"; inherits: false; }', 'css')]).toEqual(['--only']);
  });
});

describe('theme selector spelling', () => {
  const darkTheme = (css: string) => parseThemedDeclarations(css, undefined, { dark: '[data-theme="dark"]' });
  const darkBlock = (selector: string) => darkTheme(`${selector} { --bg: #000; }`);

  it('matches however the stylesheet quotes or spaces an attribute selector', () => {
    for (const selector of [
      '[data-theme="dark"]',
      "[data-theme='dark']",
      '[data-theme=dark]',
      '[data-theme = "dark"]',
      "[data-theme = 'dark']",
      ':root[data-theme="dark"]',
      ":root[data-theme='dark']",
    ]) {
      expect(darkBlock(selector).themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    }
  });

  it('matches spaces around a combinator, written or not', () => {
    for (const selector of ['html > .dark', 'html >.dark', 'html> .dark', 'html>.dark', 'html  >  .dark']) {
      const { themes } = parseThemedDeclarations(`${selector} { --bg: #000; }`, undefined, { dark: 'html > .dark' });
      expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    }
  });

  it('reads an extra selector spelled differently, for the base scan too', () => {
    const css = ":root[data-theme='dark'] { --a: 1; } [data-bs-theme=dark] { --b: 2; }";
    expect(parseVarDeclarations(css, ['[data-theme="dark"]', '[data-bs-theme="dark"]'])).toEqual(new Map([['--a', '1'], ['--b', '2']]));
  });

  it('keeps the theme block out of the base values for every spelling', () => {
    const { declarations, themes } = darkTheme(":root { --bg: #fff; } :root[data-theme='dark'] { --bg: #000; }");
    expect(declarations.get('--bg')).toBe('#fff');
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
  });

  it('does not match a different value, however spelled', () => {
    for (const selector of ['[data-theme="dim"]', "[data-theme='gray']", '[data-theme = dim]', '[data-theme=darker]']) {
      expect(darkBlock(selector).themes.get('dark')?.size).toBe(0);
    }
    expect(darkBlock('[data-scheme="dark"]').themes.get('dark')?.size).toBe(0);
  });

  it('does not match a descendant or a sibling, whatever the spelling', () => {
    expect(darkTheme(':is(.dark, [data-theme="dark"]) .card { --card: 1; }').themes.get('dark')?.size).toBe(0);
    const spaced = parseThemedDeclarations('html > .dark .card { --card: 1; }', undefined, { dark: 'html > .dark' });
    expect(spaced.themes.get('dark')?.size).toBe(0);
    for (const sibling of ['.dark + .card { --a: 1; }', '.dark ~ .card { --b: 2; }']) {
      expect(parseThemedDeclarations(sibling, undefined, { dark: '.dark' }).themes.get('dark')?.size).toBe(0);
    }
  });

  it('keeps reading a target inside :where()/:is()/:host(), not inside :not()', () => {
    expect(darkTheme(":where([data-theme='dark']) { --a: 1; }").themes.get('dark')).toEqual(new Map([['--a', '1']]));
    expect(darkTheme(":is([data-theme='dark'], .x) { --b: 2; }").themes.get('dark')).toEqual(new Map([['--b', '2']]));
    const host = parseThemedDeclarations(":host([data-theme='dark']) { --c: 3; }", [':host'], { dark: '[data-theme="dark"]' });
    expect(host.themes.get('dark')).toEqual(new Map([['--c', '3']]));
    expect(darkTheme(":not([data-theme='dark']) { --d: 4; }").themes.get('dark')?.size).toBe(0);
  });

  it('keeps doc comments and values pointing at the right declaration', () => {
    const css = ":root { --bg: #fff; }\n[data-theme='dark'] { /** Dark page. */ --bg: #000; }";
    const { declarations, themes, docs } = darkTheme(css);
    expect(declarations.get('--bg')).toBe('#fff');
    expect(themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    expect(docs.get('--bg')).toEqual({ description: 'Dark page.' });
  });

  it('covers the real-world patterns: Bootstrap, MUI, Tailwind, html.dark', () => {
    const css = `
      :root { --body-bg: #fff; }
      [data-bs-theme=dark] { --body-bg: #212529; }
      [data-mui-color-scheme='dark'] { --body-bg: #111; }
      .dark { --tailwind-bg: #000; }
      html.dark { --html-bg: #000; }
    `;
    const { declarations, themes } = parseThemedDeclarations(css, undefined, {
      bootstrap: '[data-bs-theme="dark"]',
      mui: '[data-mui-color-scheme="dark"]',
      tailwind: '.dark',
      htmlDark: 'html.dark',
    });
    expect(declarations.get('--body-bg')).toBe('#fff');
    expect(themes.get('bootstrap')).toEqual(new Map([['--body-bg', '#212529']]));
    expect(themes.get('mui')).toEqual(new Map([['--body-bg', '#111']]));
    // html.dark is the .dark subject too, so its value counts for both themes.
    expect(themes.get('tailwind')).toEqual(new Map([['--tailwind-bg', '#000'], ['--html-bg', '#000']]));
    expect(themes.get('htmlDark')).toEqual(new Map([['--html-bg', '#000']]));
  });

  it('keeps a namespace in the attribute name, in every spelling', () => {
    const nsBlock = (selector: string) => parseThemedDeclarations(`${selector} { --ns: 1; }`, undefined, { ns: '[ns|attr="x"]' });
    for (const selector of ['[ns|attr="x"]', "[ns|attr='x']", '[ns|attr=x]', '[ns|attr = "x"]']) {
      expect(nsBlock(selector).themes.get('ns')).toEqual(new Map([['--ns', '1']]));
    }
    expect(nsBlock('[ns|other="x"]').themes.get('ns')?.size).toBe(0);
  });

  it('keeps the |= operator working, in every spelling', () => {
    const langBlock = (css: string) => parseThemedDeclarations(css, undefined, { en: '[lang|="en"]' });
    for (const css of ['[lang|="en"] { --l: 1; }', "[lang|='en'] { --l: 1; }", '[lang|=en] { --l: 1; }', '[lang|= en] { --l: 1; }']) {
      expect(langBlock(css).themes.get('en')).toEqual(new Map([['--l', '1']]));
    }
    expect(langBlock('[lang|="en-US"] { --l: 1; }').themes.get('en')?.size).toBe(0);
  });

  it('matches attribute flags case-insensitively, values case-sensitively', () => {
    const flagTheme = (css: string) => parseThemedDeclarations(css, undefined, { dark: '[data-theme="dark" i]' });
    for (const css of ['[data-theme="dark" I] { --a: 1; }', '[data-theme="dark" i] { --a: 1; }']) {
      expect(flagTheme(css).themes.get('dark')).toEqual(new Map([['--a', '1']]));
    }
    const sFlag = parseThemedDeclarations('[data-x="a" S] { --b: 2; }', undefined, { x: '[data-x="a" s]' });
    expect(sFlag.themes.get('x')).toEqual(new Map([['--b', '2']]));
    // The value stays case-sensitive: the pattern doesn't fold case for it.
    expect(flagTheme("[data-theme='DARK' i] { --a: 1; }").themes.get('dark')?.size).toBe(0);
    // A flag the config has and the stylesheet doesn't is a different selector.
    expect(flagTheme('[data-theme="dark"] { --a: 1; }').themes.get('dark')?.size).toBe(0);
  });
});

describe('theme selector spelling inside a pseudo-class', () => {
  const wrapped = (pseudo: string, attribute: string) => `${pseudo}(${attribute})`;

  it.each([':is', ':where', ':host', ':not'])('matches every spelling of the attribute inside %s()', (pseudo) => {
    const themed = (selector: string) => parseThemedDeclarations(`${selector} { --bg: #000; }`, undefined, { dark: wrapped(pseudo, '[data-theme="dark"]') });
    for (const attribute of ['[data-theme="dark"]', "[data-theme='dark']", '[data-theme=dark]', '[data-theme = "dark"]', '[data-theme = \'dark\']']) {
      expect(themed(wrapped(pseudo, attribute)).themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    }
    // Padding inside the parens, and around the commas of a list, is optional.
    expect(themed(wrapped(pseudo, ' [data-theme="dark"] ')).themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
    const list = parseThemedDeclarations(`${wrapped(pseudo, ' [data-theme="dark"] , .x ')} { --bg: #000; }`, undefined, { dark: wrapped(pseudo, '[data-theme="dark"], .x') });
    expect(list.themes.get('dark')).toEqual(new Map([['--bg', '#000']]));
  });

  it('still rejects a descendant after the closing paren, whatever the spelling', () => {
    const { themes } = parseThemedDeclarations(":is([data-theme='dark']) .card { --card: 1; }", undefined, { dark: ':is([data-theme="dark"])' });
    expect(themes.get('dark')?.size).toBe(0);
    const sibling = parseThemedDeclarations(':where([data-theme="dark"]) + .card { --card: 1; }', undefined, { dark: ':where([data-theme="dark"])' });
    expect(sibling.themes.get('dark')?.size).toBe(0);
  });

  it('does not match a different value or name inside the parens', () => {
    const themed = (css: string) => parseThemedDeclarations(css, undefined, { dark: ':is([data-theme="dark"])' });
    expect(themed(":is([data-theme='dim']) { --bg: #000; }").themes.get('dark')?.size).toBe(0);
    expect(themed(":is([data-scheme='dark']) { --bg: #000; }").themes.get('dark')?.size).toBe(0);
  });

  it('keeps a bare-attribute theme out of a :not() wrapper, and a .dark theme out of a :is() list descendant', () => {
    expect(parseThemedDeclarations(":not([data-theme='dark']) { --a: 1; }", undefined, { dark: '[data-theme="dark"]' }).themes.get('dark')?.size).toBe(0);
    expect(parseThemedDeclarations(':is(.dark, [data-theme="dark"]) .card { --b: 2; }', undefined, { dark: '.dark' }).themes.get('dark')?.size).toBe(0);
    // The wrapper itself is the subject when the config is the wrapper.
    const notConfig = parseThemedDeclarations(":not([data-theme='dark']) { --c: 3; }", undefined, { dark: ':not([data-theme="dark"])' });
    expect(notConfig.themes.get('dark')).toEqual(new Map([['--c', '3']]));
  });
});

describe('doc comments (parseThemedDeclarations)', () => {
  const css = `
    /* Colors — a section header, not a doc comment */
    :root {
      /** Primary brand color. */
      --color-primary: #3b82f6;
      /**
       * Old link color.
       * Kept for v1 consumers.
       * @deprecated use --color-primary
       */
      --color-link: blue;
      --a: 1px /* inline */ solid; /** Doc for b. */ --b: 2;
      /** @deprecated */
      --c: 3;
      /** Not attached — a declaration sits in between. */
      --d: 4;
      --e: 5;
      /**/ --f: 6;
    }
    [data-theme="dark"] { /** Dark-only glow. */ --glow: 2px; /** Theme doc, base wins. */ --color-primary: #000; }
  `;
  const { docs, declarations } = parseThemedDeclarations(css, undefined, { dark: '[data-theme="dark"]' });

  it('reads a /** */ comment directly before a declaration as its description', () => {
    expect(docs.get('--color-primary')).toEqual({ description: 'Primary brand color.' });
    expect(docs.get('--b')).toEqual({ description: 'Doc for b.' });
  });

  it('reads multi-line descriptions and @deprecated reasons, dropping * gutters', () => {
    expect(docs.get('--color-link')).toEqual({ description: 'Old link color.\nKept for v1 consumers.', deprecated: 'use --color-primary' });
    expect(docs.get('--c')).toEqual({ deprecated: true });
  });

  it('ignores plain comments, empty /**/ and comments not directly before the declaration', () => {
    expect(docs.has('--d')).toBe(true);
    expect(docs.has('--e')).toBe(false);
    expect(docs.has('--f')).toBe(false);
    expect([...docs.keys()]).not.toContain('--a');
  });

  it('falls back to a theme block doc, preferring the base one', () => {
    expect(docs.get('--glow')).toEqual({ description: 'Dark-only glow.' });
    expect(docs.get('--color-primary')?.description).toBe('Primary brand color.');
  });

  it('leaves declared values unchanged', () => {
    expect(declarations.get('--a')).toBe(parseVarDeclarations(css).get('--a'));
    expect(declarations.get('--color-link')).toBe('blue');
  });

  it('finds doc comments inside an @media theme block', () => {
    const media = '@media (prefers-color-scheme: dark) { :root { /** In media. */ --m: 1; } }';
    expect(parseThemedDeclarations(media, undefined, { dark: '@media (prefers-color-scheme: dark)' }).docs.get('--m'))
      .toEqual({ description: 'In media.' });
  });

  it('still attaches a doc comment when other comments become spaces', () => {
    const result = parseThemedDeclarations(':root { /* plain */ /** Doc. */ --x: 1; }', undefined, {});
    expect(result.docs.get('--x')).toEqual({ description: 'Doc.' });
  });

  it('is not fooled by /* inside a string or an earlier comment', () => {
    const tricky = ":root { --s: '/* not a comment */'; /* see a/*b */ /** Real doc. */ --t: 1; }";
    const result = parseThemedDeclarations(tricky, undefined, {});
    expect(result.docs.get('--t')).toEqual({ description: 'Real doc.' });
    expect(result.declarations.get('--s')).toBe("'/* not a comment */'");
  });
});

describe('parseVarReferences', () => {
  it('finds references with their line, column and fallback flag', () => {
    const css = '.a {\n  color: var(--color-primary);\n  margin: var( --gap , 4px) var(--x,var(--y));\n}';
    expect(parseVarReferences(css)).toEqual([
      { name: '--color-primary', hasFallback: false, line: 2, column: 10 },
      { name: '--gap', hasFallback: true, line: 3, column: 11 },
      { name: '--x', hasFallback: true, line: 3, column: 29 },
      { name: '--y', hasFallback: false, line: 3, column: 37 },
    ]);
  });

  it('skips references inside comments and strings, keeping original positions', () => {
    const css = "/* var(--in-comment) */\n.a { content: 'var(--in-string)'; /* x */ color: VAR(--real); }";
    expect(parseVarReferences(css)).toEqual([{ name: '--real', hasFallback: false, line: 2, column: 50 }]);
  });

  it('ignores SCSS/Less interpolated names', () => {
    expect(parseVarReferences('.a { color: var(--#{$name}); b: var(--@{name}); }')).toEqual([]);
  });

  it('ignores a name with an interpolated part, rather than reporting its static prefix', () => {
    const css = '.a { color: var(--color-#{$name}); b: var(--size-@{n}, 4px); c: var(--#{$a}-end); d: var(--ok); }';
    expect(parseVarReferences(css).map((ref) => ref.name)).toEqual(['--ok']);
  });
});

describe('parseDeclaredNames', () => {
  it('collects declarations in any block plus @property names', () => {
    const css = ':root { --a: 1; } .card { --b: var(--a); } @property --c { syntax: "<color>"; inherits: false; initial-value: red; } @media (x) { .d { --e:2 } }';
    expect([...parseDeclaredNames(css)].sort()).toEqual(['--a', '--b', '--c', '--e']);
  });

  it('ignores names inside comments and strings', () => {
    expect([...parseDeclaredNames(":root { /* --a: 1; */ content: '--b: 2'; --c: 3; }")]).toEqual(['--c']);
  });

  it('ignores a selector with -- before a pseudo-class', () => {
    const css = '.card { --a: 1; &--active:hover { --b: 2 } } .btn--primary:focus { color: red } .x { @apply [--c:3]; }';
    expect([...parseDeclaredNames(css)].sort()).toEqual(['--a', '--b', '--c']);
  });
});

describe('a nested selector with -- before a pseudo-class', () => {
  it('is not read as a declaration, with & or a full selector', () => {
    const css = `.card {
      --gap: 4px;
      &--active:hover { color: red; }
      .btn--primary:focus { --inner: 1 }
      &--wide : not(.x) { --wide: 2; }
      --last: 3
    }`;
    expect([...parseVarDeclarations(css, ['.card'])]).toEqual([
      ['--gap', '4px'],
      ['--inner', '1'],
      ['--wide', '2'],
      ['--last', '3'],
    ]);
  });

  it('is not read as a declaration inside :root and theme blocks', () => {
    const css = ':root { --a: 1; .btn--primary:hover { color: red } } .dark { --b: 2; .btn--primary:hover { --nested: 3 } }';
    const { declarations, themes } = parseThemedDeclarations(css, undefined, { dark: '.dark' });
    expect([...declarations]).toEqual([['--a', '1']]);
    // The name in the nested rule is kept as a fallback (see the nested-theme tests).
    expect([...themes.get('dark')!]).toEqual([['--b', '2'], ['--nested', '3']]);
  });

  it('still reads declarations with no ; or whitespace around them', () => {
    expect(parseVarNames(':root{--a:1;--b:2}:root{ .x{}--c:3 }')).toEqual(['--a', '--b', '--c']);
  });
});

describe('parsePropertyRules', () => {
  it('parses syntax, inherits, and initial-value descriptors', () => {
    const css = `@property --color-primary {
      syntax: '<color>';
      inherits: false;
      initial-value: #3b82f6;
    }`;
    const rule = parsePropertyRules(css).get('--color-primary');
    expect(rule?.syntax).toBe("'<color>'");
    expect(rule?.inherits).toBe('false');
    expect(rule?.initialValue).toBe('#3b82f6');
  });

  it('parses an enum-like custom-ident syntax', () => {
    const css = `@property --theme-mode { syntax: "light | dark | system"; inherits: true; initial-value: light; }`;
    expect(parsePropertyRules(css).get('--theme-mode')?.syntax).toBe('"light | dark | system"');
  });

  it('returns an empty map when there are no @property rules', () => {
    const css = `:root { --color-primary: red; }`;
    expect(parsePropertyRules(css).size).toBe(0);
  });

  it('ignores a rule with no recognized descriptors', () => {
    const css = `@property --color-primary { /* empty */ }`;
    expect(parsePropertyRules(css).has('--color-primary')).toBe(false);
  });

  it('keeps only the last rule when the same property is registered twice', () => {
    const css = `
      @property --color-primary { syntax: '<color>'; }
      @property --color-primary { syntax: '<length>'; }
    `;
    expect(parsePropertyRules(css).get('--color-primary')?.syntax).toBe("'<length>'");
  });

  it('strips comments before parsing', () => {
    const css = `@property --color-primary {
      /* a comment */
      syntax: '<color>'; // trailing comment
    }`;
    expect(parsePropertyRules(css).get('--color-primary')?.syntax).toBe("'<color>'");
  });

  it('does not confuse a descriptor name that is a substring of a longer token', () => {
    const css = `@property --x { syntax: '<color>'; -my-inherits: true; }`;
    expect(parsePropertyRules(css).get('--x')?.inherits).toBeUndefined();
  });
});

describe('parseSourceVarReferences', () => {
  const names = (text: string) => parseSourceVarReferences(text).map((ref) => ref.name);

  it('finds var() references inside strings, template literals and class names', () => {
    expect(names(`<div style={{ color: 'var(--a)', margin: \`var(--b)\` }} className="bg-[var(--c)]" />`)).toEqual(['--a', '--b', '--c']);
  });

  it('finds the Tailwind v4 shorthand, with or without a type hint', () => {
    expect(names('<p class="bg-(--brand) hover:text-(length:--size)">')).toEqual(['--brand', '--size']);
  });

  it("doesn't mistake a decrement for the shorthand", () => {
    expect(names('const y = a -(--i); const z = f(--j);')).toEqual([]);
  });

  it('ignores a name built with a template expression or a concatenation', () => {
    const text = "const a = `var(--color-${name})`; const b = 'var(--size-' + n + ')'; const c = `bg-(--color-${x})`; const d = `var(--gap-${n}, 4px) var(--ok)`;";
    expect(names(text)).toEqual(['--ok']);
  });

  it('flags fallbacks and reports 1-based positions', () => {
    expect(parseSourceVarReferences("const a = 1;\nconst s = { gap: 'var( --gap , 4px)' };")).toEqual([
      { name: '--gap', hasFallback: true, line: 2, column: 19 },
    ]);
  });
});

describe('parseSourceDeclaredNames', () => {
  it('finds object keys, style attributes, setProperty calls and Tailwind arbitrary properties', () => {
    const text = `const s = { '--a': 1, "--b": 2 };
<div style="--c: 4px; color: var(--x)" class="[--d:4px]" />
el.style.setProperty('--e', '1px');`;
    expect([...parseSourceDeclaredNames(text)].sort()).toEqual(['--a', '--b', '--c', '--d', '--e']);
  });

  it("doesn't count a reference as a declaration", () => {
    expect([...parseSourceDeclaredNames("const s = { color: 'var(--x)', gap: 'var(--y, 1px)' };")]).toEqual([]);
  });
});

describe('blocks and declarations inside a string or url()', () => {
  const css = `
    :root { --real: 1; }
    .a { content: ":root { --in-string: 1; }"; }
    .b { content: '@theme { --in-single: 1; }'; }
    .c { background: url(:root{--in-url:1}); }
    .d { background: url(data:image/svg+xml,<style>:root { --in-data-url: 1 }</style>); }
    .e { content: "[data-theme=\\"dark\\"] { --in-theme-string: 1; }"; }
    .f { content: "@media (prefers-color-scheme: dark) { :root { --in-media-string: 1; } }"; }
    .g { content: "@property --in-property-string { syntax: '*'; inherits: false }"; }
    :root { --after: 2; background: url(x.png?{--in-own-url:1}); --last: 3; }
  `;

  it('are not read as base declarations', () => {
    expect(parseVarDeclarations(css)).toEqual(new Map([['--real', '1'], ['--after', '2'], ['--last', '3']]));
    expect(parseVarNames(css, ['.x'])).toEqual(['--real', '--after', '--last']);
  });

  it('are not read as theme values or @property rules', () => {
    const parsed = parseThemedDeclarations(css, undefined, {
      dark: '[data-theme="dark"]',
      os: '@media (prefers-color-scheme: dark)',
    });
    expect(parsed.themes).toEqual(new Map([['dark', new Map()], ['os', new Map()]]));
    expect(parsePropertyRules(css)).toEqual(new Map());
  });

  it('still reads a quoted selector, a quoted @media prelude and string or url() values', () => {
    const themed = `
      :root { --icon: url(data:image/svg+xml;utf8,<svg/>); --quote: "{"; --bg: white; }
      [data-theme="dark"] { --bg: black; }
      [data-theme="dusk"] { --bg: gray; }
      @media (min-width: 40rem) and (prefers-color-scheme: dark) { :root { --bg: navy; } }
    `;
    const parsed = parseThemedDeclarations(themed, undefined, {
      dark: '[data-theme="dark"]',
      wide: '@media (min-width: 40rem) and (prefers-color-scheme: dark)',
    });
    expect(parsed.declarations).toEqual(new Map([
      ['--icon', 'url(data:image/svg+xml;utf8,<svg/>)'], ['--quote', '"{"'], ['--bg', 'white'],
    ]));
    expect(parsed.themes.get('dark')).toEqual(new Map([['--bg', 'black']]));
    expect(parsed.themes.get('wide')).toEqual(new Map([['--bg', 'navy']]));
  });
});

describe('a brace inside an unquoted url()', () => {
  it("doesn't end the value at a } inside url()", () => {
    const css = ':root { --a: url(foo}bar.png); --b: 2; } :root { --c: URL( x{y}z ) no-repeat; }';
    expect(parseVarDeclarations(css, undefined, 'css')).toEqual(new Map([
      ['--a', 'url(foo}bar.png)'],
      ['--b', '2'],
      ['--c', 'URL( x{y}z ) no-repeat'],
    ]));
  });

  it('reads the theme and the rules nested after such a value', () => {
    const css = '.dark { --img: url(a}b.svg); &:hover { --nested: 1; } --after: 1; }';
    const { themes, declarations } = parseThemedDeclarations(css, undefined, { dark: '.dark' }, 'css');
    expect(themes.get('dark')).toEqual(new Map([['--img', 'url(a}b.svg)'], ['--nested', '1'], ['--after', '1']]));
    expect(declarations.size).toBe(0);
  });

  it('still ends a value at the } of its block around a quoted or a closed url()', () => {
    expect(parseVarDeclarations(':root { --a: url("x}y") } .b { --c: d }', undefined, 'css')).toEqual(new Map([['--a', 'url("x}y")']]));
    expect(parseVarDeclarations(":root { --a: url( 'x)}y' ) } .b { --c: d }", undefined, 'css')).toEqual(new Map([['--a', "url( 'x)}y' )"]]));
    expect(parseVarDeclarations(':root { --a: url(x.png) } :root { --b: 1 }', undefined, 'css')).toEqual(new Map([['--a', 'url(x.png)'], ['--b', '1']]));
    expect(parseVarDeclarations(':root { --a: image-set(url(x.png) 1x, url(y}.png) 2x) } :root { --b: 1 }', undefined, 'css'))
      .toEqual(new Map([['--a', 'image-set(url(x.png) 1x, url(y}.png) 2x)'], ['--b', '1']]));
  });

  it('reads a url() that is never closed as before', () => {
    expect(parseVarDeclarations(':root { --a: url(x } :root { --b: 1; }', undefined, 'css')).toEqual(new Map([['--a', 'url(x']]));
  });

  // A regression guard: looking for the `)` of every unclosed `url(` scans the
  // rest of the text each time — over a minute for this input, a few ms with
  // one search.
  it('reads repeated unclosed url( in linear time', () => {
    const css = `:root { --a: ${'url(x '.repeat(60000)}`;
    const start = performance.now();
    const declarations = parseVarDeclarations(css, undefined, 'css');
    const elapsed = performance.now() - start;
    expect([...declarations.keys()]).toEqual(['--a']);
    expect(elapsed).toBeLessThan(2500);
  }, 60_000);

  it("reads @property's initial-value past a } inside url()", () => {
    const css = '@property --img { syntax: "<url>"; inherits: false; initial-value: url(a}b.png); }';
    expect(parsePropertyRules(css, 'css').get('--img')).toEqual({ syntax: '"<url>"', inherits: 'false', initialValue: 'url(a}b.png)' });
  });
});

describe('non-ASCII and escaped names', () => {
  const css = `
    :root {
      --café: brown;
      --цвет-фона: red;
      --🎨: var(--café);
      --\\31 0: ten;
      --caf\\e9 -au-lait: beige;
      --a\\:b: skipped;
      --ok: 1;
    }
    [data-theme="dark"] { --café: black; --x\\.y: skipped; }
    @property --🎨 { syntax: '<color>'; inherits: true; initial-value: red; }
  `;

  it('reads non-ASCII names, and escaped ones that stand for a plain name', () => {
    expect(parseVarDeclarations(css)).toEqual(new Map([
      ['--café', 'brown'], ['--цвет-фона', 'red'], ['--🎨', 'var(--café)'], ['--10', 'ten'], ['--café-au-lait', 'beige'], ['--ok', '1'],
    ]));
    expect([...parsePropertyRules(css).keys()]).toEqual(['--🎨']);
  });

  it('reports the names that need an escape as skipped, as written', () => {
    const parsed = parseThemedDeclarations(css, undefined, { dark: '[data-theme="dark"]' });
    expect(parsed.skipped.sort()).toEqual(['--a\\:b', '--x\\.y']);
    expect(parsed.themes.get('dark')).toEqual(new Map([['--café', 'black']]));
    expect(parseThemedDeclarations(':root { --a: 1; }', undefined, {}).skipped).toEqual([]);
  });

  it('finds their references and declarations for --lint-refs', () => {
    expect(parseVarReferences('.a { color: var(--café) var(--цвет, red); }').map((ref) => [ref.name, ref.hasFallback])).toEqual([
      ['--café', false], ['--цвет', true],
    ]);
    expect([...parseDeclaredNames('.a { --café: 1; --\\31 0: 2; }')]).toEqual(['--café', '--10']);
    expect(parseSourceVarReferences("const a = 'var(--café)'; const b = 'bg-(--🎨)';").map((ref) => ref.name)).toEqual(['--café', '--🎨']);
    expect([...parseSourceDeclaredNames("el.style.setProperty('--café', x); const s = { '--🎨': 1 };")].sort()).toEqual(['--café', '--🎨']);
  });
});

describe('unclosed block comments', () => {
  it('keeps the text after an unclosed /*, still reading a block that follows it', () => {
    const css = `${'/*x'.repeat(3)}:root{--x:1}`;
    expect(parseVarDeclarations(css).get('--x')).toBe('1');
    expect(parseVarNames(css)).toEqual(['--x']);
  });

  it('still strips // line comments after an unclosed /* in SCSS', () => {
    // SCSS: the line comment becomes a space, as before. Plain CSS: `//` is
    // part of the value, so it stays.
    expect(parseVarDeclarations(':root{--x:1/*\n// c\n}').get('--x')).toBe('1/*');
    expect(parseVarDeclarations(':root{--x:1/*\n// c\n}', undefined, 'css').get('--x')).toBe('1/* // c');
  });

  it('still strips closed comments and leaves strings and url() alone next to an unclosed one', () => {
    const css = ':root { --a: 1; /* a */ --b: 2; --u: url(http://x/a/*b); --s: "/* not */"; --z: 3; /* unclosed';
    expect(parseVarDeclarations(css)).toEqual(new Map([
      ['--a', '1'],
      ['--b', '2'],
      ['--u', 'url(http://x/a/*b)'],
      ['--s', '"/* not */"'],
      ['--z', '3'],
    ]));
  });

  // A regression guard, not a benchmark: searching for the closing `*/` from
  // every later `/*` took ~8 s on these inputs, the linear scan a few ms, so
  // even a slow CI runner stays well under the bound while a regression trips it.
  it('scans repeated unclosed /* in linear time', () => {
    const start = performance.now();
    expect(parseVarDeclarations(`${'/*x'.repeat(40_000)}:root{--a:1}`).get('--a')).toBe('1');
    expect(parseVarDeclarations(`${'/*x'.repeat(50_000)}:root{--b:2}`).get('--b')).toBe('2');
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(2_500);
  }, 30_000);
});

describe('large input', () => {
  // A scan that looks back at what it has kept, or searches a line from the
  // end for every reference, is quadratic: tens of seconds for this input.
  it('is read in linear time', () => {
    const rules = Array.from({ length: 20000 }, (_, i) => `/* ${i} */ .r${i} { margin: calc(var(--v${i}) * 2); content: "x${i}"; }`);
    const css = `:root {\n${Array.from({ length: 20000 }, (_, i) => `  /** Doc ${i} */\n  --v${i}: calc(${i}px + 1px);`).join('\n')}\n}\n${rules.join('\n')}\n`;
    const start = performance.now();
    const parsed = parseThemedDeclarations(css, undefined, {});
    const refs = parseVarReferences(css);
    const elapsed = performance.now() - start;

    expect(parsed.declarations.size).toBe(20000);
    expect(parsed.docs.get('--v19999')).toEqual({ description: 'Doc 19999' });
    expect(refs).toHaveLength(20000);
    expect(refs[19999]).toMatchObject({ name: '--v19999', line: 60002, column: 36 });
    expect(elapsed).toBeLessThan(5000);
  }, 60_000);

  // A regression guard, not a benchmark: trying every `@media`, nested or
  // theme range for every declaration takes ~30 s on this input, a binary
  // search over them ~0.5 s.
  it('reads thousands of conditional, nested and theme blocks in linear time', () => {
    const count = 20000;
    const each = (line: (i: number) => string): string => Array.from({ length: count }, (_, i) => line(i)).join('\n');
    const css = [
      `:root {\n${each((i) => `  --a${i}: ${i};\n  &:hover { --n${i}: ${i}; }`)}\n}`,
      each((i) => `@media (min-width: ${i}px) { :root { --m${i}: ${i}; } }`),
      each((i) => `.dark { --a${i}: 0; }`),
    ].join('\n');
    const start = performance.now();
    const parsed = parseThemedDeclarations(css, undefined, { dark: '.dark' }, 'css');
    const elapsed = performance.now() - start;

    expect(parsed.declarations.size).toBe(count * 3);
    expect(parsed.declarations.get('--a19999')).toBe('19999');
    expect(parsed.conditional.size).toBe(count * 2);
    expect(parsed.conditional.has('--n19999')).toBe(true);
    expect(parsed.conditional.has('--m0')).toBe(true);
    expect(parsed.conditional.has('--a0')).toBe(false);
    expect(parsed.themes.get('dark')!.size).toBe(count);
    expect(elapsed).toBeLessThan(3000);
  }, 120_000);

  it('tells a conditional declaration from the plain ones around nested and adjacent rules', () => {
    const css = `
      :root { --before: 1; }
      @media (min-width: 1px) {
        @supports (color: red) { :root { --inner: 1; } }
        :root { --outer: 1; }
      }
      :root { --between: 1; }
      @container (min-width: 1px) { :root { --contained: 1; } }
      @layer base { :root { --layered: 1; } }
      :root { --after: 1; & > * { --nested: 1; } --own: 1; }
    `;
    const parsed = parseThemedDeclarations(css, undefined, {}, 'css');
    expect([...parsed.conditional].sort()).toEqual(['--contained', '--inner', '--nested', '--outer']);
    expect([...parsed.declarations.keys()].sort()).toEqual([
      '--after', '--before', '--between', '--contained', '--inner', '--layered', '--nested', '--outer', '--own',
    ]);
  });

  it('maps a position after many comments and strings back to its line and column', () => {
    const css = '/* a */ .a { color: var(--x); }\n// line comment\n.b { content: "/* not */"; /* c */ color: var(--y, red); }\r\n\r\n.c{color:var(--z)}';
    expect(parseVarReferences(css).map((ref) => [ref.name, ref.line, ref.column])).toEqual([['--x', 1, 21], ['--y', 3, 43], ['--z', 5, 10]]);
  });
});

describe('the default value among several declarations', () => {
  it('is the last one in source order, whichever selector its block has', () => {
    expect(parseVarDeclarations(':root { --a: 1; } .dark { --a: 2; } :root { --a: 3; }', ['.dark'])).toEqual(new Map([['--a', '3']]));
    expect(parseVarDeclarations('.dark { --a: 2; } :root { --a: 1; }', ['.dark'])).toEqual(new Map([['--a', '1']]));
    expect(parseVarDeclarations(':root { --a: 1; } .dark { --a: 2; }', ['.dark'])).toEqual(new Map([['--a', '2']]));
    expect(parseVarDeclarations(':root { --a: 1; --a: 2; } :root { --b: 1; } :root { --b: 2; }')).toEqual(new Map([['--a', '2'], ['--b', '2']]));
  });

  it('walks a block found by two selectors once', () => {
    const css = ':root, .dark { --a: 1; } .dark:root { --b: 2; }';
    expect(parseVarNames(css, ['.dark'])).toEqual(['--a', '--b']);
    expect(parseThemedDeclarations(css, ['.dark'], {}).declarations).toEqual(new Map([['--a', '1'], ['--b', '2']]));
  });

  it('is an unlayered one over one in @layer or @theme, wherever it is written', () => {
    const css = `
      :root { --a: plain; --b: plain; }
      @layer base { :root { --a: layered; --c: layered; } }
      @theme { --b: theme; --d: theme; }
      @layer a { @layer b { :root { --c: nested-layer; } } }
      :root { --d: plain; }
    `;
    const parsed = parseThemedDeclarations(css, undefined, {});
    expect(parsed.declarations).toEqual(new Map([['--a', 'plain'], ['--b', 'plain'], ['--c', 'nested-layer'], ['--d', 'plain']]));
    expect(parsed.conditional).toEqual(new Set());
    expect(parseVarDeclarations('@layer a, b;\n:root { --a: 1; }\n:root { --a: 2; }')).toEqual(new Map([['--a', '2']]));
  });

  it('is an !important one over the others', () => {
    const css = ':root { --a: 1 !important; --b: 1!important; } :root { --a: 2; --b: 2 ! IMPORTANT; --c: 3 !important; } :root { --c: 4; }';
    expect(parseVarDeclarations(css)).toEqual(new Map([['--a', '1'], ['--b', '2'], ['--c', '3']]));
  });

  it('is a layered one over a conditional one, and a conditional !important is still conditional', () => {
    const css = `
      @media (min-width: 40rem) { :root { --a: wide !important; } }
      @layer base { :root { --a: layered; } }
      @media print { :root { --a: print; } }
    `;
    expect(parseVarDeclarations(css)).toEqual(new Map([['--a', 'layered']]));
  });
});

describe('conditional declarations', () => {
  it('keeps the unconditional value over one in an @scope rule', () => {
    const css = `
      :root { --bg: white; --gap: 4px; }
      @scope (.card) to (.content) { :root { --bg: black; --card-only: 1; } }
      @SCOPE { :root { --gap: 8px; } }
      @scoped { :root { --bg: other; } }
    `;
    const parsed = parseThemedDeclarations(css, undefined, {}, 'css');
    expect(parsed.declarations).toEqual(new Map([['--bg', 'other'], ['--gap', '4px'], ['--card-only', '1']]));
    expect([...parsed.conditional]).toEqual(['--card-only']);
    expect(parseVarDeclarations(css.replace('@scoped', '@scope'), undefined, 'css').get('--bg')).toBe('white');
  });

  it('keeps the unconditional value over one in an @media, @supports or @container rule', () => {
    const css = `
      @supports (color: oklch(0 0 0)) { :root { --bg: oklch(1 0 0); } }
      :root { --bg: white; }
      @media (prefers-color-scheme: dark) { :root { --bg: black; } }
      @container (min-width: 40rem) { :root { --bg: gray; } }
    `;
    expect(parseVarDeclarations(css)).toEqual(new Map([['--bg', 'white']]));
  });

  it('keeps the unconditional value over one in an @starting-style rule', () => {
    const css = `
      :root { --opacity: 1; --scale: 1; @starting-style { --scale: 0.9; } }
      @starting-style { :root { --opacity: 0; --offset: 8px; } }
    `;
    const parsed = parseThemedDeclarations(css, undefined, {});
    expect(parsed.declarations).toEqual(new Map([['--opacity', '1'], ['--scale', '1'], ['--offset', '8px']]));
    expect(parsed.conditional).toEqual(new Set(['--offset']));
  });

  it('keeps the unconditional value over one in a nested rule', () => {
    const css = `:root {
      --bg: white;
      --gap: 4px;
      @media (prefers-color-scheme: dark) { --bg: black; }
      .compact & { --gap: 2px; }
    }`;
    expect(parseVarDeclarations(css)).toEqual(new Map([['--bg', 'white'], ['--gap', '4px']]));
  });

  it('uses the conditional value when there is no other, the last one winning', () => {
    const css = `
      :root { @media (min-width: 40rem) { --cols: 2; } }
      @media (min-width: 80rem) { :root { --cols: 4; } }
    `;
    const parsed = parseThemedDeclarations(css, undefined, {});
    expect(parsed.declarations).toEqual(new Map([['--cols', '4']]));
    expect(parsed.conditional).toEqual(new Set(['--cols']));
  });

  it('does not treat @layer, or a brace in a value, as a condition', () => {
    const css = `
      :root { --a: 1; --json: { "a": 1 }; --b: 1; background: url(data:image/png;base64,AAA=); --c: 1; }
      @layer theme { :root { --a: 2; } }
      :root { --b: 2; --c: 2; }
    `;
    const parsed = parseThemedDeclarations(css, undefined, {});
    // The layered --a isn't conditional, but it doesn't replace the unlayered one either.
    expect(parsed.declarations).toEqual(new Map([['--a', '1'], ['--json', '{ "a": 1 }'], ['--b', '2'], ['--c', '2']]));
    expect(parsed.conditional).toEqual(new Set());
  });

  it('reads a theme @media rule nested in a base block', () => {
    const css = `:root {
      --bg: white;
      @media (prefers-color-scheme: dark) {
        --bg: black;
        .card & { --bg: gray; }
      }
    }`;
    const parsed = parseThemedDeclarations(css, undefined, { dark: '@media (prefers-color-scheme: dark)' });
    expect(parsed.declarations).toEqual(new Map([['--bg', 'white']]));
    expect(parsed.themes.get('dark')).toEqual(new Map([['--bg', 'black']]));
  });

  it('keeps a theme selector nested in a base block out of the default value', () => {
    const css = `:root { &[data-theme="dark"] { --bg: black; --ink: white; } --bg: white; }`;
    const parsed = parseThemedDeclarations(css, undefined, { dark: '[data-theme="dark"]' });
    expect(parsed.declarations).toEqual(new Map([['--bg', 'white']]));
    expect(parsed.themes.get('dark')).toEqual(new Map([['--bg', 'black'], ['--ink', 'white']]));
  });

  it('takes the doc comment of the declaration whose value is kept', () => {
    const css = `:root {
      /** Page background */
      --bg: white;
      @media print { /** Paper */ --bg: none; }
    }`;
    expect(parseThemedDeclarations(css, undefined, {}).docs).toEqual(new Map([['--bg', { description: 'Page background' }]]));
  });
});

describe('a value written over several lines', () => {
  it('is joined into one line', () => {
    const css = `:root {
      --font-sans: "Inter",
          system-ui,
          sans-serif;
      --shadow:
        0 1px 2px rgb(0 0 0 / 0.1),
        0 4px 8px rgb(0 0 0 / 0.2);
      --grid: [full-start] 1fr\r\n        [full-end];
    }`;
    expect(parseVarDeclarations(css)).toEqual(new Map([
      ['--font-sans', '"Inter", system-ui, sans-serif'],
      ['--shadow', '0 1px 2px rgb(0 0 0 / 0.1), 0 4px 8px rgb(0 0 0 / 0.2)'],
      ['--grid', '[full-start] 1fr [full-end]'],
    ]));
  });

  it('keeps other whitespace, and quoted content, as written', () => {
    const css = `:root { --a: 1px  2px; --content: "a\\\n  b"; }`;
    expect(parseVarDeclarations(css)).toEqual(new Map([['--a', '1px  2px'], ['--content', '"a\\\n  b"']]));
  });

  it('applies to theme values and @property initial values', () => {
    const css = `
      @property --shadow { syntax: '*'; inherits: false; initial-value: 0 0 0 red,
        0 0 0 blue; }
      .dark { --shadow: 0 0 1px white,
        0 0 2px white; }
    `;
    expect(parsePropertyRules(css).get('--shadow')?.initialValue).toBe('0 0 0 red, 0 0 0 blue');
    expect(parseThemedDeclarations(css, undefined, { dark: '.dark' }).themes.get('dark')).toEqual(new Map([['--shadow', '0 0 1px white, 0 0 2px white']]));
  });
});
