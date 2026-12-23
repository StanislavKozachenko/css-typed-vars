---
description: "Move from hand-written var() strings, SCSS/Less variables or another codegen to typed CSS variables without a rewrite."
---

# Migrating

Nothing has to be rewritten in one go: a generated key is the same string you wrote by hand (`'var(--color-primary)'`), so typed and hand-written references can live in the same file. Pick the starting point below.

## From hand-written `var()` strings

1. Detect the styles and write a config:

   ```sh
   npx css-typed-vars --init
   npx css-typed-vars          # writes src/cssVars.ts
   ```

2. Import the generated object and replace `var()` strings where you touch the code:

   ```diff
   - element.style.color = 'var(--color-primary)'
   + element.style.color = cssVars.colorPrimary
   ```

3. Find the hand-written references to variables that don't exist:

   ```sh
   npx css-typed-vars --lint-refs --refs-source "src/**/*.{ts,tsx}"
   ```

   A reference without a fallback is an error, one with a fallback is a warning. A reference to a declared variable isn't reported, so to list the strings the migration has not reached, search for `var(--` in your source files. `--refs-ignore` skips names the tool cannot know about (`--radix-*` from a component library).

4. Keep it true in CI:

   ```sh
   npx css-typed-vars --check                    # the generated file matches the CSS
   npx css-typed-vars --lint-refs --refs-source "src/**/*.{ts,tsx}"
   ```

Commit the generated file or regenerate it during the build — both work. `--check` is for a committed file: it fails when the copy is stale.

## From SCSS or Less variables

A `$color` or `@color` is resolved by the preprocessor and never reaches the browser, so there is nothing to type until it becomes a custom property. Keep the build-time math in Sass and expose what the runtime needs:

```scss
$brand: #0af;

:root {
  --color-primary: #{$brand};
  --space-md: #{$space * 2};
}
```

Then type `--color-primary` like any other custom property. Variables that stay inside the preprocessor (breakpoints, arithmetic) are not lost: they simply do not belong to the CSS↔TypeScript boundary.

## From another codegen

If a script or a token pipeline already writes a TypeScript file, point `output` at that path (or delete the old file) and keep the import path in your code:

```ts
// css-typed-vars.config.ts
import { defineConfig } from 'css-typed-vars';

export default defineConfig({
  input: 'src/styles/**/*.css',
  output: 'src/styles/tokens.ts', // what the old script wrote
});
```

The generated shape is a `cssVars` object with a key per variable, plus `CssVarName`. If the old file exported nested objects, use [`group`](/guide/cli#grouped-output); if it used a prefix, use `prefix` in the config or [`--prefix`](/guide/cli#flags) on the command line.

Going the other way is supported too: `--output tokens.json` writes [DTCG](/guide/design-tokens), which Style Dictionary and Tokens Studio read.

## Common stops

- **Theme values are empty.** `.dark` is not read by default: add it with `--selector .dark` (or `selectors` in the config), and name it with `--theme dark=.dark` to get [`@theme dark`](/guide/supported-formats#theme-values) JSDoc tags.
- **A conditional value won.** A declaration inside `@media`, `@supports` or a nested rule does not replace an unconditional one; it is used only when the variable has no other value. This follows the cascade — see [A theme value doesn't replace `@default`](/guide/troubleshooting#a-theme-value-doesnt-replace-default).
- **The plugin needs types but `node_modules` is read-only.** Yarn PnP and immutable stores get an ambient module in `.css-typed-vars/`; see [Troubleshooting](/guide/troubleshooting#the-plugins-types-arent-found).
- **A key is missing from the output.** Either the variable is declared in a selector that is not scanned, or two names map to the same key — the CLI warns about the second one on every run.
