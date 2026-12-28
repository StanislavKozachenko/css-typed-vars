import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { ESLint, Rule } from 'eslint';
import picomatch from 'picomatch';
import { globSync } from 'tinyglobby';
import { lineStartsOf, parseDeclaredNames, parseSourceDeclaredNames, parseSourceVarReferences } from './parser.js';
import { ignoreFor, isNegatedGlob, noFilesMatchedMessage, normalizePattern, scanGlob, syntaxFor } from './scanner.js';

export interface NoUndefinedVarOptions {
  /** Glob(s) of CSS/SCSS/Less files whose declared custom properties count as defined. A negated glob (`!vendor/**`) excludes. */
  input: string | string[];
  /** Exact names or `--prefix-*` patterns to ignore. */
  ignore?: string[];
}

// The rule is created once per linted file. Walking the globs again for each
// one costs more than linting it (a `src/**/*.css` walk over a thousand
// directories takes ~15 ms), so a glob's matches are reused for a moment: long
// enough to cover a run, short enough for an editor to see a new stylesheet.
// The matched files themselves are still checked every time (see the signature).
const GLOB_TTL_MS = 1000;

const cache = new Map<string, { files: string[]; globbedAt: number; signature: string; names: Set<string> }>();

// `ignore` holds the negated globs of `input`, without their `!`. As in the
// CLI's scan, they're matched against a path in the form of the glob that found
// it: relative to the working directory, or absolute for an absolute glob.
function resolveCssFiles(pattern: string, ignore: string[], cwd: string): string[] {
  const isFileIgnored = (file: string) => picomatch(ignoreFor(file, ignore), { dot: true })(file);
  // A file's own path, whatever it contains: `app/(marketing)/tokens.css`.
  const path = resolve(cwd, pattern);
  try {
    if (statSync(path).isFile()) return isFileIgnored((isAbsolute(pattern) ? path : relative(cwd, path)).replace(/\\/g, '/')) ? [] : [path];
  } catch {
    // Not a file: a glob.
  }
  if (!isAbsolute(pattern)) {
    // A backslash separates directories, as `path.join('src', '**', '*.css')`
    // writes it on Windows, unless it escapes a bracket (`app/\(marketing\)/*.css`).
    const normalized = pattern.replace(/\\(?![()[\]{}])/g, '/');
    return globSync(normalized, { cwd, absolute: true, onlyFiles: true, ignore: ignoreFor(normalized, ignore) });
  }
  // Walked from the glob's static base, like the CLI's scan: matched from the
  // working directory, an absolute glob finds nothing outside it.
  const { base, glob, isGlob } = scanGlob(normalizePattern(pattern));
  if (!isGlob) return [];
  const isIgnored = picomatch(ignore, { dot: true });
  return globSync(glob, { cwd: base, absolute: true, onlyFiles: true }).filter((file) => !isIgnored(file.replace(/\\/g, '/')));
}

function findCssFiles(patterns: string[], cwd: string): string[] {
  const ignore = patterns.filter(isNegatedGlob).map((p) => normalizePattern(p.slice(1)));
  const files = patterns.filter((p) => !isNegatedGlob(p)).flatMap((p) => resolveCssFiles(p, ignore, cwd));
  return [...new Set(files)].sort();
}

function loadDeclaredNames(input: string | string[], cwd: string): Set<string> {
  const patterns = Array.isArray(input) ? input : [input];
  const key = `${cwd}|${patterns.join('\0')}`;
  const cached = cache.get(key);
  const now = Date.now();
  const fresh = cached !== undefined && now - cached.globbedAt >= 0 && now - cached.globbedAt < GLOB_TTL_MS;
  const files = fresh ? cached.files : findCssFiles(patterns, cwd);
  // Most likely a mistyped glob or another working directory. Every reference in
  // the project would be reported, so fail as the CLI does. Not cached: an
  // editor goes on as soon as a stylesheet is there.
  if (files.length === 0) throw new Error(noFilesMatchedMessage('input', input, cwd));
  const globbedAt = fresh ? cached.globbedAt : now;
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
  if (cached?.signature === signature) {
    cached.files = files;
    cached.globbedAt = globbedAt;
    return cached.names;
  }

  const names = new Set<string>();
  for (const file of files) {
    try {
      const css = readFileSync(file, 'utf8');
      for (const name of parseDeclaredNames(css, syntaxFor(file))) names.add(name);
    } catch {
      // Unreadable files are skipped; the glob result may change on the next run.
    }
  }
  cache.set(key, { files, globbedAt, signature, names });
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
        // The parser's lines end at a \n only. ESLint's also end at a lone \r,
        // U+2028 and U+2029, so a location is taken from the text's index.
        const lineStarts = lineStartsOf(text);

        // What the file sets itself — an object key (`'--gap': 4`), a `style`
        // attribute, `setProperty('--gap', ...)` — is declared for its own
        // references, as `--lint-refs --refs-source` reads it.
        const own = parseSourceDeclaredNames(text);

        for (const ref of parseSourceVarReferences(text)) {
          if (declared.has(ref.name) || own.has(ref.name) || matchesIgnore(ref.name, ignore)) continue;

          const index = lineStarts[ref.line - 1] + ref.column - 1;
          if (comments.some((comment) => comment.range && index >= comment.range[0] && index < comment.range[1])) {
            continue;
          }
          // `y-(--i)` in code is a subtraction and a decrement, not Tailwind's
          // `bg-(--name)`, which is always inside a string or JSX text.
          if (sourceCode.getTokenByRangeStart(index)?.value === '(') continue;

          context.report({
            loc: sourceCode.getLocFromIndex(index),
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
