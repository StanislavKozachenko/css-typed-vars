---
description: "How css-typed-vars fits next to hand-written var() strings, SCSS/Less variables, CSS-in-JS, typed CSS Modules and design-token pipelines."
---

# How it compares

`css-typed-vars` types the boundary between stylesheets and TypeScript. It isn't a styling solution, a preprocessor or a token pipeline — it reads the CSS you already have.

| Where your variables live | What you get | How it fits |
|---|---|---|
| Hand-written `var(--name)` strings | No compile-time check: a rename fails in the browser | Replace the strings with `cssVars.name` — the reason this tool exists |
| SCSS `$name` / Less `@name` | Resolved by the preprocessor; never reach the browser as custom properties | Keep them for build-time math; expose runtime theming as custom properties, which this tool types |
| CSS custom properties in `:root` / `@theme` | Strings in TS, checked only at runtime | This tool: typed keys, `@default` hover, `--check` in CI |
| CSS-in-JS (styled-components, emotion, vanilla-extract) | Values live in TS already | Complementary. This tool is for the CSS files you keep; it doesn't replace runtime styling |
| Typed CSS Modules generators | Class names are typed; custom properties stay strings | Use both: one types `styles.card`, the other types `cssVars.colorPrimary` |
| Design-token pipelines (Style Dictionary, Tokens Studio) | Tokens are the source, CSS is generated | Complementary: this tool reads the generated CSS and can also write [DTCG JSON](/guide/design-tokens) |

## What it deliberately doesn't do

- It doesn't resolve `var()` chains or compute values: a generated key is always the literal `'var(--name)'`, because that's what you get at runtime.
- It doesn't rewrite stylesheets or prune CSS files; `--prune` only drops keys from the generated output.
- It doesn't read Sass/Less variables as values — only CSS custom properties and `@property` rules. A `$color` that never becomes `--color` isn't visible to the browser.
- It runs at build time, not in the browser: no runtime, no polyfill, no dependency in your bundle.
