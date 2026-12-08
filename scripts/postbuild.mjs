import { writeFileSync } from 'node:fs';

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
