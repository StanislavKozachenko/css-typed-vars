<img src="https://repository-images.githubusercontent.com/1204912196/ef5412c5-0846-4b94-bf5d-811202144eb9" alt="css-typed-vars" />

<h1>css-typed-vars</h1>
<p>Type-safe CSS custom properties: typed TypeScript constants generated from your CSS, SCSS or Less variables</p>
<p><a href="https://stanislavkozachenko.github.io/css-typed-vars/">📖 Full documentation</a></p>

<p>
  <a href="https://github.com/StanislavKozachenko/css-typed-vars/actions"><img src="https://github.com/StanislavKozachenko/css-typed-vars/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/css-typed-vars"><img src="https://img.shields.io/npm/v/css-typed-vars" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/css-typed-vars"><img src="https://img.shields.io/npm/dm/css-typed-vars" alt="npm downloads" /></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/github/license/StanislavKozachenko/css-typed-vars" alt="MIT License" /></a>
</p>

---

`var(--color-primary)` is just a string. Rename the variable — the error shows up only in the browser.

`css-typed-vars` scans your CSS files and gives you typed constants. Use `cssVars.colorPrimary` instead — TypeScript catches missing variables at compile time.

```sh
npm install -D css-typed-vars
npx css-typed-vars --init   # detect the styles, write the config
npx css-typed-vars          # generate src/cssVars.ts
```

<img src="https://stanislavkozachenko.github.io/css-typed-vars/demo.svg" alt="npx css-typed-vars --init writes a config, then npx css-typed-vars generates src/cssVars.ts" width="720" />

```css
/* src/tokens.css */
:root {
  --color-primary: #0af;
  --space-md: 16px;
}
```

```ts
// src/cssVars.ts — generated
export const cssVars = {
  /** @default #0af */
  colorPrimary: 'var(--color-primary)',
  /** @default 16px */
  spaceMd: 'var(--space-md)',
} as const;

export type CssVarName = keyof typeof cssVars;
```

```ts
import { cssVars } from './cssVars';

element.style.color = cssVars.colorPrimary; // 'var(--color-primary)'
element.style.color = cssVars.colorPrimry;  // error: Property 'colorPrimry' does not exist
```

There is also a [plugin](#plugin) for Vite, webpack, Rspack, Rollup and esbuild that needs no generated file.

---

- [Installation](#installation)
- [Two approaches](#two-approaches)
- [CLI](#cli)
  - [CLI flags](#cli-flags)
  - [CI output formats](#ci-output-formats)
  - [Config file](#config-file)
- [Plugin](#plugin)
  - [Vite](#vite)
  - [webpack](#webpack)
  - [Rspack](#rspack)
  - [Rollup](#rollup)
  - [esbuild](#esbuild)
  - [Next.js (webpack)](#nextjs-webpack)
  - [Turbopack](#turbopack)
  - [Plugin options](#plugin-options)
- [Usage](#usage)
- [Programmatic API](#programmatic-api)
- [Supported formats](#supported-formats)
- [@property syntax typing](#property-syntax-typing)
- [ESLint plugin](#eslint-plugin)
- [Contributing](#contributing)

---

Each generated key also carries a `/** @default ... */` comment with the property's declared CSS value, so your editor shows it on hover and autocomplete. A value written over several lines (a font stack, a list of shadows) is joined into one. If the variable is registered with [`@property`](#property-syntax-typing), its `syntax` descriptor shows up too, and an enum-like syntax (e.g. `"light | dark | system"`) gets its own exported TS union type.

## Installation

```sh
npm install -D css-typed-vars
```

Requires Node.js 20.19+ or 22.12+.

## Two approaches

| | CLI | Plugin |
|---|---|---|
| How it works | Generates `cssVars.ts` in your project | Virtual module, no file generated |
| Import | `import { cssVars } from './cssVars'` | `import { cssVars } from 'css-typed-vars/vars'` |
| Watch | `--watch` flag | `vite dev`, browser reloads automatically |
| Works with | Everything | Vite, webpack, Rspack, Rollup, esbuild (not Turbopack) |

---

## CLI

The fastest setup writes the config file for you:

```sh
npx css-typed-vars --init
```

It looks for your styles, picks an output next to them and writes `css-typed-vars.config.js`. Pass `--input`/`--output` to skip detection, `--config <file>` to choose the file (its extension, and for `.js` the package's `type`, picks ESM, CommonJS or JSON), and `--force` to replace an existing one. It never touches `package.json`, and the file is typed by a `/** @type {import('css-typed-vars').Config} */` comment rather than an import, so it loads even when the package isn't installed and the CLI is only run through `npx`.

Or create the config file by hand:

```js
// css-typed-vars.config.js
export default {
  input: 'src/styles/**/*.{css,scss}',
  output: 'src/cssVars.ts',
};
```

Then run:

```sh
npx css-typed-vars         # generate once
npx css-typed-vars --watch # watch for changes
```

Add to your `package.json` scripts:

```json
{
  "scripts": {
    "generate:vars": "css-typed-vars",
    "generate:vars:watch": "css-typed-vars --watch"
  }
}
```

Given this CSS:

```css
:root {
  --color-primary: #3b82f6;
  --spacing-md: 8px;
}
```

Generates `src/cssVars.ts`:

```ts
// generated — do not edit
export const cssVars = {
  colorPrimary: 'var(--color-primary)',
  spacingMd: 'var(--spacing-md)',
} as const;

export type CssVarName = keyof typeof cssVars;
```

### CLI flags

```sh
npx css-typed-vars --input "src/styles/**/*.css" --output src/cssVars.ts
npx css-typed-vars --input "src/styles/**/*.{css,scss}" --output src/cssVars.ts --watch
```

```sh
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --exclude "**/vendor/**"
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prefix theme --naming snake
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.js  # .js/.mjs/.cjs + a matching .d.ts/.d.mts/.d.cts
npx css-typed-vars --input "src/**/*.css" --output tokens.json      # W3C design tokens (DTCG) JSON
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --selector ".dark" --selector "[data-theme='dark']"
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --check  # for CI: exits 1 if out of date
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --check --format github  # CI annotations
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --group  # nest keys by first name segment
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prune --usage "src/**/*.{ts,tsx}"        # drop unused vars from the output
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prune-check --usage "src/**/*.{ts,tsx}"  # for CI: exits 1 if any var is unused
```

| Flag | Description |
|------|-------------|
| `--init` | Write a config file, detecting the input glob and output path — see [CLI](#cli). `--input`/`--output` skip detection; `--config <file>` chooses the file |
| `--force` | Replace the config file `--init` finds instead of refusing |
| `--config` | Config file to use instead of looking one up in the working directory — see [Config file](#config-file) |
| `--input` | Glob pattern for CSS/SCSS/Less files (repeatable: `--input "src/**/*.css" --input "lib/**/*.css"`). Globs are relative to the working directory; a glob that matches no file at all is an error (as it is for `--usage` and `--refs-source`) |
| `--output` | Output file. `.ts` → TypeScript, `.js`/`.mjs`/`.cjs` → JavaScript or CommonJS + a matching `.d.ts`/`.d.mts`/`.d.cts` alongside, `.d.ts` → the declarations alone, `.json` → [design tokens](#design-tokens-dtcg). Its directories are created as needed; a path that is one of the `--input` files is refused (compared by real path, so a different case or a symlink is caught too), so a stylesheet is never overwritten |
| `--exclude` | Glob pattern for files to exclude (repeatable: `--exclude "**/a/**" --exclude "**/b/**"`). A negated `--input` glob excludes too: `--input "!**/vendor/**"` |
| `--prefix` | Prefix for generated keys: `--prefix theme` → `themeColorPrimary` |
| `--naming` | Key naming: `camelCase` (default), `snake`, `kebab`, `constant`, `pascal`. Another spelling of one (`snake_case`, `PascalCase`) is rejected with a hint at the value to use |
| `--selector` | Extra CSS selector to scan for variables (repeatable: `--selector ".dark" --selector "[data-theme='dark']"`) |
| `--theme` | Named theme block, kept out of the default value and emitted as `@theme <name> <value>` JSDoc tags (repeatable: `--theme dark='[data-theme="dark"]' --theme contrast='@media (prefers-contrast: more)'`) — see [Theme values](#theme-values) |
| `--group` | Nest keys under an object named after each variable's first hyphen segment: `--color-primary`/`--color-secondary` → `cssVars.color.primary`/`cssVars.color.secondary`. A variable with no hyphen stays top-level. Can't be combined with `--prefix`. |
| `--helpers` | Also emit the `CssVarRef` type and typed `getCssVar(ref, el?)`/`setCssVar(ref, value, el?)`/`withFallback(ref, fallback)`/`varName(ref)` helpers — see [Usage](#usage). |
| `--prune` | Drop generated vars with no detected `cssVars.<key>` usage. Requires `--usage <glob>` (repeatable). With `--group`, matches `cssVars.<group>.<key>` and keeps a whole group referenced as `cssVars.<group>`. |
| `--prune-check` | Like `--prune`, but only reports unused vars without writing; exits 1 if any are found. Doesn't need `--output`. Useful in CI. |
| `--lint-refs` | Report `var(--name)` references to variables not declared anywhere in the input; exits 1 if any (without a fallback) are found — see [Linting var() references](#linting-var-references) |
| `--refs-ignore` | Name or `--prefix-*` pattern for `--lint-refs` to skip (repeatable) |
| `--refs-source` | Source files whose `var()` references `--lint-refs` checks too (repeatable) — see [below](#in-source-files) |
| `--usage` | Glob of source files to scan for `cssVars` usage, for `--prune`/`--prune-check` (repeatable) |
| `--usage-exclude` | Glob of source files to exclude from the usage scan (repeatable) |
| `--watch` | Watch the `input` files (and, with `--prune`, the `--usage` files) and regenerate on change |
| `--check` | Check whether the output is up to date without writing; exits 1 if it would differ. Useful in CI. Can't be combined with `--watch`. |
| `--format` | Output of `--check`, `--prune-check` and `--lint-refs`: `text` (default), `github` (GitHub Actions annotations) or `json` (one machine-readable object) — see [CI output formats](#ci-output-formats). Only works with those three modes, and not with `--watch` |
| `--version`, `-v` | Print the version number and exit |
| `--help`, `-h` | Print all options and exit. An unknown option or a stray argument (such as an unquoted glob the shell expanded) is an error |

### CI output formats

`--check`, `--prune-check` and `--lint-refs` print human-readable output by default (`--format text`). `--format github` turns their findings into GitHub Actions annotations, and `--format json` prints a single JSON object on stdout — nothing else. Exit codes are the same in every format:

```yaml
# .github/workflows/ci.yml
- run: npx css-typed-vars --check --format github
- run: npx css-typed-vars --lint-refs --format github
```

Each lint issue becomes `::error file=<path>,line=<n>,col=<n>::<message>` (or `::warning` when the reference has a fallback); a stale output becomes `::error file=<output>::<message>`, and `--prune-check` without an output uses `::error::<message>`. `%`, `\r` and `\n` are escaped as `%25`, `%0D` and `%0A`; a path also escapes `:` and `,`, which would end the property value.

```sh
npx css-typed-vars --prune-check --usage "src/**/*.{ts,tsx}" --format json | jq -r '.unused[].name'
```

```json
{ "mode": "prune-check", "ok": false, "unused": [{ "key": "oldRadius", "name": "--old-radius" }] }
```

- `--check`: `{ "mode": "check", "ok": boolean, "targets": [{ "output": string, "status": "current" | "missing" | "stale" }] }` — one entry per target (all of them with an array config). `missing` means the output, or its `.d.ts` sidecar, doesn't exist; `stale` means its content differs.
- `--lint-refs`: `{ "mode": "lint-refs", "ok": boolean, "issues": [{ "file": string, "line": number, "column": number, "severity": "error" | "warning", "name": string, "message": string }] }` — `file` is relative to the working directory with `/` separators; `ok` is false only for an `error` issue.
- `--prune-check`: `{ "mode": "prune-check", "ok": boolean, "unused": [{ "key": string, "name": string }] }` — `name` is the CSS custom property (`--old-radius`), `key` the generated object key (`oldRadius`, or `old.radius` with `--group`).

`--format` is only valid with those three modes, and not with `--watch`.

### Pruning unused variables

`--prune`/`--prune-check` scan your source files for `cssVars.<key>` (dot access), `cssVars['<key>']`/`cssVars["<key>"]` (bracket access) or `const { <key> } = cssVars` (destructuring) usage — optional chaining (`cssVars?.<key>`) included — and compare that against the generated keys. This is a textual scan, not a full parser, so it has limitations worth knowing:

- Destructuring is read one level deep — `const { colorPrimary, gap: g } = cssVars`, or `const { primary } = cssVars.color` with `--group` — including with a type annotation after the pattern (`const { colorPrimary }: Props = cssVars`). A nested pattern (`{ color: { primary } }`), a `...rest` element and a destructured function parameter aren't read.
- When the object is used as a whole — passed as a bare value (`console.log(cssVars)`, `JSON.stringify(cssVars)`, `for (const k in cssVars)`, `Reflect.get(cssVars, k)`, `const all = cssVars`), indexed with a computed key (`cssVars[key]`), spread (`{ ...cssVars }`) or enumerated (`Object.keys(cssVars)`, `Object.values`, `Object.entries`) — any variable may be in use, so nothing is pruned or reported. The same goes for one group with `--group`: `cssVars.color[shade]` keeps the whole `color` group.
- A renamed import (`import { cssVars as vars } from './cssVars'`) is followed within the file that declares it, but not a re-export under another name or an assignment (`const v = cssVars`).
- A match inside a comment or string still counts as "used".

When in doubt, use `--prune-check` in CI to review what it would remove before turning on `--prune` for real.

CLI flags override values from the config file.

More in the docs: [Recipes](https://stanislavkozachenko.github.io/css-typed-vars/guide/recipes) (Next.js, Tailwind v4, shadcn/ui, CSS Modules, a monorepo, CI), [How it compares](https://stanislavkozachenko.github.io/css-typed-vars/guide/comparison), [Migrating](https://stanislavkozachenko.github.io/css-typed-vars/guide/migrating) and [Troubleshooting](https://stanislavkozachenko.github.io/css-typed-vars/guide/troubleshooting).

### Linting var() references

`--lint-refs` checks the input CSS for `var(--name)` references to variables that aren't declared anywhere in it — typos, or variables that were renamed or removed. No output file is needed:

```sh
npx css-typed-vars --input "src/**/*.css" --lint-refs
```

```
css-typed-vars: 1 reference(s) to undeclared variables with a fallback:
  src/card.css:12:9  var(--card-gap, …)
css-typed-vars: 2 reference(s) to undeclared variables:
  src/button.css:4:10  var(--colr-primary)
  src/button.css:9:18  var(--radius-xl)
```

- A variable counts as declared if any input file declares it in any block (not just `:root`), or registers it with `@property`.
- References without a fallback are errors and make the command exit `1`. References with a fallback (`var(--x, 4px)`) still work at runtime, so they're only reported as warnings.
- References inside comments and strings are ignored; positions point to the original file.
- A name with an interpolated part — SCSS `var(--color-#{$name})`, Less `var(--size-@{n})` — isn't a reference to one variable, and is skipped.
- Variables set from JavaScript or defined by another stylesheet you don't scan can be skipped with `--refs-ignore` (repeatable, a trailing `*` matches a prefix): `--refs-ignore "--tw-*" --refs-ignore --app-height`, or `refsIgnore` in the config file.

#### In source files

`var(--name)` strings in components are just as easy to get wrong. Add `--refs-source` (repeatable, or `refsSource` in the config file) to check them against the same declarations:

```sh
npx css-typed-vars --input "src/**/*.css" --lint-refs --refs-source "src/**/*.{ts,tsx,vue,html}"
```

```
css-typed-vars: 1 reference(s) to undeclared variables:
  src/Card.tsx:14:22  var(--colr-primary)
```

- Finds `var(--name)` anywhere in the file — in strings, template literals, Tailwind classes like `bg-[var(--brand)]` — and Tailwind v4's `bg-(--brand)` shorthand.
- A name built at runtime is skipped: `` `var(--color-${name})` ``, `'var(--size-' + n + ')'`.
- Variables a source file sets itself count as declared: an object key (`{ '--gap': '4px' }`), a `style` attribute (`style="--gap: 4px"`), `setProperty('--gap', ...)` or a Tailwind arbitrary property (`[--gap:4px]`). This applies to the CSS references too.
- Like the `--prune` usage scan, this is textual: a reference inside a comment counts too.
- The target's own output file is skipped even if the glob matches it — `--check` is what tells whether it's stale.

### Config file

The CLI looks for a config file in the current working directory (in order):

1. `css-typed-vars.config.js`
2. `css-typed-vars.config.mjs`
3. `css-typed-vars.config.cjs`
4. `css-typed-vars.config.ts` / `.mts` — needs a Node.js version that strips types natively (22.18+ or 23.6+)
5. `css-typed-vars.config.json`

Or point to one explicitly with `--config <file>`.

All options are supported in the config file. Wrap it in `defineConfig` for type checking and editor autocompletion (it also accepts an array, see below):

```js
// css-typed-vars.config.js
import { defineConfig } from 'css-typed-vars';

export default defineConfig({
  input: 'src/styles/**/*.{css,scss}',
  output: 'src/cssVars.ts',
  exclude: ['**/vendor/**', '**/node_modules/**'],
  prefix: 'theme',
  naming: 'snake', // 'camelCase' | 'snake' | 'kebab' | 'constant' | 'pascal'
  selectors: ['.dark', '[data-theme="dark"]'],
  themes: { dark: '[data-theme="dark"]' },
  group: false,
  helpers: false,
  refsIgnore: ['--tw-*'],
  refsSource: 'src/**/*.{ts,tsx}',
  prune: false,
  usage: 'src/**/*.{ts,tsx}',
});
```

For a JSON config, point `$schema` at the bundled JSON Schema to get the same autocompletion and validation in your editor:

```json
{
  "$schema": "./node_modules/css-typed-vars/schema.json",
  "input": "src/styles/**/*.css",
  "output": "src/cssVars.ts"
}
```

An unknown key in any config file (a typo like `"ouput"`) is reported as a warning, with the closest option suggested.

#### Multiple targets

Export an array to generate several files in one run — e.g. one per package in a monorepo, or a TypeScript file plus a design tokens file:

```js
// css-typed-vars.config.js
export default [
  { input: 'packages/ui/src/**/*.css', output: 'packages/ui/src/cssVars.ts' },
  { input: 'packages/docs/styles/*.css', output: 'packages/docs/cssVars.ts', naming: 'kebab' },
  { input: 'packages/ui/src/**/*.css', output: 'tokens/ui.json', group: true },
];
```

- `--check`, `--prune-check` and `--lint-refs` run for every target and exit `1` if any target fails; each message is tagged with its target's output (`css-typed-vars [packages/ui/src/cssVars.ts]: ...`).
- `--watch` watches each target's `input` and regenerates only that target on change.
- Flags that set options (`--input`, `--naming`, `--group`, ...) can't be combined with an array config — set them per target instead. Mode flags (`--watch`, `--check`, ...) work as usual.

---

## Plugin

No file is generated — CSS variables are served as a virtual module directly by your bundler. Import from `css-typed-vars/vars` in your source code.

TypeScript types are written to `node_modules/css-typed-vars/dist/generated.d.ts` (and `generated.d.cts`, for a CommonJS project) automatically on each build or dev server start. Where that location is not writable (Yarn PnP, a read-only or immutable store), the plugin writes the same types as an ambient module to `.css-typed-vars/vars.d.ts` instead and says so: add `.css-typed-vars/*.d.ts` to `include` in `tsconfig.json`.

In watch builds (`vite build --watch`, `rollup --watch`, `webpack --watch`, `rspack build --watch`, esbuild's `context.watch()`), editing a scanned CSS file triggers a rebuild.

### Vite

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import cssTypedVars from 'css-typed-vars/vite';

export default defineConfig({
  plugins: [
    cssTypedVars({ input: 'src/styles/**/*.{css,scss}' }),
  ],
});
```

```ts
// src/index.ts
import { cssVars } from 'css-typed-vars/vars';
```

### webpack

```js
// webpack.config.js
import cssTypedVars from 'css-typed-vars/webpack';

export default {
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
};
```

### Rspack

```js
// rspack.config.mjs
import cssTypedVars from 'css-typed-vars/rspack';

export default {
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
};
```

Rsbuild takes it through `tools.rspack`:

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import cssTypedVars from 'css-typed-vars/rspack';

export default defineConfig({
  tools: {
    rspack: {
      plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
    },
  },
});
```

Use this entry and not `css-typed-vars/webpack`, which Rspack accepts without an error but which has no effect there.

### Rollup

```js
// rollup.config.js
import cssTypedVars from 'css-typed-vars/rollup';

export default {
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
};
```

### esbuild

```js
import cssTypedVars from 'css-typed-vars/esbuild';

await esbuild.build({
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
});
```

### Next.js (webpack)

```js
// next.config.js
const cssTypedVars = require('css-typed-vars/webpack');

module.exports = {
  webpack(config) {
    config.plugins.push(cssTypedVars({ input: 'styles/**/*.{css,scss}' }));
    return config;
  },
};
```

Next.js 16 and later use Turbopack unless told otherwise, which doesn't run webpack plugins (`next build` stops with an error): run `next dev --webpack` and `next build --webpack`.

### Turbopack

Turbopack does not yet have a public plugin API for virtual modules. Without the plugin, `css-typed-vars/vars` is an empty object: the import works, but every variable is `undefined`, and a warning is printed once. Use the CLI instead:

```json
{
  "scripts": {
    "dev": "css-typed-vars && next dev --turbopack",
    "build": "css-typed-vars && next build"
  }
}
```

### Plugin options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `input` | `string \| string[]` | — | Glob pattern for CSS/SCSS/Less files |
| `exclude` | `string \| string[]` | — | Glob pattern(s) for files to exclude. A negated `input` glob (`'!**/vendor/**'`) excludes too |
| `prefix` | `string` | — | Prefix for generated keys: `'theme'` → `themeColorPrimary` |
| `naming` | `'camelCase' \| 'snake' \| 'kebab' \| 'constant' \| 'pascal'` | `'camelCase'` | Key naming convention |
| `selectors` | `string[]` | — | Extra CSS selectors to scan, e.g. `['.dark', '[data-theme="dark"]']` |
| `themes` | `Record<string, string>` | — | Theme name → selector or `@media` prelude; values become `@theme` JSDoc tags — see [Theme values](#theme-values) |
| `group` | `boolean` | `false` | Nest keys by each variable's first hyphen segment, e.g. `cssVars.color.primary`. Can't be combined with `prefix` |
| `helpers` | `boolean` | `false` | Also export the `CssVarRef` type and `getCssVar`/`setCssVar`/`withFallback`/`varName` helpers from `css-typed-vars/vars` |
| `prune` | `boolean` | `false` | Drop vars with no detected `cssVars.<key>` (or `cssVars.<group>.<key>` with `group`) usage. Requires `usage` |
| `usage` | `string \| string[]` | — | Glob(s) of source files to scan for `cssVars` usage, for `prune` |
| `usageExclude` | `string \| string[]` | — | Glob(s) of source files to exclude from the usage scan |
| `dts` | `string \| false` | inside `node_modules` | Path to write type declarations, for a `paths` entry in `tsconfig.json` to point at (see [the docs](https://stanislavkozachenko.github.io/css-typed-vars/guide/plugin#types-before-the-first-build)). `false` to skip. The default falls back to `.css-typed-vars/vars.d.ts` where the package's own directory is not writable |
| `tokens` | `string` | — | Also write a [design tokens (DTCG)](#design-tokens-dtcg) JSON file to this path |

---

## Usage

**React:**

```tsx
import { cssVars } from './cssVars'; // CLI
// or
import { cssVars } from 'css-typed-vars/vars'; // plugin

<div style={{ color: cssVars.colorPrimary, padding: cssVars.spacingMd }} />
```

**styled-components / emotion:**

```ts
const Button = styled.button`
  color: ${cssVars.colorPrimary};
  padding: ${cssVars.spacingMd};
`;
```

**Vue:**

```vue
<div :style="{ color: cssVars.colorPrimary }" />
```

**Svelte:**

```svelte
<div style:color={cssVars.colorPrimary} />
```

**Tailwind arbitrary values:**

```tsx
<div className={`text-[${cssVars.colorPrimary}]`} />
```

**Reading and writing at runtime** (`helpers: true` / `--helpers`):

```ts
import { cssVars, getCssVar, setCssVar } from './cssVars';

getCssVar(cssVars.colorPrimary);                 // computed value on <html>, e.g. '#3b82f6'
setCssVar(cssVars.colorPrimary, '#ef4444');      // inline style on <html>
setCssVar(cssVars.spacingMd, '12px', cardEl);    // or on a specific element
```

The helpers take a `cssVars` value (typed as `CssVarRef`, the union of every generated `'var(--name)'`), so they work the same with any `naming`, `prefix` or `group`. `getCssVar`/`setCssVar` use `getComputedStyle`/`style.setProperty`, so call them in the browser only, and the TS output needs the `DOM` lib in your `tsconfig`.

`withFallback` builds a `var()` with a fallback value, typed as the exact resulting string — handy in style objects and CSS-in-JS. Unlike the two above, it's a pure string helper and works anywhere, including on the server:

```ts
import { cssVars, withFallback } from './cssVars';

withFallback(cssVars.colorPrimary, '#3b82f6');      // 'var(--color-primary, #3b82f6)'
withFallback(cssVars.spacingMd, 0);                 // 'var(--spacing-md, 0)'
withFallback(cssVars.colorLink, cssVars.colorPrimary); // 'var(--color-link, var(--color-primary))'
```

`varName` returns the custom property's own name, typed as the exact literal — for setting a variable from a style object (React inline styles, Vue `:style`), where you'd otherwise type the `--name` string by hand. Also a pure string helper:

```tsx
import { cssVars, varName } from './cssVars';

varName(cssVars.colorPrimary);                    // '--color-primary'

const style = { [varName(cssVars.colorPrimary)]: brandColor };
<div style={style} />                             // sets --color-primary on this element
```

---

## Programmatic API

```ts
import { generate } from 'css-typed-vars';

await generate({
  input: 'src/styles/**/*.{css,scss}',
  output: 'src/cssVars.ts',  // or 'src/cssVars.js' → JS + a matching .d.ts/.d.mts/.d.cts, or 'tokens.json' → design tokens
  exclude: ['**/vendor/**'],
  prefix: 'theme',
  naming: 'snake',           // 'camelCase' | 'snake' | 'kebab' | 'constant' | 'pascal'
  selectors: ['.dark', '[data-theme="dark"]'],
  themes: { dark: '[data-theme="dark"]' }, // per-theme values as @theme JSDoc tags
  group: false,              // nest keys by first hyphen segment, e.g. cssVars.color.primary
  helpers: false,            // also emit getCssVar/setCssVar/withFallback/varName helpers
  prune: false,              // drop vars with no detected cssVars.<key> usage (requires `usage`)
  usage: 'src/**/*.{ts,tsx}',
});
```

`checkGenerated(options)` takes the same options and returns `Promise<boolean>` — `true` if the existing output already matches what would be generated, without writing anything. Same thing `--check` does on the CLI.

`findUndefinedRefs({ input, exclude?, refsIgnore?, refsSource? })` returns `Promise<FileReference[]>` — each undeclared `var()` reference with its `file`, `line`, `column` and `hasFallback`. Same thing `--lint-refs` does on the CLI.

`findUnusedVars(options)` takes `input`/`exclude`/`selectors`/`themes`/`prefix`/`naming`/`group`/`usage`/`usageExclude` and returns `Promise<string[]>` — the CSS variable names with no detected `cssVars.<key>` usage, without writing or pruning anything. Same thing `--prune-check` does on the CLI.

Lower-level exports:

```ts
import { parseVarNames, parseVarDeclarations, parsePropertyRules, parseThemedDeclarations, generateCode, generateTokens, scanVarNames, scanVarDeclarations, scanCss, scanUsedKeys } from 'css-typed-vars';
```

## Supported formats

| Format | Extension |
|--------|-----------|
| CSS | `.css` |
| SCSS | `.scss` |
| Less | `.less` |

By default, variables are scanned from `:root {}` blocks (including attribute selectors like `:root[data-theme="dark"]`) and Tailwind CSS v4's `@theme {}` blocks. Use the `selectors` option to also pick up variables from other selectors such as `.dark` or `[data-theme="dark"]`.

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
- In [design tokens](#design-tokens-dtcg) output they become `$description` and `$deprecated`.

## Design tokens (DTCG)

Point `output` at a `.json` file to get a [W3C Design Tokens](https://www.designtokens.org/tr/drafts/format/) document instead of TypeScript, for Style Dictionary, Tokens Studio and similar tools:

```sh
npx css-typed-vars --input "src/**/*.css" --output tokens/tokens.json --group
```

```json
{
  "color": {
    "link": { "$value": "{color.primary}" },
    "primary": { "$value": "#3b82f6", "$type": "color" }
  }
}
```

- Keys follow `naming`/`prefix`/`group`, like the generated object.
- `$value` is the declared value (or the `@property` `initial-value`); `$type` is inferred from the `@property` syntax (`<color>`, `<length>`, `<number>`, `<time>`, ...).
- A value that's exactly `var(--other)` becomes an alias (`{color.primary}`) when `--other` is in the file.
- [Theme values](#theme-values) go under `$extensions["css-typed-vars"].themes`; [doc comments](#doc-comments) become `$description`/`$deprecated`.
- The plugin can write the file too: `cssTypedVars({ input, tokens: 'tokens/tokens.json' })`.

See the [Design tokens guide](https://stanislavkozachenko.github.io/css-typed-vars/guide/design-tokens) for details.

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

## ESLint plugin

`css-typed-vars/eslint` catches raw `var(--x)` strings and Tailwind `bg-(--x)` shorthands that reference variables not declared in your stylesheets — the generated `cssVars` object is type-checked, but raw strings are not:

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

`input` takes glob(s) of CSS/SCSS/Less files, resolved from ESLint's working directory. Variables declared in any block or via `@property` count as defined, and so does one the linted file sets itself (`style={{ '--gap': '4px' }}`, `setProperty('--gap', …)`); references in comments are ignored. Use `ignore` for runtime-set names (`['--tw-*']`, exact names). Requires ESLint 8.40+ with a flat config. See the [ESLint plugin guide](https://stanislavkozachenko.github.io/css-typed-vars/guide/eslint).

## Contributing

Contributions are welcome. Please open an issue before submitting a pull request.

```sh
git clone https://github.com/StanislavKozachenko/css-typed-vars.git
cd css-typed-vars
npm install
npm test
```

## License

MIT
