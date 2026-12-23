---
description: "The css-typed-vars Node.js API: generate, checkGenerated, findUnusedVars, findUndefinedRefs, defineConfig and the lower-level exports."
---

# Programmatic API

```ts
import { generate } from 'css-typed-vars';

await generate({
  input: 'src/styles/**/*.{css,scss}',
  output: 'src/cssVars.ts',  // or 'src/cssVars.js' → .js + .d.ts, or 'tokens.json' → design tokens
  exclude: ['**/vendor/**'],
  prefix: 'theme',
  naming: 'snake',           // 'camelCase' | 'snake' | 'kebab' | 'constant' | 'pascal'
  selectors: ['.dark', '[data-theme="dark"]'],
  themes: { dark: '[data-theme="dark"]' }, // per-theme values as @theme JSDoc tags — see Supported formats
  group: false,              // nest keys by first hyphen segment, e.g. cssVars.color.primary — see CLI docs
  helpers: false,            // also emit getCssVar/setCssVar/withFallback/varName helpers
  prune: false,              // drop vars with no detected cssVars.<key> usage — see CLI docs
  usage: 'src/**/*.{ts,tsx}',
});
```

`generate()` resolves to `true` if it wrote anything. An output file whose content wouldn't change is left untouched, so regenerating doesn't wake up `tsc --watch`, a dev server or your editor for nothing.

## checkGenerated

`checkGenerated(options)` takes the same options and returns `Promise<boolean>` — `true` if the existing output already matches what would be generated, without writing anything. This is what `--check` does on the CLI.

```ts
import { checkGenerated } from 'css-typed-vars';

const upToDate = await checkGenerated({
  input: 'src/styles/**/*.{css,scss}',
  output: 'src/cssVars.ts',
});

if (!upToDate) {
  throw new Error('cssVars.ts is out of date — run the generator.');
}
```

## findUnusedVars

`findUnusedVars(options)` takes `input`/`exclude`/`selectors`/`themes`/`prefix`/`naming`/`group`/`usage`/`usageExclude` and returns `Promise<string[]>` — the CSS variable names with no detected `cssVars.<key>` usage, without writing or pruning anything. This is what `--prune-check` does on the CLI — see [Pruning unused variables](/guide/cli#pruning-unused-variables) for how the usage scan works and its limitations.

```ts
import { findUnusedVars } from 'css-typed-vars';

const unused = await findUnusedVars({
  input: 'src/styles/**/*.{css,scss}',
  usage: 'src/**/*.{ts,tsx}',
});

if (unused.length > 0) {
  throw new Error(`Unused CSS variables: ${unused.join(', ')}`);
}
```

## findUndefinedRefs

`findUndefinedRefs({ input, exclude?, refsIgnore?, refsSource? })` returns `Promise<FileReference[]>` — every `var(--name)` reference in the input whose `--name` isn't declared anywhere in it, with `file`, `line`, `column` and `hasFallback`. With `refsSource`, `var()` references in those source files are checked too. This is what `--lint-refs` does on the CLI — see [Linting var() references](/guide/cli#linting-var-references).

```ts
import { findUndefinedRefs } from 'css-typed-vars';

const refs = await findUndefinedRefs({ input: 'src/**/*.css', refsIgnore: ['--tw-*'] });
for (const ref of refs.filter((r) => !r.hasFallback)) {
  console.log(`${ref.file}:${ref.line}:${ref.column} var(${ref.name})`);
}
```

## defineConfig

`defineConfig(config)` returns its argument unchanged — it only exists to type a CLI config file (a single target or an array of them), so a typo in an option name or value is caught by your editor. The `Config` type (`Partial<GenerateOptions>`) is exported too.

```ts
// css-typed-vars.config.ts
import { defineConfig } from 'css-typed-vars';

export default defineConfig({ input: 'src/styles/**/*.css', output: 'src/cssVars.ts' });
```

## Lower-level exports

```ts
import {
  parseVarNames,         // (css: string, selectors?: string[], syntax?) => string[]
  parseVarDeclarations,  // (css: string, selectors?: string[], syntax?) => Map<string, string>
  parsePropertyRules,    // (css: string, syntax?) => Map<string, PropertyRule>
  parseThemedDeclarations, // (css, selectors, themes, syntax?) => ThemedDeclarations
  scanVarNames,          // (patterns, exclude?, selectors?) => Promise<string[]>
  scanVarDeclarations,   // (patterns, exclude?, selectors?) => Promise<Map<string, string>>
  scanCss,               // (patterns, exclude?, selectors?, themes?) => Promise<{ declarations, properties, themes, docs, files }>
  scanUsedKeys,          // (patterns, exclude?) => Promise<Set<string>>
  scanReferences,        // (patterns, exclude?) => Promise<{ references, declared, files }>
  parseVarReferences,    // (css, syntax?) => VarReference[]
  parseDeclaredNames,    // (css, syntax?) => Set<string>
  generateCode,          // (varNames, options?: GeneratorOptions) => string
  generateJs,            // ESM output
  generateCjs,           // CommonJS output (module.exports)
  generateDeclaration,
  generateTokens,        // (varNames, options?) => string — DTCG JSON, see Design tokens
} from 'css-typed-vars';
```

The `parse*` functions take the `syntax` of the text: `'scss'` (default), `'less'` or `'css'`. Pass `'css'` for a plain `.css` file, where `//` doesn't start a comment. The `scan*` functions go by each file's extension.

`generateCode`/`generateJs`/`generateCjs`/`generateDeclaration` take an options object as the second argument — `{ prefix?, naming?, declarations?, group?, properties?, helpers?, themes?, docs? }` (exported as the `GeneratorOptions` type):

```ts
const { declarations, properties } = await scanCss('src/**/*.css');
const code = generateCode([...declarations.keys()].sort(), { naming: 'snake', declarations, properties });
```

The older positional form `generateCode(varNames, prefix?, naming?, declarations?, group?, properties?)` still works, but is deprecated.

`parseVarDeclarations`/`scanVarDeclarations` return a `Map` from CSS variable name to its declared value — the same data `generate()` uses internally to emit the `@default` JSDoc comments. Useful if you want to build your own tooling on top of the scan.

`parsePropertyRules`/`scanCss` return `@property` rule data (`{ syntax?, inherits?, initialValue? }` per variable) — the same data `generate()` uses to emit `@syntax` comments and enum union types. `scanCss` reads each matched file once and returns both declarations and property rules together, so you don't pay for the file scan twice if you need both.
