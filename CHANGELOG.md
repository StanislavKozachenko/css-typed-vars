# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.23.0] - 2026-12-31

### Added

- add a `css-typed-vars/rspack` entry for Rspack and Rsbuild

### Changed

- describe the setup for Rspack and Rsbuild

---


## [0.22.1] - 2026-12-31

### Fixed

- pick up changes made while --watch is starting

### Changed

- say that the webpack plugin has no effect in Rspack

---


## [0.22.0] - 2026-12-28

### Added

- warn once when css-typed-vars/vars is loaded without the plugin

### Changed

- explain an empty cssVars at runtime

---


## [0.21.2] - 2026-12-28

### Fixed

- keep watching a directory that is replaced at once
- read an absolute glob below a directory with parentheses or brackets
- update the variables in every Vite environment when a stylesheet changes
- read a JSON config that starts with a byte order mark
- pick up a new stylesheet in a webpack build with a warm cache
- serve the variables to server-rendered code in Vite's dev server

### Changed

- cover types before the first build and webpack in Next.js 16
- have esbuild call the plugin for its own import only

---


## [0.21.1] - 2026-12-23

### Fixed

- don't report a decrement such as y-(--i) as a variable
- leave installed packages out of the project-wide glob --init writes
- keep watching a directory that is created or comes back later
- apply a **/ exclude to files outside the working directory
- read an input glob written with backslashes, or a file path with brackets
- write an --init config that loads in a CommonJS package

### Changed

- correct the migration, CI and programmatic API guides
- mention the exclude --init writes
- don't watch directories whose whole content is excluded
- say that the package type picks the syntax of a .js config

---


## [0.21.0] - 2026-12-22

### Added

- declare eslint 8.40+ as an optional peer dependency

### Fixed

- accept any installed eslint as the optional peer
- don't crash on a file with a lone CR or U+2028
- read input as the CLI does
- don't overflow the stack at 100,000+ variables or findings
- write a long report in full when stdout is a pipe
- fail when input matches no files

### Changed

- say a negated glob excludes files from the ESLint rule's input
- name the ESLint versions the plugin supports
- say the ESLint rule fails when input matches no files
- build the docs on pull requests that touch them

---


## [0.20.0] - 2026-12-21

### Added

- count a variable the linted file sets itself as declared
- add no-undefined-var rule for var() and Tailwind shorthands
- write the types outside node_modules when it is read-only (#336)
- add github and json report formats (#332)

### Fixed

- read an absolute glob in the rule's input
- warn once, with the reason, when the types can't go into node_modules
- make require('css-typed-vars/eslint') the plugin itself

### Changed

- keep a JSX style object out of inline code in the ESLint guide
- say the ESLint rule counts what the linted file sets
- say the ESLint rule's input may be an absolute glob
- show the ESLint plugin in a CommonJS config
- say when the ESLint rule sees a new stylesheet
- walk the input globs once for a run, not once per linted file
- compare with named tools, add a migration guide and a shadcn/ui recipe (#338)

---


## [0.19.0] - 2026-12-14

### Added

- treat a declaration in an @scope rule as conditional
- read `selectors` blocks inside a theme's @media into that theme

### Fixed

- keep a } inside an unquoted url() in the value
- read :root, @theme, @property and its descriptors in any letter case
- write an --init config that loads without the package installed

### Changed

- say keywords are read in any case and names aren't
- list @scope among the conditional rules
- say an @media theme reads :root, @theme and selectors blocks
- show the config --init writes and why it has no import

---


## [0.18.0] - 2026-12-14

### Added

- add --init to write a config file

### Fixed

- don't match a selector inside an escaped or longer name

### Changed

- look up conditional, nested and theme ranges by binary search
- remove the header divider
- keep the header hairline continuous
- brand the site and soften the header divider
- replace the logo with a brace and a check
- add recipes, comparison and troubleshooting
- lead with --init in the README and the guides

---


## [0.17.3] - 2026-12-10

### Fixed

- reject empty selectors and theme selectors
- stop rescanning for */ after an unclosed block comment

### Changed

- bump actions to the current majors, off the deprecated Node 20 runtime

---


## [0.17.2] - 2026-12-10

### Fixed

- match attribute spellings inside parens, namespaced names and flag case
- read a negated exclude as no exclusion, like the scan
- treat CRLF line endings as up to date when checking the output
- match theme selectors spelled with other quotes or spacing

---


## [0.17.1] - 2026-12-10

### Fixed

- read :host(.dark), ignore a descendant of an :is() list

### Changed

- say when a selector inside a pseudo-class is its block

---


## [0.17.0] - 2026-12-09

### Added

- emit @property-only variables

### Fixed

- keep a space where a comment was
- keep // in CSS values
- keep theme variables declared only in nested rules
- keep !important inside a conditional block

---


## [0.16.3] - 2026-12-09

### Fixed

- keep shared theme blocks and ignore nested theme rules
- compare real paths for the input/output guard
- make an empty glob match an error
- read typed destructuring and bare cssVars mentions
- emit own __proto__ keys and stop prototype pollution
- emit CommonJS for .cjs and matching declaration files
- fall back to the nearest doc when the winner has none
- keep a selector subject inside :is()/:where()

---


## [0.16.2] - 2026-12-09

### Fixed

- take the doc comment from the winning declaration
- ignore a descendant of :root

### Changed

- match declarations without a lookbehind
- collect the group warning's lists without copying them

---


## [0.16.1] - 2026-12-08

### Fixed

- make require() of a plugin entry return the plugin
- type the webpack plugin, which was any
- give CommonJS importers their own type declarations
- reject a config option of the wrong type instead of crashing
- keep watching a directory that is removed and created again
- pick the default value in source order, an unlayered or !important one first

### Changed

- check out the whole history for the docs' last-updated dates
- give the CI token read-only permissions
- add a sitemap, canonical links and link-preview metadata to the site
- show a quick example first in the README and complete the package metadata
- mention the declaration file written for CommonJS projects
- describe which declaration gives the default value
- don't parse a file again when a rescan finds it unchanged
- map positions by binary search and mask strings in one pass
- strip comments in linear time

---


## [0.16.0] - 2026-12-02

### Added

- warn when --group leaves a variable out
- read custom properties with non-ASCII or escaped names

### Fixed

- write declarations, not code, to a .d.ts output
- don't read a block or declaration inside a string or url()
- refuse an output that is one of the input files
- report an output path that can't be written in one line

### Changed

- mention the warning for a variable left out by --group
- describe non-ASCII and escaped names
- list .d.ts among the output formats
- note that the output can't be one of the input files

---


## [0.15.0] - 2026-12-01

### Added

- warn when an input, usage or refsSource glob matches no files

### Fixed

- keep every variable when cssVars is used as a whole
- keep the default value over one from an @starting-style rule

### Changed

- mention the warning for a glob that matches no files
- note that using cssVars as a whole keeps every variable
- list @starting-style among the conditional rules

---


## [0.14.0] - 2026-11-30

### Added

- suggest the naming convention for an invalid --naming value

### Fixed

- join a value written over several lines into one
- read a negated input glob as an exclusion when watching
- keep the default value over one from an @media or nested rule

### Changed

- mention the hint for an invalid --naming value
- note that a multi-line value is joined into one line
- mention negated input globs
- describe how conditional declarations affect the default value

---


## [0.13.1] - 2026-11-27

### Fixed

- count destructured and optionally chained keys as used
- skip var() names cut short by an interpolation
- don't read a nested selector with -- as a variable

### Changed

- describe the commit types the CHANGELOG is built from
- describe destructuring in the --prune usage scan
- note that --lint-refs skips interpolated var() names

---


## [0.13.0] - 2026-11-23

### Added

- emit a varName helper with --helpers

### Fixed

- drop !important from declared values
- don't end a value at a ; inside brackets

### Changed

- document the varName helper
- mention varName in the helpers option descriptions

---


## [0.12.0] - 2026-11-19

### Added

- check var() references in --refs-source files with --lint-refs
- scan source files for var() references
- find var() references and set variables in source files

### Changed

- document --refs-source
- describe which file wins for a variable declared in several
- replace fast-glob with tinyglobby, reading files in a defined order

---


## [0.11.0] - 2026-11-13

### Added

- ship a JSON Schema for the config file
- warn about unknown keys in the config file

### Fixed

- rebuild watch builds when a scanned file changes

### Changed

- upgrade chokidar to v5 for --watch
- add globWatchRoots with how deep each glob can match
- document the config JSON Schema and unknown key warnings
- extract the typo suggestion for reuse
- mention rebuilds in watch builds
- return the matched files from scanCss and scanUsage

---


## [0.10.1] - 2026-11-12

### Fixed

- don't require --output for --prune-check

### Changed

- note that --prune-check doesn't need --output

---


## [0.10.0] - 2026-11-12

### Added

- declare supported Node.js versions in engines
- detect cssVars usage through a renamed import

### Fixed

- watch input and usage files outside the Vite root

### Changed

- mention the supported Node.js versions
- test on Node 20, 22 and 24, on Linux and Windows
- update prune limitations for renamed imports
- mention watching files outside the Vite root
- add globBaseDirs to get the directories globs are rooted at

---


## [0.9.0] - 2026-11-12

### Added

- report an output that is already up to date
- add --config and look up .cjs, .ts and .mts config files
- add defineConfig and the Config type for typed config files
- add --help and reject unknown options and stray arguments

### Fixed

- create missing directories for dts and tokens output
- watch usage files with --prune, debounce and serialize regeneration
- rescan on changes to input and usage files, not by extension

### Changed

- document the generate() result and skipped writes
- skip writing output files whose content is unchanged
- document defineConfig, --config and config file lookup
- document --help
- describe what --watch watches
- describe dev-server rescan triggers
- add createFileMatcher to test paths against scan globs

---


## [0.8.0] - 2026-10-27

### Added

- support an array of targets in the CLI config file
- add --lint-refs to report var() references to undeclared variables
- add typed withFallback helper for var() fallbacks
- carry CSS doc comments into generated JSDoc and tokens

### Fixed

- merge stacked JSDoc tags into one comment block

---


## [0.7.0] - 2026-10-21

### Added

- add W3C design tokens (DTCG) JSON output
- add themes option for per-theme variable values
- add opt-in getCssVar/setCssVar runtime helpers
- add options-object generator API and support prune with group

### Fixed

- sync docs version with package.json and add favicon

---


## [0.6.0] - 2026-10-09

### Added

- add @property syntax-aware JSDoc and enum union types
- add unused-variable prune/lint mode (prune, pruneCheck)
- add namespaced/grouped output via group option
- scan Tailwind CSS v4 @theme blocks alongside :root

### Changed

- link to the published documentation site
- deploy docs to GitHub Pages on push to main
- add VitePress site content

---


## [0.5.0] - 2026-10-08

### Added

- add --check flag to detect drift without writing
- extract checkGenerated for in-memory drift detection
- wire declarations through to generate* calls
- emit a JSDoc @default comment from the declared value
- add scanVarDeclarations and derive scanVarNames from it
- add parseVarDeclarations to capture declared values alongside names
- add constant and pascal naming conventions

### Changed

- document --check and checkGenerated
- document the @default JSDoc comment and new programmatic exports

---


## [0.4.17] - 2026-09-28

### Changed

- use stepQuote in extractBlock instead of a third hand-rolled copy

---


## [0.4.16] - 2026-09-03

### Fixed

- serialize dts writes to prevent stale write from clobbering a newer one
- escape newline and control characters in kebab prefix

### Changed

- share quote-tracking logic between stripComments and maskQuotedContent
- share the key-collision warning between index.ts and unplugin.ts

---


## [0.4.15] - 2026-08-28

### Fixed

- debounce watch handler and guard against stale scan overwrites
- reuse generator's VALID_NAMINGS instead of a second hardcoded list
- warn on key collisions in the bundler plugin path
- deduplicate entries to prevent duplicate type-literal properties

---


## [0.4.14] - 2026-08-25

### Fixed

- validate naming in the shared code path
- make output extension check for JS routing case-insensitive
- skip an unreadable matched file instead of aborting the scan
- fall back to empty config when module has no default export
- sanitize prefix for characters invalid in the target naming
- mask quoted string content before scanning for var names

---


## [0.4.13] - 2026-08-18

### Fixed

- honor quotes before url() paren-depth tracking
- catch watch handler rejections in Vite dev server
- exit with non-zero code when generate() fails
- guard applyPrefix against numeric-leading prefix

---


## [0.4.12] - 2026-08-05

### Fixed

- pass --exclude patterns to chokidar as ignored in watch mode
- route .mjs/.cjs output extensions to JS generation
- require a selector boundary after custom selector match
- make comment stripping quote/url-aware

---


## [0.4.11] - 2026-08-03

### Fixed

- convert hyphenated prefix through the same case conversion as var names
- brace-depth-aware block extraction for nested rules and quoted braces

---


## [0.4.10] - 2026-07-29

### Fixed

- do not treat // in http(s):// URLs as a comment start

---


## [0.4.9] - 2026-07-20

### Fixed

- support --flag=value syntax
- warn on duplicate keys after naming collision

---


## [0.4.8] - 2026-06-29

### Fixed

- validate --naming value and exit with error on invalid input
- collapse consecutive dashes in camelCase and snake naming

### Changed

- use pull_request condition and cleaner check logic
- split into two jobs, skip changelog check on version bump push

---


## [0.4.7] - 2026-06-29

### Changed

- add release readiness guard to CI and release workflow
- push version bump directly to main in release workflow

---


## [0.4.6] - 2026-06-25

### Fixed

- avoid redundant scan in configureServer watch handler
- warn on malformed config file instead of silently ignoring it

---


## [0.4.5] - 2026-06-08

### Fixed

- support multiple --input flags

### Changed

- fix --selector flag description in README
- update CHANGELOG for v0.4.4
- add fetch-depth: 0 to release checkout for CHANGELOG generation

---


## [0.4.4] - 2026-06-05

### Fixed

- Generator now prefixes keys that start with a digit with `_` (e.g. `--1st-color` → `_1stColor`) — previously generated invalid JS identifiers
- CLI `--exclude` flag now collects all occurrences; `--exclude "**/a/**" --exclude "**/b/**"` previously dropped all but the first

### Changed

- Release workflow now includes `refactor`, `perf`, `docs`, and `ci` commits in CHANGELOG under `### Changed`

---


## [0.4.3] - 2026-06-01

### Fixed

- Vite plugin now reacts to `add` and `unlink` watcher events — adding or deleting a CSS file in dev server no longer requires a manual restart
- Vite plugin no longer runs two full file-system scans per build — `buildStart` and `load` now share a cached `scanVarNames` result

---

## [0.4.2] - 2026-05-08

### Fixed

- `scanVarNames` now returns variables in stable alphabetical order — previously `Promise.all` over multiple files produced non-deterministic results, causing unnecessary diffs in generated output on re-runs
- CLI `--selector` flag now collects all occurrences; previously only the first value was used, making `--selector .dark --selector .light` silently drop all but the first

---

## [0.4.1] - 2026-04-27

### Changed

- Release workflow switched from auto-trigger on push to `main` to manual `workflow_dispatch` with `patch` / `minor` / `major` input; the workflow now runs typecheck and tests before publishing and opens a version-bump PR automatically

---

## [0.4.0] - 2026-04-25

### Added

- `selectors` option for `generate()`, `scanVarNames()`, plugin, and CLI — scans CSS custom properties from arbitrary selectors (e.g. `.dark`, `[data-theme="dark"]`) in addition to `:root`
- `--selector <selector>` CLI flag (repeatable); `selectors: string[]` in config file

---

## [0.3.1] - 2026-04-25

### Added

- `--version` / `-v` CLI flag — prints the package version and exits
- Watch mode now reacts to `add` and `unlink` chokidar events in addition to `change`, so adding or deleting a CSS file triggers regeneration

### Fixed

- `generate()` emits a `console.warn` when no CSS custom properties are found, preventing silent empty-object output

---

## [0.3.0] - 2026-04-15

### Added

- `naming` option (`camelCase` | `snake` | `kebab`) for `generate()`, plugin, and CLI `--naming` flag — controls the key format in generated output
- JS output mode: when `output` ends in `.js`, `generate()` writes a plain JS file (no `as const`) alongside a `.d.ts` declaration file

---

## [0.2.0] - 2026-04-15

### Added

- `exclude` option for `generate()`, `scanVarNames()`, plugin, and CLI `--exclude` flag — glob pattern(s) to skip files during scanning
- `prefix` option for `generate()`, plugin, and CLI `--prefix` flag — prepends a string to all generated keys

---

## [0.1.0] - 2026-04-09

### Added

- `parseVarNames(css, selectors?)` — extracts CSS custom property names from `:root` blocks; strips block and SCSS line comments; handles attribute selectors and `@media`-wrapped `:root`
- `scanVarNames(patterns, exclude?, selectors?)` — finds CSS/SCSS/Less files by glob pattern using `fast-glob`, reads each file, and aggregates deduplicated var names
- `generateCode(names, prefix?, naming?)` — generates a typed TypeScript `export const cssVars = { ... } as const` with `CssVarName` type
- `generateJs(names, prefix?, naming?)` — plain JS variant without `as const`
- `generateDeclaration(names, prefix?, naming?)` — `.d.ts` declaration file for the virtual module
- `generate(options)` — programmatic API that scans and writes the output file in one call
- CLI entry point (`css-typed-vars`) with `--input`, `--output`, `--exclude`, `--prefix`, `--naming`, `--selector`, `--watch`, `--version` flags; supports `css-typed-vars.config.js/mjs/json`
- Virtual module plugin for Vite, Rollup, webpack, and esbuild via `unplugin`; supports HMR in Vite dev server
- Config file auto-discovery (`css-typed-vars.config.js`, `.mjs`, `.json`)
