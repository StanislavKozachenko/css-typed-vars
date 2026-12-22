---
description: "ESLint plugin: catch var(--x) and Tailwind (--x) references to CSS variables that are not declared in your stylesheets."
---

# ESLint plugin

The generated `cssVars` object is type-checked, but raw `var(--x)` strings in your source are not. The `css-typed-vars/eslint` plugin checks those strings (and Tailwind's `bg-(--x)` shorthand) against the custom properties declared in your CSS, SCSS and Less files.

## Setup

Requires ESLint 8.40 or later (8.x, 9.x or 10.x) with a flat config (`eslint.config.js`). ESLint is an optional peer dependency: without the plugin you don't need it installed. The package manager doesn't check the version, so that an older ESLint in the project never blocks installing the CLI or a bundler plugin; on ESLint older than 8.40 the rule crashes.

```js
// eslint.config.js
import cssTypedVars from 'css-typed-vars/eslint';

export default [
  {
    plugins: { 'css-typed-vars': cssTypedVars },
    rules: {
      'css-typed-vars/no-undefined-var': [
        'error',
        { input: 'src/styles/**/*.{css,scss,less}' },
      ],
    },
  },
];
```

In a CommonJS config (`eslint.config.cjs`, or `eslint.config.js` in a package without `"type": "module"`), `require` gives the same plugin:

```js
const cssTypedVars = require('css-typed-vars/eslint');
```

`input` is resolved relative to ESLint's working directory. It may be a single glob or an array of globs, where a negated glob excludes files: `['src/**/*.css', '!**/vendor/**']`. An absolute path or glob works too, e.g. `path.join(import.meta.dirname, 'src/styles/**/*.css')` for a config that is used from several working directories.

If `input` matches no files, the rule fails with an error that names the globs and the directory they were resolved from, as the CLI does: a mistyped glob would otherwise report every reference in the project.

## What is checked

- `var(--color-primary)` and `var(--color-primary, red)` inside strings, template literals and JSX in JS/TS/JSX files.
- Tailwind arbitrary values that reference a variable: `bg-(--surface-bg)`, `text-(--color-primary)`, `rounded-(--radius-sm)`.
- Variables count as declared if any file matched by `input` declares them in any block (not only `:root`), or registers them with `@property`.
- A variable the file sets itself (a `style` object's `'--gap': '4px'` key, `el.style.setProperty('--gap', …)`) counts as declared in that file.
- References in comments are ignored.

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `input` | `string \| string[]` | — | Glob(s) of CSS/SCSS/Less files whose declared custom properties count as defined |
| `ignore` | `string[]` | `[]` | Exact names or `--prefix-*` patterns to ignore, e.g. `['--tw-*']` |

The rule reloads declarations when the matched CSS files change (mtime/size), so it stays current in editor and watch runs. A stylesheet added to a glob is picked up within a second: the globs are walked once for the files of a run, not once per linted file. A variable the linted file sets itself — as an object key (`{ '--gap': 4 }`), in a `style` attribute, or with `setProperty('--gap', …)` — counts as declared for that file's references. One that another source file sets at runtime is not known to the rule; add those names to `ignore`.
