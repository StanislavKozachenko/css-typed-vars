import { spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Fallback types for css-typed-vars/vars — overwritten by the plugin on first build/dev
// (.d.cts is the same file for a CommonJS importer)
for (const file of ['dist/generated.d.ts', 'dist/generated.d.cts']) {
  writeFileSync(file, [
    'export declare const cssVars: Record<string, string>;',
    'export type CssVarName = string;',
    '',
  ].join('\n'));
}

// Runtime stub for css-typed-vars/vars (the plugin intercepts this at build time).
// Where it does run, every variable is undefined and styles are silently missing: it
// says so, once, however many copies of it a dev server or both module kinds load.
const warning = 'css-typed-vars: "css-typed-vars/vars" was loaded without the bundler plugin, so cssVars is empty. '
  + 'Add the plugin to your bundler or, where it can\'t run (Turbopack, plain Node.js), generate a file with the CLI: '
  + 'https://stanislavkozachenko.github.io/css-typed-vars/guide/troubleshooting#cssvars-is-empty-at-runtime';
const warnOnce = [
  "const warned = Symbol.for('css-typed-vars.stub-warned');",
  'if (!globalThis[warned]) {',
  '  globalThis[warned] = true;',
  `  console.warn(${JSON.stringify(warning)});`,
  '}',
  '',
].join('\n');
writeFileSync('dist/vars.js', `${warnOnce}export const cssVars = {};\n`);
writeFileSync('dist/vars.cjs', `'use strict';\n${warnOnce}exports.cssVars = {};\n`);
{
  const load = "const a = require('./dist/vars.cjs'); import('./dist/vars.js').then((b) => console.log(JSON.stringify([a.cssVars, b.cssVars])));";
  const { stdout, stderr } = spawnSync(process.execPath, ['-e', load], { encoding: 'utf8' });
  if (stdout.trim() !== '[{},{}]' || stderr.trim() !== warning) throw new Error(`dist/vars doesn't warn once: ${stdout}${stderr}`);
}

// A CommonJS importer gets the plugin itself from `require('css-typed-vars/webpack')`,
// as the docs show it, and still finds it under `.default` as well.
const require = createRequire(import.meta.url);
for (const entry of ['vite', 'rollup', 'webpack', 'rspack', 'esbuild']) {
  const file = `dist/${entry}.cjs`;
  appendFileSync(file, '\nmodule.exports = Object.assign(module.exports.default, { default: module.exports.default, __esModule: true });\n');
  const plugin = require(`../${file}`);
  if (typeof plugin !== 'function' || plugin.default !== plugin) throw new Error(`${file} doesn't export the plugin`);
}

// The same for the ESLint plugin: `require('css-typed-vars/eslint')` in a CommonJS
// `eslint.config.js` is the plugin, with its rules, and keeps the named export.
{
  const file = 'dist/eslint.cjs';
  const check = () => {
    delete require.cache[require.resolve(`../${file}`)];
    const plugin = require(`../${file}`);
    return typeof plugin.rules?.['no-undefined-var']?.create === 'function'
      && plugin.default === plugin
      && plugin.noUndefinedVarRule === plugin.rules['no-undefined-var'];
  };
  if (check()) throw new Error(`${file} already exports the plugin: this step is no longer needed`);
  appendFileSync(file, '\nmodule.exports = Object.assign(module.exports.default, { ...module.exports }, { __esModule: true });\n');
  if (!check()) throw new Error(`${file} doesn't export the plugin`);
}
