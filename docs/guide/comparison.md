---
description: "How css-typed-vars fits next to typed CSS Modules, vanilla-extract, Tailwind CSS v4, Style Dictionary, Tokens Studio, open-props and PostCSS plugins."
---

# How it compares

`css-typed-vars` types the boundary between stylesheets and TypeScript. It isn't a styling solution, a preprocessor or a token pipeline — it reads the CSS you already have.

| Where your variables live | What you get | How it fits |
|---|---|---|
| Hand-written `var(--name)` strings | No compile-time check: a rename fails in the browser | Replace the strings with `cssVars.name` — the reason this tool exists |
| SCSS `$name` / Less `@name` | Resolved by the preprocessor; never reach the browser as custom properties | Keep them for build-time math; expose runtime theming as custom properties, which this tool types |
| CSS custom properties in `:root` / `@theme` | Strings in TS, checked only at runtime | This tool: typed keys, `@default` hover, `--check` in CI |
| CSS-in-JS | Values live in TS already | Complementary. This tool is for the CSS files you keep; it doesn't replace runtime styling |
| Typed CSS Modules | Class names are typed; custom properties stay strings | Use both: one types `styles.card`, the other types `cssVars.colorPrimary` |
| Design tokens | Tokens are the source, CSS is generated | Complementary: this tool reads the generated CSS and can also write [DTCG JSON](/guide/design-tokens) |

## Tools that solve a neighbouring problem

None of these is a competitor: each solves a different half of the same job. The only thing `css-typed-vars` replaces is the hand-written `var()` string.

- **`typed-scss-modules` and `typed-css-modules`** generate `.d.ts` for CSS Modules class names. `styles.card` becomes typed; `var(--color-primary)` inside the stylesheet stays a string. The two are meant to run side by side.
- **`vanilla-extract`** authors the styles themselves in TypeScript, so the variables are typed where they are written. Where your CSS already lives in `.css` files, this tool types it without moving it.
- **Tailwind CSS v4** is read as-is: variables declared in `@theme` become keys, including the ones Tailwind generates for utilities (`--color-*`, `--radius-*`), and `bg-(--brand)` counts as a reference for [`--lint-refs`](/guide/cli#linting-var-references). Tailwind keeps generating the utilities.
- **Style Dictionary and Tokens Studio** make tokens the source and CSS the output. This tool reads that output, and can write [W3C Design Tokens (DTCG)](/guide/design-tokens) back out when the CSS is the source instead.
- **`open-props`** ships a ready-made set of custom properties. It provides the variables; this tool types them like any other.
- **PostCSS plugins** (`postcss-custom-properties` and the like) transform custom properties at build time. They rewrite CSS and produce no TypeScript types.

## What it deliberately doesn't do

- It doesn't resolve `var()` chains or compute values: a generated key is always the literal `'var(--name)'`, because that's what you get at runtime.
- It doesn't rewrite stylesheets or prune CSS files; `--prune` only drops keys from the generated output.
- It doesn't read Sass/Less variables as values — only CSS custom properties and `@property` rules. A `$color` that never becomes `--color` isn't visible to the browser.
- It runs at build time, not in the browser: no runtime, no polyfill, no dependency in your bundle.

## Moving to it

[Migrating](/guide/migrating) covers the three starting points — hand-written `var()` strings, SCSS/Less variables and another codegen — because each one stops at a different place.
