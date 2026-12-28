---
description: "Recipes for Next.js, Tailwind CSS v4, CSS Modules, a monorepo, a JavaScript project, Storybook and CI."
---

# Recipes

## Next.js

### webpack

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

```tsx
import { cssVars } from 'css-typed-vars/vars';

export function Card() {
  return <div style={{ color: cssVars.colorPrimary }} />;
}
```

### Turbopack

Turbopack has no public API for a virtual module yet, so the CLI writes the file before the dev server or build starts:

```json
{
  "scripts": {
    "dev": "css-typed-vars && next dev",
    "build": "css-typed-vars && next build"
  }
}
```

That generates once per start. To pick up a stylesheet edit without restarting, run `npx css-typed-vars --watch` in a second terminal (or start it next to `next dev` with `concurrently`).

## Tailwind CSS v4

Variables declared in `@theme { ... }` are read by default, so `--color-brand` becomes `cssVars.colorBrand`.

A dark theme is a normal selector:

```js
// css-typed-vars.config.js
export default {
  input: 'src/**/*.css',
  output: 'src/cssVars.ts',
  themes: { dark: '[data-theme="dark"]' },
};
```

The shorthand in class names is checked too, with the source globs added:

```sh
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.ts \
  --lint-refs --refs-source "src/**/*.{ts,tsx}"
```

Both `bg-[var(--brand)]` and Tailwind v4's `bg-(--brand)` count as references.

## shadcn/ui

`shadcn/ui` puts its tokens in `:root` and overrides them in `.dark`, then maps them to Tailwind in `@theme inline`. Two options beyond `input` and `output` cover the whole file:

```js
// css-typed-vars.config.js
export default {
  input: 'src/app/globals.css',
  output: 'src/cssVars.ts',
  selectors: ['.dark'],          // .dark is not read by default
  themes: { dark: '.dark' },     // keep the dark values apart from @default
};
```

For a `globals.css` with `--background`, `--primary`, `--radius` and the `@theme inline` block above them, the output has both the raw tokens and the Tailwind aliases, with the dark value kept as a JSDoc tag:

```ts
export const cssVars = {
  /**
   * @default oklch(1 0 0)
   * @theme dark oklch(0.145 0 0)
   */
  background: 'var(--background)',
  /** @default var(--background) */
  colorBackground: 'var(--color-background)',
  /** @default 0.625rem */
  radius: 'var(--radius)',
  /** @default calc(var(--radius) - 4px) */
  radiusSm: 'var(--radius-sm)',
} as const;
```

Components keep using `bg-background`: this only types the tokens, it does not change the stylesheet or the utilities.

## CSS Modules

Custom properties are global, so `*.module.css` files are scanned like any other stylesheet:

```js
export default {
  input: 'src/**/*.module.css',
  output: 'src/cssVars.ts',
};
```

`composes` and local class names don't affect the scan: only the `--name: value` declarations are read.

## A monorepo

One target per package, in one run:

```js
// css-typed-vars.config.js
export default [
  { input: 'packages/ui/src/**/*.css', output: 'packages/ui/src/cssVars.ts' },
  { input: 'packages/docs/styles/*.css', output: 'packages/docs/cssVars.ts', naming: 'kebab' },
  { input: 'packages/ui/src/**/*.css', output: 'tokens/ui.json', group: true },
];
```

`--check`, `--prune-check` and `--lint-refs` run for every target and exit `1` if any fails. `--watch` regenerates only the target whose files changed.

## A JavaScript project

Point `--output` at `.js`, `.mjs` or `.cjs` and the CLI writes the module plus a matching declaration file, so editors still autocomplete `cssVars.colorPrimary`:

```sh
npx css-typed-vars --input "src/**/*.css" --output src/cssVars.js  # + src/cssVars.d.ts
```

`.mjs` gets `.d.mts` and `.cjs` gets `.d.cts`; `--output` ending in `.d.ts` writes the declarations alone, for a bundle built another way.

## Storybook

With the Vite builder, add the plugin in `.storybook/main.ts` so stories see the same typed constants as the app:

```ts
import cssTypedVars from 'css-typed-vars/vite';

export default {
  framework: '@storybook/react-vite',
  async viteFinal(config) {
    config.plugins = [...(config.plugins ?? []), cssTypedVars({ input: 'src/styles/**/*.css' })];
    return config;
  },
};
```

Any other builder: run `npx css-typed-vars --watch` alongside Storybook.

## CI

If the generated file is committed, check that it matches the stylesheets:

```yaml
# .github/workflows/ci.yml
name: CSS variables
on: [push, pull_request]

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx css-typed-vars --check
      - run: npx css-typed-vars --lint-refs --refs-source "src/**/*.{ts,tsx}"
```

If it isn't committed, there is nothing to compare with. Generate it before the steps that need it, and the type check fails on a variable that is gone:

```yaml
      - run: npx css-typed-vars
      - run: npx tsc --noEmit
```

`--prune-check --usage "src/**/*.{ts,tsx}"` adds a report of variables no source file references, without removing them.
