---
description: "The css-typed-vars command line: --init setup, every flag, the config file, --watch, --check for CI, --prune and --lint-refs, and the text, GitHub and JSON report formats."
---

# CLI

The fastest setup is `--init`: it looks for your styles, picks an output next to them and writes the config file.

```sh
npx css-typed-vars --init
```

```text
Created css-typed-vars.config.js
  input:  src/styles/**/*.{css,scss,less}
  output: src/cssVars.ts
```

The file it writes is typed by a comment, not by an import, so it loads whether or not the package is installed — `npx css-typed-vars` works straight after, even in a project that only runs the CLI through `npx`:

```js
// css-typed-vars.config.js
/** @type {import('css-typed-vars').Config} */
export default {
  input: 'src/styles/**/*.{css,scss,less}',
  output: 'src/cssVars.ts',
};
```

A `.cjs` file gets the same with `module.exports`, and so does a `.js` file in a package that isn't `"type": "module"`. A `.ts`/`.mts` file gets a type-only `import type { Config }` with `satisfies Config`, and a `.json` file the `$schema` line.

`--init` tries `src/styles`, `styles`, `src`, `app` and then the whole project, and writes the first glob that matches a stylesheet. The glob for the whole project comes with an `exclude` for `node_modules`, `dist` and `build`. Pass `--input`/`--output` to skip detection, `--config <file>` to choose the file (its extension, and for `.js` the package's `type`, picks ESM, CommonJS or JSON), and `--force` to replace a config that is already there. It never touches `package.json`.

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

## Flags

```sh
npx css-typed-vars --input "src/styles/**/*.css" --output src/cssVars.ts
npx css-typed-vars --input "src/styles/**/*.{css,scss}" --output src/cssVars.ts --watch
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --exclude "**/vendor/**"
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prefix theme --naming snake
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.js  # .js/.mjs/.cjs + a matching .d.ts/.d.mts/.d.cts
npx css-typed-vars --input "src/**/*.css" --output tokens.json      # W3C design tokens (DTCG) JSON
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --selector ".dark" --selector "[data-theme='dark']"
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --check  # for CI: exits 1 if out of date
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --check --format github  # CI annotations
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --group  # nest keys by first name segment
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prune --usage "src/**/*.{ts,tsx}"        # drop unused vars
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prune-check --usage "src/**/*.{ts,tsx}"  # for CI
```

| Flag | Description |
|------|-------------|
| `--init` | Write a config file, detecting the input glob and output path — see [above](#cli). Pass `--input`/`--output` to skip detection, `--config <file>` to choose the file |
| `--force` | Replace the config file `--init` finds instead of refusing |
| `--config` | Config file to use instead of looking one up in the working directory — see [Config file](#config-file) |
| `--input` | Glob pattern for CSS/SCSS/Less files (repeatable: `--input "src/**/*.css" --input "lib/**/*.css"`). Globs are relative to the working directory; a glob that matches no file at all is an error (as it is for `--usage` and `--refs-source`) |
| `--output` | Output file. `.ts` → TypeScript, `.js`/`.mjs`/`.cjs` → JavaScript or CommonJS + a matching `.d.ts`/`.d.mts`/`.d.cts` alongside, `.d.ts` → the declarations alone, `.json` → [design tokens](/guide/design-tokens). Its directories are created as needed; a path that is one of the `--input` files is refused (compared by real path, so a different case or a symlink is caught too), so a stylesheet is never overwritten |
| `--exclude` | Glob pattern for files to exclude (repeatable: `--exclude "**/a/**" --exclude "**/b/**"`). A negated `--input` glob excludes too: `--input "!**/vendor/**"` |
| `--prefix` | Prefix for generated keys: `--prefix theme` → `themeColorPrimary` |
| `--naming` | Key naming — see [Naming conventions](/guide/naming-conventions). Another spelling of one (`snake_case`, `PascalCase`) is rejected with a hint at the value to use |
| `--selector` | Extra CSS selector to scan for variables (repeatable: `--selector ".dark" --selector "[data-theme='dark']"`) |
| `--theme` | Named theme block (repeatable: `--theme dark='[data-theme="dark"]'`) — see [Theme values](/guide/supported-formats#theme-values) |
| `--group` | Nest keys by each variable's first hyphen segment — see [Grouped output](#grouped-output) |
| `--helpers` | Also emit the `CssVarRef` type and typed `getCssVar`/`setCssVar`/`withFallback`/`varName` helpers — see [Usage examples](/guide/usage#reading-and-writing-at-runtime) |
| `--prune` | Drop generated vars with no detected `cssVars.<key>` usage — see [Pruning unused variables](#pruning-unused-variables) |
| `--prune-check` | Like `--prune`, but only reports without writing; exits 1 if any are found. Doesn't need `--output`. Useful in CI |
| `--lint-refs` | Report `var()` references to undeclared variables — see [Linting var() references](#linting-var-references) |
| `--refs-ignore` | Name or `--prefix-*` pattern for `--lint-refs` to skip (repeatable) |
| `--refs-source` | Source files whose `var()` references `--lint-refs` checks too (repeatable) — see [below](#in-source-files) |
| `--usage` | Glob of source files to scan for `cssVars` usage, for `--prune`/`--prune-check` (repeatable) |
| `--usage-exclude` | Glob of source files to exclude from the usage scan (repeatable) |
| `--watch` | Watch the `input` files (and, with `--prune`, the `--usage` files) and regenerate on change |
| `--check` | Check whether the output is up to date without writing; exits 1 if it would differ. Useful in CI. Can't be combined with `--watch`. |
| `--format` | Output of `--check`, `--prune-check` and `--lint-refs`: `text` (default), `github` (GitHub Actions annotations) or `json` (one machine-readable object) — see [Machine-readable output](#machine-readable-output). Only works with those three modes, and not with `--watch` |
| `--version`, `-v` | Print the version number and exit |
| `--help`, `-h` | Print all options and exit. An unknown option or a stray argument (such as an unquoted glob the shell expanded) is an error |

CLI flags override values from the config file.

## Config file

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

### Multiple targets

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
- `--watch` watches each target's `input` (and `usage`, with `prune`) and regenerates only that target on change.
- Flags that set options (`--input`, `--naming`, `--group`, ...) can't be combined with an array config — set them per target instead. Mode flags (`--watch`, `--check`, ...) work as usual.

## Grouped output

Passing `--group` (or `group: true`) nests keys under an object named after each variable's first hyphen segment, instead of a flat object:

```css
:root {
  --color-primary: #3b82f6;
  --color-secondary: #64748b;
  --spacing-md: 8px;
  --radius: 4px;
}
```

```ts
export const cssVars = {
  color: {
    primary: 'var(--color-primary)',
    secondary: 'var(--color-secondary)',
  },
  spacing: {
    md: 'var(--spacing-md)',
  },
  radius: 'var(--radius)', // no hyphen — stays top-level
} as const;
```

Notes:
- A variable with no hyphen in its name (e.g. `--radius`) has nothing to group by and stays top-level.
- If a standalone variable's key collides with a group (e.g. both `--color` and `--color-primary` exist), the group wins and the standalone entry is dropped, with a warning.
- `group` can't be combined with `prefix`.
- The `CssVarName` type export is omitted in grouped mode, since `keyof typeof cssVars` would only cover group/top-level names, not individual variables.

## Pruning unused variables

`--prune` scans your source files for `cssVars.<key>` (dot access), `cssVars['<key>']`/`cssVars["<key>"]` (bracket access) or `const { <key> } = cssVars` (destructuring) usage — optional chaining (`cssVars?.<key>`) included — and drops any generated variable it didn't find a match for:

```sh
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts --prune --usage "src/**/*.{ts,tsx}"
```

```
css-typed-vars: pruned 2 unused variable(s): --legacy-shadow, --old-radius
```

`--prune-check` does the same scan but only reports — it doesn't write anything, and exits `1` if any unused variable is found. Useful as a CI lint step without touching the generated file:

```yaml
# .github/workflows/ci.yml
- run: npx css-typed-vars --prune-check --usage "src/**/*.{ts,tsx}"
```

This is a textual scan, not a full parser, so it has limitations worth knowing:

- Destructuring is read one level deep — `const { colorPrimary, gap: g } = cssVars`, or `const { primary } = cssVars.color` with `--group` — including with a type annotation after the pattern (`const { colorPrimary }: Props = cssVars`). A nested pattern (`{ color: { primary } }`), a `...rest` element and a destructured function parameter aren't read.
- When the object is used as a whole — passed as a bare value (`console.log(cssVars)`, `JSON.stringify(cssVars)`, `for (const k in cssVars)`, `Reflect.get(cssVars, k)`, `const all = cssVars`), indexed with a computed key (`cssVars[key]`), spread (`{ ...cssVars }`) or enumerated (`Object.keys(cssVars)`, `Object.values`, `Object.entries`) — any variable may be in use, so nothing is pruned or reported. The same goes for one group with `--group`: `cssVars.color[shade]` keeps the whole `color` group.
- A renamed import (`import { cssVars as vars } from './cssVars'`) is followed within the file that declares it, but not a re-export under another name or an assignment (`const v = cssVars`).
- A match inside a comment or string still counts as "used".

With `--group`, a grouped variable counts as used when it's accessed as `cssVars.<group>.<key>` (dot or bracket access), or when its whole group is referenced as `cssVars.<group>` without further access — e.g. `Object.values(cssVars.color)` keeps every `--color-*` variable.

When in doubt, run `--prune-check` first to review what it would remove before turning on `--prune` for real. `--prune`/`--prune-check` require `--usage`.

## Linting var() references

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

### In source files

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

## Using --check in CI

`--check` computes the output in memory and compares it against what's already on disk, without writing anything. Add it to CI to catch a `cssVars.ts` that's out of sync with its CSS source (someone forgot to regenerate before committing):

```yaml
# .github/workflows/ci.yml
- run: npx css-typed-vars --check
```

It exits `1` if the file would differ (or doesn't exist yet), and `0` if it's up to date.

## Machine-readable output

`--check`, `--prune-check` and `--lint-refs` print their human-readable output by default (`--format text`). `--format github` turns their findings into GitHub Actions annotations, and `--format json` prints a single JSON object on stdout — nothing else. The exit code is the same as in the text format.

### GitHub Actions

```yaml
# .github/workflows/ci.yml
- run: npx css-typed-vars --check --format github
- run: npx css-typed-vars --lint-refs --format github
```

Each lint issue becomes an annotation on the file — `::error file=<path>,line=<n>,col=<n>::<message>`, or `::warning` for a reference that has a fallback. A stale or missing output becomes `::error file=<output>::<message>`; `--prune-check` reports its unused variables the same way, with `::error::<message>` when the target has no output. `%`, `\r` and `\n` in a path or message are escaped as `%25`, `%0D` and `%0A`, and a path also escapes `:` and `,` as `%3A` and `%2C`, as GitHub requires: both would end the property value.

### JSON

`--format json` prints one object, so it can be piped straight into `jq` or a script:

```sh
npx css-typed-vars --prune-check --usage "src/**/*.{ts,tsx}" --format json | jq -r '.unused[].name'
```

```json
{ "mode": "prune-check", "ok": false, "unused": [{ "key": "oldRadius", "name": "--old-radius" }] }
```

The contract, by mode:

- `--check` — `{ "mode": "check", "ok": boolean, "targets": [{ "output": string, "status": "current" | "missing" | "stale" }] }`. One entry per target, in config order. `missing` means the output (or its `.d.ts` sidecar) doesn't exist; `stale` means it exists but its content differs.
- `--lint-refs` — `{ "mode": "lint-refs", "ok": boolean, "issues": [{ "file": string, "line": number, "column": number, "severity": "error" | "warning", "name": string, "message": string }] }`. `file` is relative to the working directory, with `/` separators; `name` is the custom property name (`--color-primary`). `ok` is `false` only when an issue has `severity: "error"` — a reference with a fallback is a `warning`, as in the text output.
- `--prune-check` — `{ "mode": "prune-check", "ok": boolean, "unused": [{ "key": string, "name": string }] }`. `name` is the CSS custom property (`--old-radius`); `key` is the key it would generate — `oldRadius`, or `old.radius` with `--group`.

With an array config, `targets`, `issues` and `unused` collect the results of every target. An invalid `--format` value, or a combination without a reporting mode (or with `--watch`), is a usage error: a plain message on stderr and exit `1`, as with any other flag.
