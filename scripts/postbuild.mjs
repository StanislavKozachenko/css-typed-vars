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

// Runtime stub for css-typed-vars/vars (the plugin intercepts this at build time)
writeFileSync('dist/vars.js', 'export const cssVars = {};\n');
writeFileSync('dist/vars.cjs', "'use strict';\nexports.cssVars = {};\n");

// A CommonJS importer gets the plugin itself from `require('css-typed-vars/webpack')`,
// as the docs show it, and still finds it under `.default` as well.
const require = createRequire(import.meta.url);
for (const entry of ['vite', 'rollup', 'webpack', 'esbuild']) {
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
