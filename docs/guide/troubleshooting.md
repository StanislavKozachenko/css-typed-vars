---
description: "Why a variable is missing, a theme value doesn't show up, the config is ignored, or --check fails — and what to change."
---

# Troubleshooting

## No variables found

- A glob that matches no file is an error, on purpose: an unquoted glob is usually expanded by the shell first, so quote it (`--input "src/**/*.css"`).
- Parentheses in a glob are a group, not part of a name. For a directory such as a Next.js route group, put each one in brackets: `--input "app/[(]marketing[)]/**/*.css"`.
- Only `:root`, `:root[...]`, Tailwind's `@theme`, `@property` and the selectors you add are read. A declaration in `.card { --gap: 4px; }` is not a root variable — add `--selector ".card"` if it should be.
- `--exclude` and a negated input (`--input "!**/vendor/**"`) remove files from the scan. Check that the stylesheet isn't caught by one.

## A theme value doesn't replace `@default`

`@default` always shows the base value. A value from another block is either kept separately or treated as conditional:

- Name the theme to get it as an `@theme` tag: `themes: { dark: '[data-theme="dark"]' }`, or `--theme dark='[data-theme="dark"]'`.
- A declaration inside `@media`, `@supports`, `@container`, `@scope`, `@starting-style` or a nested rule never replaces an unconditional one — it's only used when there is no other value.
- A declaration in `@layer` (and Tailwind's `@theme`) loses to an unlayered one, as in the cascade.
- Between two unlayered declarations, the last file in `input` order wins, then the last in the file.

## A key has an unexpected name

- `naming` changes the case, `prefix` prepends a string, `group` nests by the first hyphen segment. They all apply to the key, not to the CSS property.
- A name that isn't an identifier becomes a quoted key: `--🎨` → `cssVars['🎨']`. Non-ASCII names work: `--café` → `cssVars.café`.
- A name that can't be written without an escape (`--a\:b`) is skipped with a warning. A name *written* with an escape (`--\31 0`) is read as the name it stands for (`--10`).

## `--check` fails in CI

`--check` compares the file's content, not its timestamp. CRLF and LF are treated as the same, so line endings alone don't make it fail. Run the CLI without `--check` to regenerate, then commit the output. If the generated file isn't committed, `--check` always fails, since there is nothing to compare with: generate the file before the type check instead, as in [Recipes](/guide/recipes#ci).

## `cssVars` is empty at runtime

`css-typed-vars/vars` is filled in by the bundler plugin. Code that doesn't go through the plugin gets the package's own empty `cssVars`: every variable is `undefined`, and a warning is printed once.

- Turbopack can't run the plugin, and plain Node.js has no bundler: generate a file with the [CLI](/guide/cli) and import that instead.
- Rspack and tools built on it (Rsbuild) accept `css-typed-vars/webpack` without an error, but it has no effect there: use [`css-typed-vars/rspack`](/guide/plugin#rspack).
- With Vite, webpack, Rspack, Rollup or esbuild, check that the plugin is in the config that builds this code.
- A test runner needs the plugin too: Vitest takes it from the Vite config. Elsewhere, mock the import or use a generated file.

## The plugin's types aren't found

- The plugin writes `node_modules/css-typed-vars/dist/generated.d.ts` on every build or dev-server start. Restart the editor's TypeScript server after the first one.
- Where that file cannot be written (Yarn PnP, a read-only or immutable store), the same types land in `.css-typed-vars/vars.d.ts` as an ambient module, with a warning: add `.css-typed-vars/*.d.ts` to `include` in `tsconfig.json`.
- A type check before the first build, as in a fresh CI checkout, sees placeholder types that accept any key — see [Types before the first build](/guide/plugin#types-before-the-first-build).
- A CommonJS project gets `generated.d.cts`; both exist after a build.
- `dts: false` turns the writing off, and `dts: '<path>'` moves it — point a `paths` entry in `tsconfig.json` at the same path, as in [Types before the first build](/guide/plugin#types-before-the-first-build).
- `getCssVar`/`setCssVar` need the `DOM` lib in `tsconfig`; `withFallback` and `varName` don't.

## The config file is ignored

- The CLI looks in the working directory, in order: `.js`, `.mjs`, `.cjs`, `.ts`/`.mts`, `.json`. Point at another file with `--config <file>`.
- A `.ts`/`.mts` config needs a Node.js version that strips types natively (22.18+ or 23.6+). On an older Node, use `.js`, `.mjs`, `.cjs` or `.json`.
- A config that imports `defineConfig` from `css-typed-vars` needs the package installed in the project: with a bare `npx css-typed-vars` it fails to load (`Cannot find package 'css-typed-vars'`). Install the package, or type the file with a `/** @type {import('css-typed-vars').Config} */` comment instead, as `--init` does.
- An unknown key is a warning with the closest option suggested; an option of the wrong type is an error.
- Flags override the config, and option flags can't be combined with an array config — set them per target instead.

## `--watch` doesn't react

- It watches the `input` files, plus the `usage` files only with `--prune`. A source file edited without `--prune` doesn't trigger a rebuild.
- The generated output is ignored even when a `usage` glob matches it.
- Globs are relative to the working directory; a watched file must match the same `exclude` rules as the scan.

## `--prune` removed too much, or nothing

The usage scan is textual. When the whole object may be in use — `console.log(cssVars)`, `{ ...cssVars }`, `Object.keys(cssVars)`, `cssVars[key]`, `const all = cssVars` — nothing is pruned or reported. A renamed import is followed inside the file that declares it, but not a re-export or `const v = cssVars`. A match in a comment or string still counts as used. Run `--prune-check` first to see the list without writing.

## `--lint-refs` flags a variable set elsewhere

A variable is declared if any input file declares it in any block or registers it with `@property`, and — with `--refs-source` — if a source file sets it (`setProperty`, a style object, a `style` attribute, a Tailwind arbitrary property). Everything else needs `--refs-ignore`:

```sh
npx css-typed-vars --lint-refs --refs-ignore "--tw-*" --refs-ignore --app-height
```

Interpolated names (`var(--color-#{$name})`, `` `var(--color-${name})` ``) aren't one variable and are skipped.

## `--group` dropped a variable

With `--group`, a variable whose key is also a group name would be both a value and an object, so it's dropped with a warning. Rename the variable, or use `--prefix` instead of `--group`. The two can't be combined.

## The output path is refused

An `--output` that is one of the `--input` files is refused, compared by real path, so a different case or a symlink is caught too. Choose an output that isn't a stylesheet.
