---
description: "What css-typed-vars reads: CSS, SCSS and Less, :root and custom selectors, themes, @property, Tailwind @theme, and which declaration gives the default value."
---

# Supported formats

| Format | Extension |
|--------|-----------|
| CSS | `.css` |
| SCSS | `.scss` |
| Less | `.less` |

By default, variables are scanned from `:root {}` blocks (including attribute selectors like `:root[data-theme="dark"]`) and Tailwind CSS v4's `@theme {}` blocks. Use the `selectors` option to also pick up variables from other selectors such as `.dark` or `[data-theme="dark"]` — see [Naming conventions](/guide/naming-conventions) and the [CLI](/guide/cli)/[Plugin](/guide/plugin) option tables for how to pass it. A descendant or sibling of a selector isn't its block: `:root .card {}` doesn't count as `:root`, and `.dark .card {}` doesn't count as the `.dark` theme. That holds for a selector inside `:is()`/`:where()` too (`:is(.dark, .x) .card {}`), while a selector that is the subject is its block whatever comes before it or wraps it: `html .dark {}`, `:where(:root) {}`, `:is(.dark, [data-theme="dark"]) {}` and `:host(.dark) {}`. A selector inside `:not()`, `:has()` or `:host-context()` isn't the subject.

Names aren't limited to ASCII: `--café` becomes `cssVars.café`, and a name that doesn't make an identifier gets a quoted key (`--🎨` → `cssVars['🎨']`). A name written with an escape is read as the name it stands for (`--\31 0` is `--10`); one that can't be written without the escape (`--a\:b`) is skipped with a warning.

## Theme values

When a variable is declared in several files, the last file read wins. Files are read in `input` order (a file matched by several globs counts at the last one), and within a glob a directory's files come before its subdirectories', alphabetically — so `styles/themes/dark.css` overrides `styles/tokens.css`.

By default, a variable redeclared in another block (`:root[data-theme="dark"]`, or a `selectors` entry) simply overwrites its `@default` value — the last one in the file wins, as in the cascade. Also as in the cascade, a declaration in `@layer` (or Tailwind's `@theme`, which goes to its `theme` layer) doesn't replace an unlayered one, and nothing replaces an `!important` one but another. A conditional declaration is the exception: one inside an `@media`, `@supports`, `@container`, `@scope` or `@starting-style` rule, or in a rule nested in the block (`:root { .compact & { --gap: 2px; } }`), doesn't replace an unconditional one, in the same file or another — it's only used when the variable has no other value. The `themes` option names those blocks instead, so each theme's value is kept separately:

```js
// css-typed-vars.config.js
export default {
  input: 'src/**/*.css',
  output: 'src/cssVars.ts',
  themes: {
    dark: '[data-theme="dark"]',                     // a selector...
    contrast: '@media (prefers-contrast: more)',     // ...or an @media prelude (its :root/@theme/selectors blocks are read)
  },
};
```

```css
:root { --color-bg: #ffffff; }
[data-theme="dark"] { --color-bg: #0b0b0f; --glow: 0 0 8px #7c3aed; }
@media (prefers-contrast: more) { :root { --color-bg: #000000; } }
```

```ts
export const cssVars = {
  /**
   * @default #ffffff
   * @theme dark #0b0b0f
   * @theme contrast #000000
   */
  colorBg: 'var(--color-bg)',
  /** @theme dark 0 0 8px #7c3aed */
  glow: 'var(--glow)',
} as const;
```

- Theme blocks are kept out of the default value, so `@default` always shows the base (`:root`/`@theme`/`selectors`) value — except a block shared with a base selector (`:root, [data-theme="dark"] { ... }`), which contributes to both. A theme's own declarations are used; a nested `@media`/`&:hover` inside the theme doesn't override them.
- A variable declared only inside a theme (`--glow` above) is still generated, with just its theme tags.
- An `@media` theme matches by its prelude, ignoring whitespace and case, whether it wraps the base block or is nested in it (`:root { @media (prefers-color-scheme: dark) { --bg: #000; } }`). Inside it, the same blocks are read as outside: `:root`, `@theme` and every `selectors` entry — with `selectors: ['.app']`, the `.app { ... }` in `@media (prefers-color-scheme: dark) { .app { --fg: #fff; } }` is that theme's value. Other `@media` blocks are read as before.
- A selector theme matches however the stylesheet spells it: `[data-theme="dark"]` also finds `[data-theme='dark']`, `[data-theme=dark]` and `[data-theme = "dark"]`, and `html > .dark` finds `html>.dark` — the same inside a pseudo-class's argument list (`:is([data-theme='dark'])`, with the list's commas spaced or not) — but not a different value (`[data-theme="dim"]`) or a descendant (`.dark .card`).
- CSS keywords are read in any letter case, as a browser reads them: `:ROOT`, `@THEME`, `@MEDIA`, `@PROPERTY` and its `SYNTAX`/`INHERITS`/`INITIAL-VALUE` descriptors, and the pseudo-class of a configured selector (`:Where(.dark)`). Names stay case-sensitive: `--Brand` and `--brand` are two variables, and `.Dark` isn't `.dark`.
- On the CLI, pass `--theme <name>=<selector>` (repeatable): `--theme dark='[data-theme="dark"]'`.

## Doc comments

A `/** ... */` comment directly before a declaration is carried over to the generated key, so it shows up in editor hover — and `@deprecated` makes the editor strike through every usage:

```css
:root {
  /** Page background. Use for full-bleed surfaces only. */
  --color-bg: #ffffff;

  /**
   * Legacy link color.
   * @deprecated use --color-primary
   */
  --color-link: #2563eb;
}
```

```ts
export const cssVars = {
  /**
   * Page background. Use for full-bleed surfaces only.
   * @default #ffffff
   */
  colorBg: 'var(--color-bg)',
  /**
   * Legacy link color.
   * @default #2563eb
   * @deprecated use --color-primary
   */
  colorLink: 'var(--color-link)',
} as const;
```

- Only `/** */` comments count — plain `/* */` comments (like section headers) are ignored, and the comment must be directly before the declaration (only whitespace in between).
- The text before the first tag becomes the description; `@deprecated [reason]` is kept, other tags are ignored.
- If a variable has doc comments in several places, the one in a base block (`:root`/`@theme`/`selectors`) wins over one in a [theme](#theme-values) block.
- When several declarations carry docs, the winner's doc is used; if the winning declaration has none, the nearest earlier one is kept, so a docless override doesn't erase the documentation.
- In [design tokens](/guide/design-tokens) output they become `$description` and `$deprecated`.

## @property syntax typing

If a variable is registered via the [CSS Properties and Values API](https://developer.mozilla.org/en-US/docs/Web/CSS/@property), its `syntax` descriptor is picked up automatically — no config needed:

```css
@property --theme-mode {
  syntax: "light | dark | system";
  inherits: true;
  initial-value: light;
}
:root {
  --theme-mode: light;
}
```

```ts
export const cssVars = {
  /**
   * @default light
   * @syntax light | dark | system
   */
  themeMode: 'var(--theme-mode)',
} as const;

export type CssVarName = keyof typeof cssVars;

export type ThemeModeSyntax = 'light' | 'dark' | 'system';
```

Every `syntax` shows up as a `@syntax` JSDoc tag (in the same comment block as `@default`, so editor hover shows both). When it's a pipe-separated list of custom idents (an enum, like above) — as opposed to a generic data type like `<color>` or `<length>` — it also gets its own exported union type, named `<PascalCaseVarName>Syntax`. Useful when setting the property from JS: `el.style.setProperty('--theme-mode', mode satisfies ThemeModeSyntax)`.

Note this doesn't change the type of `cssVars.themeMode` itself — that's always the literal string `'var(--theme-mode)'`, regardless of `@property`, since that's what you actually get at runtime. The union type is a separate, additional export for validating what you *assign* to the variable.
