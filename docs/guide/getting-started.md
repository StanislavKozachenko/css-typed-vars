---
description: "Install css-typed-vars and get typed TypeScript constants for your CSS custom properties, with the CLI or a bundler plugin."
---

# Getting started

`var(--color-primary)` is just a string. Rename the variable — the error shows up only in the browser.

`css-typed-vars` scans your CSS files and gives you typed constants. Use `cssVars.colorPrimary` instead — TypeScript catches missing variables at compile time.

Each generated key also carries a `/** @default ... */` comment with the property's declared CSS value, so your editor shows it on hover and autocomplete. A value written over several lines (a font stack, a list of shadows) is joined into one.

## Installation

```sh
npm install -D css-typed-vars
```

Requires Node.js 20.19+ or 22.12+.

## Quick setup

Let the CLI find your styles and write the config file:

```sh
npx css-typed-vars --init
```

It writes `css-typed-vars.config.js` with the input glob and output path it detected, then:

```sh
npx css-typed-vars         # generate once
npx css-typed-vars --watch # keep it in sync
```

Or pass the globs directly, without a config file:

```sh
npx css-typed-vars --input "src/styles/**/*.{css,scss}" --output src/cssVars.ts
```

![npx css-typed-vars --init writes a config, then npx css-typed-vars generates src/cssVars.ts](/demo.svg)

## Two approaches

| | CLI | Plugin |
|---|---|---|
| How it works | Generates `cssVars.ts` in your project | Virtual module, no file generated |
| Import | `import { cssVars } from './cssVars'` | `import { cssVars } from 'css-typed-vars/vars'` |
| Watch | `--watch` flag | `vite dev`, browser reloads automatically |
| Works with | Everything | Vite, webpack, Rspack, Rollup, esbuild (not Turbopack) |

See [CLI](/guide/cli) and [Plugin](/guide/plugin) for the full setup of each.

## Quick example

Given this CSS:

```css
:root {
  --color-primary: #3b82f6;
  --spacing-md: 8px;
}
```

`css-typed-vars` generates:

```ts
// generated — do not edit
export const cssVars = {
  /** @default #3b82f6 */
  colorPrimary: 'var(--color-primary)',
  /** @default 8px */
  spacingMd: 'var(--spacing-md)',
} as const;

export type CssVarName = keyof typeof cssVars;
```

Use it anywhere you'd normally write a `var(...)` string — see [Usage examples](/guide/usage).
