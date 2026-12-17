import { readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute } from 'node:path';
import type { ESLint, Rule } from 'eslint';
import { globSync } from 'tinyglobby';
import { parseDeclaredNames, parseSourceVarReferences, type CssSyntax } from './parser.js';

export interface NoUndefinedVarOptions {
  /** Glob(s) of CSS/SCSS/Less files whose declared custom properties count as defined. */
  input: string | string[];
  /** Exact names or `--prefix-*` patterns to ignore. */
  ignore?: string[];
}

const cache = new Map<string, { signature: string; names: Set<string> }>();

function syntaxFor(file: string): CssSyntax {
  const ext = extname(file).toLowerCase();
  if (ext === '.scss') return 'scss';
  if (ext === '.less') return 'less';
  return 'css';
}

function resolveCssFiles(pattern: string, cwd: string): string[] {
  if (!isAbsolute(pattern)) {
    return globSync(pattern, { cwd, absolute: true, onlyFiles: true });
  }
  try {
    return statSync(pattern).isFile() ? [pattern] : [];
  } catch {
    return [];
  }
}

function loadDeclaredNames(input: string | string[], cwd: string): Set<string> {
  const patterns = Array.isArray(input) ? input : [input];
  const files = [...new Set(patterns.flatMap((pattern) => resolveCssFiles(pattern, cwd)))].sort();
  const signature = files
    .map((file) => {
      try {
        const info = statSync(file);
        return `${file}:${info.mtimeMs}:${info.size}`;
      } catch {
        return file;
      }
    })
    .join('|');
  const key = `${cwd}|${patterns.join('\0')}`;
  const cached = cache.get(key);
  if (cached?.signature === signature) return cached.names;

  const names = new Set<string>();
  for (const file of files) {
    try {
      const css = readFileSync(file, 'utf8');
      for (const name of parseDeclaredNames(css, syntaxFor(file))) names.add(name);
    } catch {
      // Unreadable files are skipped; the glob result may change on the next run.
    }
  }
  cache.set(key, { signature, names });
  return names;
}

function matchesIgnore(name: string, patterns: string[]): boolean {
  return patterns.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern));
}

export const noUndefinedVarRule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow references to CSS custom properties that are not declared in the configured CSS files',
    },
    schema: [
      {
        type: 'object',
        properties: {
          input: {
            anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, minItems: 1 }],
          },
          ignore: { type: 'array', items: { type: 'string' } },
        },
        required: ['input'],
        additionalProperties: false,
      },
    ],
    messages: {
      undefinedVar: "CSS variable '{{name}}' is not declared in the configured CSS files.",
    },
  },
  create(context) {
    const options = context.options[0] as NoUndefinedVarOptions;
    const cwd = context.cwd ?? process.cwd();
    const declared = loadDeclaredNames(options.input, cwd);
    const ignore = options.ignore ?? [];

    return {
      Program() {
        const sourceCode = context.sourceCode;
        const text = sourceCode.getText();
        const comments = sourceCode.getAllComments();

        for (const ref of parseSourceVarReferences(text)) {
          if (declared.has(ref.name) || matchesIgnore(ref.name, ignore)) continue;

          const loc = { line: ref.line, column: ref.column - 1 };
          const index = sourceCode.getIndexFromLoc(loc);
          if (comments.some((comment) => comment.range && index >= comment.range[0] && index < comment.range[1])) {
            continue;
          }

          context.report({
            loc,
            messageId: 'undefinedVar',
            data: { name: ref.name },
          });
        }
      },
    };
  },
};

const plugin: ESLint.Plugin = {
  meta: { name: 'css-typed-vars' },
  rules: {
    'no-undefined-var': noUndefinedVarRule,
  },
};

export default plugin;
