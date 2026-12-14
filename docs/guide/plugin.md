---
description: "Use css-typed-vars as a Vite, webpack, Rollup or esbuild plugin: a typed virtual module for your CSS custom properties, updated by the dev server."
---

# Plugin

No file is generated — CSS variables are served as a virtual module directly by your bundler. Import from `css-typed-vars/vars` in your source code.

TypeScript types are written to `node_modules/css-typed-vars/dist/generated.d.ts` (and `generated.d.cts`, for a CommonJS project) automatically on each build or dev server start. Where that location is not writable (Yarn PnP, a read-only or immutable store), the plugin writes the same types as an ambient module to `.css-typed-vars/vars.d.ts` instead and says so: add `.css-typed-vars/*.d.ts` to `include` in `tsconfig.json`.

## Vite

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

In dev mode, adding, editing or removing a file matched by `input` (minus `exclude`) triggers a rescan and a full page reload automatically. Files outside the Vite root (`../shared/*.css` in a monorepo) are watched too. With `prune`, so does a change to a source file matched by `usage`, so a newly used variable shows up in the declaration file right away.

In watch builds (`vite build --watch`, `rollup --watch`, `webpack --watch`, esbuild's `context.watch()`), editing a file matched by `input` (or, with `prune`, by `usage`) triggers a rebuild. A newly created file is picked up on the next rebuild.

## webpack

```js
// webpack.config.js
import cssTypedVars from 'css-typed-vars/webpack';

export default {
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
};
```

## Rollup

```js
// rollup.config.js
import cssTypedVars from 'css-typed-vars/rollup';

export default {
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
};
```

## esbuild

```js
import cssTypedVars from 'css-typed-vars/esbuild';

await esbuild.build({
  plugins: [cssTypedVars({ input: 'src/styles/**/*.{css,scss}' })],
});
```

## Next.js (webpack)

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

## Turbopack

Turbopack does not yet have a public plugin API for virtual modules. Use the [CLI](/guide/cli) instead:

```json
{
  "scripts": {
    "dev": "css-typed-vars && next dev --turbo",
    "build": "css-typed-vars && next build"
  }
}
```

## Plugin options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `input` | `string \| string[]` | — | Glob pattern for CSS/SCSS/Less files |
| `exclude` | `string \| string[]` | — | Glob pattern(s) for files to exclude. A negated `input` glob (`'!**/vendor/**'`) excludes too |
| `prefix` | `string` | — | Prefix for generated keys: `'theme'` → `themeColorPrimary` |
| `naming` | `'camelCase' \| 'snake' \| 'kebab' \| 'constant' \| 'pascal'` | `'camelCase'` | Key naming convention — see [Naming conventions](/guide/naming-conventions) |
| `selectors` | `string[]` | — | Extra CSS selectors to scan, e.g. `['.dark', '[data-theme="dark"]']` |
| `themes` | `Record<string, string>` | — | Theme name → selector or `@media` prelude — see [Theme values](/guide/supported-formats#theme-values) |
| `group` | `boolean` | `false` | Nest keys by each variable's first hyphen segment, e.g. `cssVars.color.primary` — see [Grouped output](/guide/cli#grouped-output). Can't be combined with `prefix` |
| `helpers` | `boolean` | `false` | Also export the `CssVarRef` type and `getCssVar`/`setCssVar`/`withFallback`/`varName` helpers from `css-typed-vars/vars` — see [Usage examples](/guide/usage#reading-and-writing-at-runtime) |
| `prune` | `boolean` | `false` | Drop vars with no detected `cssVars.<key>` usage — see [Pruning unused variables](/guide/cli#pruning-unused-variables). Requires `usage` |
| `usage` | `string \| string[]` | — | Glob(s) of source files to scan for `cssVars` usage, for `prune` |
| `usageExclude` | `string \| string[]` | — | Glob(s) of source files to exclude from the usage scan |
| `dts` | `string \| false` | inside `node_modules` | Path to write type declarations. `false` to skip. The default falls back to `.css-typed-vars/vars.d.ts` where the package's own directory is not writable |
| `tokens` | `string` | — | Also write a [design tokens (DTCG)](/guide/design-tokens) JSON file to this path |
