type Range = [start: number, end: number];

/**
 * The stylesheet syntax, which decides whether `//` starts a line comment:
 * in plain CSS it doesn't (`--cdn: //cdn.example.com` is a value), while SCSS
 * and Less use it as one.
 */
export type CssSyntax = 'css' | 'scss' | 'less';

interface QuoteStep {
  consumed: number;
  closed: boolean;
}

// Decides how many characters the current position consumes while inside a
// quoted string, and whether that consumption closes the quote. Shared by
// stripComments and maskQuotedContent, which each decide separately what to
// do with the consumed characters (keep verbatim vs. mask).
function stepQuote(text: string, i: number, quote: string): QuoteStep {
  const char = text[i];
  if (char === '\\' && i + 1 < text.length) return { consumed: 2, closed: false };
  if (char === quote) return { consumed: 1, closed: true };
  return { consumed: 1, closed: false };
}

interface StrippedCss {
  text: string;
  /**
   * Removed spans, by the stripped position they were removed at, in order.
   * `shift` is how much was removed up to and including the span.
   */
  removed: Array<{ at: number; length: number; shift: number }>;
  /** `[start, end)` of every block comment in the original text. */
  comments: Range[];
}

function stripComments(text: string, syntax: CssSyntax = 'scss'): string {
  return stripCommentsWithMap(text, syntax).text;
}

function stripCommentsWithMap(text: string, syntax: CssSyntax = 'scss'): StrippedCss {
  const removed: StrippedCss['removed'] = [];
  const comments: Range[] = [];
  // The kept spans are collected and joined once. Appending a character at a
  // time and looking back at the result makes the scan quadratic: seconds for
  // a stylesheet of a few hundred kB.
  const parts: string[] = [];
  let keptLength = 0;
  let keptFrom = 0;
  // The last 3 characters kept before `keptFrom`.
  let tail = '';
  const drop = (start: number, end: number): void => {
    const span = text.slice(keptFrom, start);
    // A comment becomes a single space: `1px/*c*/solid` must read as
    // `1px solid`, not `1pxsolid`. The space also keeps the mapping to the
    // original text exact — `at` is its position, and every kept character
    // after it is shifted by the comment's length minus that space.
    parts.push(span, ' ');
    keptLength += span.length;
    tail = (tail + span + ' ').slice(-3);
    removed.push({ at: keptLength, length: end - start, shift: end - keptLength - 1 });
    keptLength += 1;
    keptFrom = end;
  };
  let quote: string | null = null;
  let urlDepth = 0;
  // Once a `/*` has no `*/` after it, no later `/*` can be a closed comment
  // either — searching for one from each of them would scan the rest of the
  // text every time, quadratic on `'/*x'.repeat(n)`. The rest is kept verbatim,
  // as before (only the `//` line comments in it are still stripped).
  let blockCommentsRemain = true;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (quote) {
      const step = stepQuote(text, i, quote);
      if (step.closed) quote = null;
      i += step.consumed - 1;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (urlDepth > 0) {
      if (char === '(') urlDepth++;
      else if (char === ')') urlDepth--;
      continue;
    }

    if (char === '(' && (tail + text.slice(Math.max(keptFrom, i - 3), i)).slice(-3).toLowerCase() === 'url') {
      urlDepth = 1;
      continue;
    }

    if (blockCommentsRemain && char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        blockCommentsRemain = false;
        continue;
      }
      comments.push([i, end + 2]);
      drop(i, end + 2);
      i = end + 1;
      continue;
    }

    if (syntax !== 'css' && char === '/' && text[i + 1] === '/' && text[i - 1] !== ':') {
      const nl = text.indexOf('\n', i);
      const end = nl === -1 ? text.length : nl;
      drop(i, end);
      i = end - 1;
    }
  }
  parts.push(text.slice(keptFrom));
  return { text: parts.join(''), removed, comments };
}

// The body of the block opened just before `start`, up to its closing brace.
// Braces are counted in `masked` (text with its inert parts masked, see
// maskInert) when given, so one in a string or a `url()` doesn't count.
function extractBlock(text: string, start: number, masked = text): string {
  let depth = 1;
  let quote: string | null = null;
  let i = start;
  for (; i < text.length && depth > 0; i++) {
    const char = masked[i];
    if (quote) {
      const step = stepQuote(masked, i, quote);
      if (step.closed) quote = null;
      i += step.consumed - 1;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
    }
  }
  return text.slice(start, depth === 0 ? i - 1 : i);
}

function maskQuotedContent(text: string): string {
  // Collected as spans and joined once, like stripCommentsWithMap.
  const parts: string[] = [];
  let keptFrom = 0;
  // Where the content of the quoted string being read starts, or -1 outside one.
  let contentFrom = -1;
  let quote = '';
  const mask = (end: number): void => {
    parts.push(text.slice(keptFrom, contentFrom), ' '.repeat(end - contentFrom));
    keptFrom = end;
    contentFrom = -1;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (contentFrom !== -1) {
      const step = stepQuote(text, i, quote);
      if (step.closed) mask(i);
      else i += step.consumed - 1;
    } else if (char === '"' || char === "'") {
      quote = char;
      contentFrom = i + 1;
    }
  }
  if (contentFrom !== -1) mask(text.length);
  parts.push(text.slice(keptFrom));
  return parts.join('');
}

// Like maskQuotedContent, also masking the content of an unquoted `url(...)`:
// the parts of a stylesheet that are data, where a `{`, a `:root` or a `--name:`
// means nothing. Positions are kept.
function maskInert(text: string): string {
  const masked = maskQuotedContent(text);
  let result = '';
  let last = 0;
  for (const match of masked.matchAll(/\burl\(/gi)) {
    const start = match.index + match[0].length;
    if (start < last) continue;
    let end = start;
    for (let depth = 1; end < masked.length; end++) {
      if (masked[end] === '(') depth++;
      else if (masked[end] === ')' && --depth === 0) break;
    }
    result += masked.slice(last, start) + ' '.repeat(end - start);
    last = end;
  }
  return result + masked.slice(last);
}

const CLOSERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

// The `url(` that opens a `url()`, at the end of the text it's tested on.
const UNQUOTED_URL = /\burl\($/i;

const QUOTED = -1;
const UNCLOSED = -2;

// The index of the `)` closing the `url(` whose parenthesis is at `open`, when
// its content is written without quotes — or QUOTED when it's quoted (the
// quotes delimit it), UNCLOSED when it's never closed.
function unquotedUrlEnd(text: string, open: number): number {
  let start = open + 1;
  while (start < text.length && /\s/.test(text[start])) start++;
  if (text[start] === '"' || text[start] === "'") return QUOTED;
  for (let depth = 1, end = start; end < text.length; end++) {
    if (text[end] === '(') depth++;
    else if (text[end] === ')' && --depth === 0) return end;
  }
  return UNCLOSED;
}

// Scans a property's declared value starting right after its colon, honoring
// quoted content and brackets: a `;` or `}` inside a quoted value, or a `;`
// inside `()`/`[]`/`{}` (`url(data:image/png;base64,...)`, SCSS `#{$x}`),
// doesn't end the value.
function extractValue(text: string, start: number): string {
  let i = start;
  let quote: string | null = null;
  const open: string[] = [];
  let urlsClose = true;
  for (; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      const step = stepQuote(text, i, quote);
      if (step.closed) quote = null;
      i += step.consumed - 1;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (urlsClose && char === '(' && UNQUOTED_URL.test(text.slice(Math.max(0, i - 4), i + 1))) {
      // An unquoted `url(...)` is data up to its `)`, as maskInert reads it:
      // a `}` in it (`url(a}b.png)`) doesn't end the value. One that is never
      // closed is left to the brackets below — and the search isn't repeated
      // for the ones after it, which would scan the rest of the text each time.
      const close = unquotedUrlEnd(text, i);
      if (close >= 0) {
        i = close;
        continue;
      }
      if (close === UNCLOSED) urlsClose = false;
    }
    if (char in CLOSERS) open.push(CLOSERS[char]);
    else if (char === open[open.length - 1]) open.pop();
    else if (char === '}' || (char === ';' && open.length === 0)) break;
  }
  return joinLines(text.slice(start, i).trim());
}

// A value written over several lines (a font stack, a list of shadows) reads
// as one line: each line break, with the indentation around it, becomes a
// single space. Quoted content is left as is.
function joinLines(value: string): string {
  if (!/[\n\r]/.test(value)) return value;
  const masked = maskQuotedContent(value);
  let result = '';
  let last = 0;
  for (const match of masked.matchAll(/\s*[\n\r]\s*/g)) {
    result += value.slice(last, match.index) + ' ';
    last = match.index + match[0].length;
  }
  return result + value.slice(last);
}

// How strongly a declaration holds the variable's default value: a later one
// replaces an earlier one of the same or a lower rank, as the cascade would.
export const Rank = {
  /** Only applies under a condition: in an `@media`/`@supports`/`@container`/`@scope`/`@starting-style` rule, or a nested rule. */
  Conditional: 0,
  /** A conditional declaration flagged `!important`: it still only applies under its condition, but wins among conditional ones. */
  ConditionalImportant: 0.5,
  /** In a cascade layer (`@layer`, or Tailwind's `@theme`): any unlayered declaration wins over it. */
  Layered: 1,
  Plain: 2,
  /** `!important`. */
  Important: 3,
} as const;
export type Rank = (typeof Rank)[keyof typeof Rank];

type OnProperty = (name: string, value: string, position: number, rank: Rank) => void;

// `!important` flags the declaration; it isn't part of the variable's value.
const IMPORTANT = /\s*!\s*important$/i;

// The characters of a custom property name: letters, digits, `_`, `-` and
// anything outside ASCII (`--café`, `--цвет-фона`).
const NAME_CHAR = String.raw`[\w\u0080-\uffff-]`;
/** A custom property name, as a regex source. */
export const NAME = `--${NAME_CHAR}+`;
// A name as it may be written in a declaration, escapes included: `\31 0`
// (a code point), `\:` (the character itself).
const WRITTEN_NAME = String.raw`--(?:${NAME_CHAR}|\\(?:[0-9a-fA-F]{1,6}[ \t\n]?|[^\n0-9a-fA-F]))+`;
const PLAIN_NAME = new RegExp(`^${NAME}$`);

// The name an escaped one stands for (`--\31 0` is `--10`), or null when it
// can't be written without the escape (`--a\:b`) — which `var(...)` in the
// generated code, and the helpers reading the name back from it, would need.
function unescapeName(written: string): string | null {
  if (!written.includes('\\')) return written;
  const name = written.replace(/\\(?:([0-9a-fA-F]{1,6})[ \t\n]?|([^]))/g, (_, hex: string | undefined, char: string) => {
    if (hex === undefined) return char;
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
  return PLAIN_NAME.test(name) ? name : null;
}

// A custom-property name where a declaration can start: at the start of the
// text, or after a `{`, `;` or `}`. Anything else before it makes it selector
// text — the `--active:` of a nested `&--active:hover {`, or of `.btn--active:focus {`.
// The delimiter and the whitespace are captured as part of the match rather
// than looked behind: a lookbehind of variable length makes the scan quadratic
// on a long run of whitespace.
const DECLARATION = new RegExp(`(?:^|[;{}])(\\s*)(${WRITTEN_NAME})(?=\\s*:)`, 'g');

// Calls onProperty for each custom-property declaration in block, with its
// position in the enclosing text (`offset` is where the block starts). A name
// that can only be written with an escape is left out, and added to `skipped`.
function forEachProperty(
  block: string,
  onProperty: (name: string, value: string, position: number, important: boolean) => void,
  offset = 0,
  skipped?: Set<string>,
): void {
  const masked = maskInert(block);
  for (const prop of masked.matchAll(DECLARATION)) {
    const written = prop[2];
    const name = unescapeName(written);
    if (name === null) {
      skipped?.add(written);
      continue;
    }
    // Where the name starts: the match also covers the delimiter and the
    // whitespace before the name.
    const nameIndex = prop.index + prop[0].length - written.length;
    const colonIndex = block.indexOf(':', nameIndex + written.length);
    const value = extractValue(block, colonIndex + 1);
    const important = IMPORTANT.test(value);
    onProperty(name, important ? value.replace(IMPORTANT, '') : value, offset + nameIndex, important);
  }
}

// A test for whether a position falls in one of `ranges`. The ranges are
// merged into disjoint spans in order once, so each test is a binary search:
// trying every range for every declaration is quadratic on a stylesheet with
// thousands of both (`@media` rules, nested rules, theme blocks).
function rangeLookup(ranges: Range[]): (position: number) => boolean {
  const spans: Range[] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = spans[spans.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else spans.push([start, end]);
  }
  return (position) => {
    const index = lastAtOrBefore(spans, position, spanStart);
    return index !== -1 && position < spans[index][1];
  };
}

const spanStart = ([start]: Range): number => start;

// The `[start, end)` body of every rule nested directly in block — `&:hover { ... }`,
// `@media (...) { ... }` — as opposed to its own declarations. A brace in a
// custom property's value (`--json: { "a": 1 }`) doesn't open one.
function nestedRanges(block: string): Range[] {
  const masked = maskInert(block);
  const ranges: Range[] = [];
  const statement = new RegExp(`\\s*(${WRITTEN_NAME}\\s*:)?`, 'y');
  let i = 0;
  while (i < block.length) {
    statement.lastIndex = i;
    const match = statement.exec(masked)!;
    i = statement.lastIndex;
    if (match[1]) {
      // A custom property: skip its value, braces included.
      const raw = block.slice(i);
      i += raw.length - raw.trimStart().length + extractValue(block, i).length;
      while (i < block.length && block[i] !== ';' && block[i] !== '}') i++;
      i++;
      continue;
    }
    // A `;` or brace inside parentheses (`url(data:image/png;base64,...)`) doesn't end the statement.
    for (let depth = 0; i < block.length; i++) {
      const char = masked[i];
      if (char === '(') depth++;
      else if (char === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && (char === ';' || char === '{' || char === '}')) break;
    }
    if (masked[i] === '{') {
      const body = extractBlock(block, i + 1, masked);
      ranges.push([i + 1, i + 1 + body.length]);
      i += body.length + 1;
    }
    i++;
  }
  return ranges;
}

// Like forEachProperty, for the block's own declarations only — not those of
// the rules nested in it.
function forEachOwnProperty(
  block: string,
  onProperty: (name: string, value: string, position: number, important: boolean) => void,
  offset = 0,
  skipped?: Set<string>,
): void {
  const inNested = rangeLookup(nestedRanges(block));
  forEachProperty(block, (name, value, position, important) => {
    if (!inNested(position - offset)) onProperty(name, value, position, important);
  }, offset, skipped);
}

// The `[start, end)` body of every conditional group rule (`@media`, `@supports`,
// `@container`, `@scope`, `@starting-style`) in comment-stripped css, nested ones included.
function conditionalRanges(stripped: string): Range[] {
  return atRuleRanges(stripped, /@(?:media|supports|container|scope|starting-style)\b[^{;]*\{/gi);
}

// The `[start, end)` body of every `@layer` block (not the `@layer a, b;`
// statement) in comment-stripped css.
function layerRanges(stripped: string): Range[] {
  return atRuleRanges(stripped, /@layer\b[^{;]*\{/gi);
}

function atRuleRanges(stripped: string, openRegex: RegExp): Range[] {
  const masked = maskInert(stripped);
  const ranges: Range[] = [];
  let match: RegExpExecArray | null;
  while ((match = openRegex.exec(masked))) {
    const start = match.index + match[0].length;
    ranges.push([start, start + extractBlock(stripped, start, masked).length]);
  }
  return ranges;
}

// The start of the selector list `position` sits in: just after the last `{`,
// `}` or `;` before it, or the start of the text. Positions are read in the
// masked text, which keeps the ones of the stripped text.
function selectorListStart(masked: string, position: number): number {
  for (let i = position - 1; i >= 0; i--) {
    const char = masked[i];
    if (char === '{' || char === '}' || char === ';') return i + 1;
  }
  return 0;
}

// The `[start, end)` ranges of the selectors in a comma-separated list: a
// comma inside `()`, `[]` or a quoted string doesn't split it.
function selectorSegments(text: string, start: number, end: number): Range[] {
  const segments: Range[] = [];
  let segmentStart = start;
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < end; i++) {
    const char = text[i];
    if (quote) {
      const step = stepQuote(text, i, quote);
      if (step.closed) quote = null;
      i += step.consumed - 1;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth++;
    else if ((char === ')' || char === ']') && depth > 0) depth--;
    else if (char === ',' && depth === 0) {
      segments.push([segmentStart, i]);
      segmentStart = i + 1;
    }
  }
  segments.push([segmentStart, end]);
  return segments;
}

// The nearest functional pseudo-class enclosing `position`, as its lower-cased
// name and the index of its `(` — or null outside one. Only a name preceded by
// `:` counts (`:is(`, not a bare `foo(`). Positions are read in the masked text,
// which keeps the ones of the source.
function enclosingPseudo(masked: string, position: number): { name: string; open: number } | null {
  let depth = 0;
  for (let i = position - 1; i >= 0; i--) {
    const char = masked[i];
    if (char === ')') depth++;
    else if (char === '(') {
      if (depth > 0) {
        depth--;
        continue;
      }
      let j = i - 1;
      while (j >= 0 && /[\w-]/.test(masked[j])) j--;
      return { name: masked[j] === ':' ? masked.slice(j + 1, i).toLowerCase() : '', open: i };
    } else if (depth === 0 && (char === '{' || char === '}' || char === ';')) {
      return null;
    }
  }
  return null;
}

// The functional pseudo-classes whose argument can hold the subject of the
// selector: `:is(.dark)`, `:where(.dark)` and `:host(.dark)` all select an
// element that matches `.dark`.
const SUBJECT_PSEUDOS = new Set(['is', 'where', 'host']);

// Whether `position` sits inside `:is()`/`:where()`/`:host()`, where a target
// may be a valid subject even when its argument ends at `)`, `]` or `,`. An
// enclosing `:not()`, `:has()`, `:host-context()` or other functional
// pseudo-class disqualifies it: the target isn't the subject there.
function isInsideAllowedPseudo(masked: string, position: number): boolean {
  let allowed = false;
  let current = enclosingPseudo(masked, position);
  while (current) {
    if (!SUBJECT_PSEUDOS.has(current.name)) return false;
    allowed = true;
    current = enclosingPseudo(masked, current.open);
  }
  return allowed;
}

// Whether what comes after a matched selector in its segment is made of
// compound suffixes only: `[data-x]`, `.class`, `#id`, `:pseudo`. A space or a
// `>`, `+`, `~` at its top level makes the match a descendant or a sibling
// instead. Trailing whitespace before `{` or `,` isn't a combinator. Inside an
// allowed pseudo-class (see isInsideAllowedPseudo) the `)` or `,` ending the
// target's argument is accepted too, and the check goes on after the
// pseudo-class: the other arguments of its list say nothing about the target,
// while a combinator after its `)` rejects it as one after the target does
// (`:is(.dark, .x) .card`).
function isCompoundContinuation(post: string, insideAllowed: boolean): boolean {
  const text = post.trimEnd();
  let depth = 0;
  let quote: string | null = null;
  // Past the `,` that ends the target's argument: up to the `)` of the
  // enclosing pseudo-class, the text belongs to other arguments.
  let otherArguments = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      const step = stepQuote(text, i, quote);
      if (step.closed) quote = null;
      i += step.consumed - 1;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(' || char === '[') {
      depth++;
    } else if (char === ')' || char === ']') {
      if (depth > 0) depth--;
      else if (!insideAllowed) return false;
      else otherArguments = false;
    } else if (otherArguments || depth > 0) {
      continue;
    } else if (char === ',') {
      if (!insideAllowed) return false;
      otherArguments = true;
    } else if (/[ >+~\t\n\r]/.test(char)) {
      // Whitespace or a combinator after the target: it's the subject only if
      // nothing but whitespace or, inside an allowed pseudo-class, the end of
      // its argument follows.
      if (!insideAllowed || !/^\s*[,)]/.test(text.slice(i))) return false;
    }
  }
  return true;
}

// Whether the selector matched at `position` is the target itself in its
// selector list, rather than a descendant or a sibling of it: `:root` in
// `:root .card {` and `:is(:root, .x) .card {`, and `.dark` in `.dark .card`
// are other selectors, while `html .dark`, `:where(:root)`, `:is(:root, .x)`
// and `:host(.dark)` are the target. A
// combinator *before* the target is fine — the target is the subject. An
// at-rule target (`@theme`) has a prelude rather than a compound selector, so
// it's always accepted (`@theme inline {`).
function isTargetSelector(text: string, masked: string, position: number, selector: string, braceIndex: number): boolean {
  if (selector.startsWith('@')) return true;
  const listStart = selectorListStart(masked, position);
  const segment = selectorSegments(text, listStart, braceIndex).find(([start, end]) => position >= start && position <= end);
  if (!segment) return false;
  const [, end] = segment;
  return isCompoundContinuation(
    text.slice(position + selector.length, end),
    isInsideAllowedPseudo(masked, position),
  );
}

// Escapes the metacharacters of a literal piece of a pattern.
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// An attribute value as the stylesheet may spell it: quoted with either quote
// (its content blanked out by masking) or unquoted.
const ATTRIBUTE_VALUE = '(?:"[^"]*"|\'[^\']*\'|[^\\s\\]]*)';

// An attribute selector `[name operator value flags]` read in a selector's
// masked form, turned into a pattern that matches it however the stylesheet
// spells it: spaces around every part, the value quoted with either quote or
// unquoted. The name and the operator are matched as written — they're what
// the selector means — while the flags are matched case-insensitively, the
// way CSS reads them, without making the rest of the pattern
// case-insensitive. Returns the pattern, and where the selector ends (past
// its `]`).
function attributePattern(masked: string, open: number): { pattern: string; end: number } {
  let i = open + 1;
  const skipWhitespace = (): void => {
    while (i < masked.length && /\s/.test(masked[i])) i++;
  };
  skipWhitespace();
  const nameStart = i;
  // A name may hold a namespace separator (`[ns|attr]`); `|` only ends it
  // where the `|=` operator starts.
  while (i < masked.length && !/[\s=~^$*\]]/.test(masked[i]) && !(masked[i] === '|' && masked[i + 1] === '=')) i++;
  const name = masked.slice(nameStart, i);
  skipWhitespace();
  let operator = '';
  if (i < masked.length && '~|^$*='.includes(masked[i])) {
    operator = masked[i] === '=' ? '=' : masked[i + 1] === '=' ? masked[i] + '=' : '';
    i += operator.length;
  }
  // Step over the selector's own value, so flags after it are found: in the
  // masked text a quoted value is blanks between its quotes.
  if (operator) {
    skipWhitespace();
    const quote = masked[i] === '"' || masked[i] === "'" ? masked[i] : '';
    if (quote) {
      i++;
      while (i < masked.length && masked[i] !== quote) i++;
      i++;
    } else {
      while (i < masked.length && !/[\s\]]/.test(masked[i])) i++;
    }
    skipWhitespace();
  }
  const flagsStart = i;
  while (i < masked.length && /[\w-]/.test(masked[i])) i++;
  const flags = anyCase(masked.slice(flagsStart, i));
  skipWhitespace();
  return {
    pattern: `\\[\\s*${escapeRe(name)}\\s*${operator ? `${escapeRe(operator)}\\s*${ATTRIBUTE_VALUE}` : ''}${flags ? `\\s+${flags}` : ''}\\s*\\]`,
    end: masked[i] === ']' ? i + 1 : masked.length,
  };
}

// A pattern, for group 1 to capture, that finds a selector in masked text
// however the stylesheet spells it: an attribute value quoted with either
// quote or unquoted, spaces around `=` and around the `>`, `+`, `~`
// combinators, and the same inside a pseudo-class's argument list, applied
// recursively. Anything else — names, the operators — is matched as written,
// as it always was: a space between two compounds is the descendant
// combinator, and stays required.
function selectorPattern(masked: string): string {
  let pattern = '';
  let i = 0;
  while (i < masked.length) {
    const char = masked[i];
    if (/\s/.test(char)) {
      let end = i + 1;
      while (end < masked.length && /\s/.test(masked[end])) end++;
      // Whitespace around a combinator or a comma — and the padding inside
      // parens or at either end — matches or not; anywhere else it separates
      // two compounds, the descendant combinator, and stays required.
      if (end < masked.length && i > 0 && !'>+~,'.includes(masked[end]) && !'>+~,'.includes(masked[i - 1])) pattern += '\\s+';
      i = end;
    } else if (char === '[') {
      const attribute = attributePattern(masked, i);
      pattern += attribute.pattern;
      i = attribute.end;
    } else if (char === '(') {
      // A pseudo-class's argument list is a selector list too: the same
      // rules apply to it, recursively — with its own padding optional.
      let depth = 0;
      let end = i;
      for (; end < masked.length; end++) {
        if (masked[end] === '(') depth++;
        else if (masked[end] === ')' && --depth === 0) break;
      }
      pattern += `\\(\\s*${selectorPattern(masked.slice(i + 1, end))}\\s*\\)`;
      i = end + 1;
    } else if (char === ',') {
      pattern += '\\s*,\\s*';
      i++;
    } else if ('>+~'.includes(char)) {
      pattern += `\\s*${escapeRe(char)}\\s*`;
      i++;
    } else if (char === '\\' && i + 1 < masked.length) {
      // An escaped character is part of a name, whatever it is: the `\:` of
      // `.sm\:dark` starts no pseudo-class.
      pattern += escapeRe(masked.slice(i, i + 2));
      i += 2;
    } else if (char === ':' || char === '@') {
      // The name of a pseudo-class, a pseudo-element or an at-rule is a CSS
      // keyword, read in any case (`:ROOT`, `@THEME`) — matched letter by
      // letter, so the classes, ids and attributes around it stay as written.
      const end = keywordEnd(masked, i + 1);
      pattern += escapeRe(char) + anyCase(masked.slice(i + 1, end));
      i = end;
    } else {
      pattern += escapeRe(char);
      i++;
    }
  }
  return pattern;
}

// Where the keyword starting at `start` ends: the name after the `:` of a
// pseudo-class or the `@` of an at-rule.
function keywordEnd(text: string, start: number): number {
  let end = start;
  while (end < text.length && /[\w-]/.test(text[end])) end++;
  return end;
}

// A pattern matching `text` in any letter case.
const anyCase = (text: string): string =>
  [...text].map((char) => /[a-z]/i.test(char) ? `[${char.toLowerCase()}${char.toUpperCase()}]` : escapeRe(char)).join('');

// An attribute selector read in raw text, in the form canonicalSelector
// compares: `[name]`, `[name operator value]` or `[name operator value flags]`,
// the value unquoted — quoted or not, it selects the same — and the flags
// lower-cased. Returns that form, and where the selector ends (past its `]`).
function canonicalAttribute(selector: string, open: number): { canonical: string; end: number } {
  let i = open + 1;
  const skipWhitespace = (): void => {
    while (i < selector.length && /\s/.test(selector[i])) i++;
  };
  skipWhitespace();
  const nameStart = i;
  // A name may hold a namespace separator (`[ns|attr]`); `|` only ends it
  // where the `|=` operator starts.
  while (i < selector.length && !/[\s=~^$*\]]/.test(selector[i]) && !(selector[i] === '|' && selector[i + 1] === '=')) i++;
  const name = selector.slice(nameStart, i);
  skipWhitespace();
  let operator = '';
  if (i < selector.length && '~|^$*='.includes(selector[i])) {
    operator = selector[i] === '=' ? '=' : selector[i + 1] === '=' ? selector[i] + '=' : '';
    i += operator.length;
  }
  let value = '';
  if (operator) {
    skipWhitespace();
    const quote = selector[i] === '"' || selector[i] === "'" ? selector[i] : '';
    if (quote) {
      let end = i + 1;
      while (end < selector.length) {
        if (selector[end] === '\\') end += 2;
        else if (selector[end] === quote) break;
        else end++;
      }
      value = selector.slice(i + 1, Math.min(end, selector.length));
      i = Math.min(end + 1, selector.length);
    } else {
      const valueStart = i;
      while (i < selector.length && !/[\s\]]/.test(selector[i])) i++;
      value = selector.slice(valueStart, i);
    }
    skipWhitespace();
  }
  const flagsStart = i;
  while (i < selector.length && /[\w-]/.test(selector[i])) i++;
  const flags = selector.slice(flagsStart, i).toLowerCase();
  skipWhitespace();
  return {
    canonical: `[${name}${operator ? ` ${operator} ${value}` : ''}${flags ? ` ${flags}` : ''}]`,
    end: selector[i] === ']' ? i + 1 : selector.length,
  };
}

// A selector in a form its equivalent spellings all map to: an attribute
// selector's value loses its quotes and its flags fold to lower case, the
// spaces around `>`/`+`/`~` and around the commas of a list disappear, and
// any other whitespace run becomes one space. `[data-theme="dark"]`,
// `[data-theme='dark']` and `[data-theme = dark]` all read as
// `[data-theme = dark]`; `html > .dark` and `html>.dark` as `html>.dark`.
function canonicalSelector(selector: string): string {
  let canonical = '';
  let i = 0;
  while (i < selector.length) {
    const char = selector[i];
    if (/\s/.test(char)) {
      let end = i + 1;
      while (end < selector.length && /\s/.test(selector[end])) end++;
      // No space around a combinator or a comma, and none leading or
      // trailing; anywhere else one space separates two compounds.
      if (end < selector.length && i > 0 && !'>+~,'.includes(selector[end]) && !'>+~,'.includes(selector[i - 1])) canonical += ' ';
      i = end;
    } else if (char === '[') {
      const attribute = canonicalAttribute(selector, i);
      canonical += attribute.canonical;
      i = attribute.end;
    } else if (char === '(') {
      // A pseudo-class's arguments are compared with the same rules, quotes
      // included, so `:is( .x )` reads as `:is(.x)`.
      let depth = 0;
      let quote: string | null = null;
      let end = i;
      for (; end < selector.length; end++) {
        const inner = selector[end];
        if (quote) {
          const step = stepQuote(selector, end, quote);
          if (step.closed) quote = null;
          end += step.consumed - 1;
        } else if (inner === '"' || inner === "'") {
          quote = inner;
        } else if (inner === '(') depth++;
        else if (inner === ')' && --depth === 0) break;
      }
      canonical += `(${canonicalSelector(selector.slice(i + 1, end))})`;
      i = end + 1;
    } else if (char === '"' || char === "'") {
      // A quoted string outside brackets and parens is kept as written.
      let end = i + 1;
      while (end < selector.length) {
        if (selector[end] === '\\') end += 2;
        else if (selector[end] === char) {
          end++;
          break;
        } else end++;
      }
      canonical += selector.slice(i, end);
      i = end;
    } else if (char === '\\' && i + 1 < selector.length) {
      // An escaped character, kept with its escape (see selectorPattern).
      canonical += selector.slice(i, i + 2);
      i += 2;
    } else if (char === ':' || char === '@') {
      // A pseudo-class or at-rule name is a keyword: `:ROOT` reads as `:root`.
      const end = keywordEnd(selector, i + 1);
      canonical += selector.slice(i, end).toLowerCase();
      i = end;
    } else {
      canonical += char;
      i++;
    }
  }
  return canonical;
}

// Whether two selectors mean the same thing, however the stylesheet spells
// them: quotes and spacing in an attribute selector, and spaces around the
// combinators, make no difference — everything else is compared as written.
const selectorEquivalent = (a: string, b: string): boolean => canonicalSelector(a) === canonicalSelector(b);

// A selector that starts with a name — a type selector (`body`, `html.dark`)
// rather than `.class`, `#id`, `:pseudo`, `[attribute]` or an at-rule.
const STARTS_WITH_NAME = new RegExp(`^${NAME_CHAR}`);
// What a name can't directly follow without being a part of something else:
// another name character (`tbody`), the `.`, `#`, `%`, `:`, `$` or `@` that
// makes it a class, an id, a placeholder, a pseudo-class or a variable
// (`.body`, `#body`), or an escape.
const NAME_PREFIX = new RegExp(`${NAME_CHAR}|[.#%:$@\\\\]`);

// Whether the selector matched at `position` is the tail of a longer name
// rather than a selector of its own: its first character is escaped — the
// `.dark` of `.w-1\.dark`, which is the class `w-1.dark` — or, for a selector
// that starts with a name, that name started earlier (`body` in `tbody` or
// `.body`).
function continuesName(text: string, position: number, startsWithName: boolean): boolean {
  let backslashes = 0;
  while (text[position - 1 - backslashes] === '\\') backslashes++;
  if (backslashes % 2 === 1) return true;
  return startsWithName && position > 0 && NAME_PREFIX.test(text[position - 1]);
}

// Walks every block opened by one of `selectors` in already comment-stripped
// css, calling onBlock with the block's body, its [start, end) range (from just
// after the opening brace to just after the closing one) and where the selector
// matched.
function forEachSelectorBlock(
  stripped: string,
  selectors: string[],
  onBlock: (block: string, range: Range, selector: string, position: number) => void,
): void {
  // A selector inside a string or a `url()` opens no block: it's looked up in
  // the masked text, in its own masked form (`[data-theme="    "]`), then
  // compared with what the stylesheet actually wrote there.
  const masked = maskInert(stripped);
  const blocks: Array<{ block: string; range: Range; selector: string; position: number }> = [];
  for (const selector of selectors) {
    // The pattern accepts the selector's equivalent spellings and captures the
    // one the stylesheet used — the masked text keeps the stripped one's
    // positions, so the same range in it reads the selector as written —
    // which selectorEquivalent then checks for real.
    // The name the selector ends with must end there too: `.dark` isn't
    // `.dark-mode`, `.darké` or `.dark\:bg-black` (the class `dark:bg-black`).
    const openRegex = new RegExp(`(${selectorPattern(maskInert(selector))})(?!${NAME_CHAR}|\\\\)[^{]*\\{`, 'g');
    const startsWithName = STARTS_WITH_NAME.test(selector);
    let match: RegExpExecArray | null;
    while ((match = openRegex.exec(masked))) {
      const braceIndex = match.index + match[0].length - 1;
      const written = stripped.slice(match.index, match.index + match[1].length);
      if (
        continuesName(stripped, match.index, startsWithName)
        || !selectorEquivalent(selector, written)
        || !isTargetSelector(stripped, masked, match.index, written, braceIndex)
      ) {
        openRegex.lastIndex = match.index + 1;
        continue;
      }
      const start = match.index + match[0].length;
      const block = extractBlock(stripped, start, masked);
      const end = start + block.length + 1;
      blocks.push({ block, range: [start, end], selector, position: match.index });
      openRegex.lastIndex = end;
    }
  }
  // In source order, whichever selector found them: a later block's
  // declarations come after an earlier block's. A block found by two selectors
  // (`:root, .dark {`) is walked once.
  blocks.sort((a, b) => a.range[0] - b.range[0]);
  let last = -1;
  for (const { block, range, selector, position } of blocks) {
    if (range[0] !== last) onBlock(block, range, selector, position);
    last = range[0];
  }
}

// Whether two positions in a selector list fall in the same comma-separated
// segment (ignoring commas inside `()`/`[]`, whose content is already masked).
function sameSelectorSegment(masked: string, a: number, b: number): boolean {
  let depth = 0;
  for (let i = Math.min(a, b); i < Math.max(a, b); i++) {
    const char = masked[i];
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    else if (char === ',' && depth === 0) return false;
  }
  return true;
}

// '@theme' covers Tailwind CSS v4's design-token block, which declares
// custom properties outside :root (e.g. `@theme { --color-primary: ... }`).
const BASE_SELECTORS = [':root', '@theme'];

// Walks every `:root`/custom-selector block in css, calling onProperty for
// each custom-property declaration found. Shared by parseVarNames (which
// only needs the name) and parseVarDeclarations (which also needs the value).
// Declarations inside one of `skip` (theme blocks) are left out — comparing
// positions, a theme match like `[data-theme="dark"]` and the base `:root`
// match on `:root[data-theme="dark"] {` resolve to the same block, and so does
// a theme block nested in a base one.
// The blocks are walked in source order, so the last declaration is the last
// one written, whatever selector its block has.
// A declaration is ranked `Rank.Conditional` when it only applies under a condition:
// its block sits in an `@media`/`@supports`/`@container`/`@scope`/`@starting-style` rule, or it's in a rule
// nested in the block (`:root { @media (...) { --x: ... } }`, `:root { .dark & { ... } }`).
function scanDeclarations(
  css: string,
  selectors: string[] | undefined,
  onProperty: OnProperty,
  skip: Range[] = [],
  stripped?: string,
  skipped?: Set<string>,
  syntax: CssSyntax = 'scss',
): void {
  stripped ??= stripComments(css, syntax);
  const inConditional = rangeLookup(conditionalRanges(stripped));
  const inLayer = rangeLookup(layerRanges(stripped));
  const inSkipped = rangeLookup(skip);
  forEachSelectorBlock(stripped, [...BASE_SELECTORS, ...(selectors ?? [])], (block, [bodyStart], selector) => {
    const inNested = rangeLookup(nestedRanges(block));
    // Tailwind puts the variables of an `@theme` block in its `theme` layer.
    const layered = selector === '@theme' || inLayer(bodyStart);
    forEachProperty(block, (name, value, position, important) => {
      if (inSkipped(position)) return;
      const isConditional = inConditional(position) || inNested(position - bodyStart);
      onProperty(name, value, position, isConditional
        ? important ? Rank.ConditionalImportant : Rank.Conditional
        : important ? Rank.Important : layered ? Rank.Layered : Rank.Plain);
    }, bodyStart, skipped);
  });
}

// Collects base values: the last declaration for a name wins, unless an
// earlier one has a higher rank — the default value is the one that applies
// when no condition does, and the cascade puts `!important` over an unlayered
// declaration, and that over one in a layer.
function makeDeclarationCollector(): {
  declarations: Map<string, string>;
  ranks: Map<string, Rank>;
  add: (name: string, value: string, rank: Rank) => boolean;
} {
  const declarations = new Map<string, string>();
  const ranks = new Map<string, Rank>();
  const add = (name: string, value: string, rank: Rank): boolean => {
    if ((ranks.get(name) ?? Rank.Conditional) > rank) return false;
    declarations.set(name, value);
    ranks.set(name, rank);
    return true;
  };
  return { declarations, ranks, add };
}

export function parseVarNames(css: string, selectors?: string[], syntax: CssSyntax = 'scss'): string[] {
  const names = new Set<string>();
  scanDeclarations(css, selectors, (name) => names.add(name), [], undefined, undefined, syntax);
  return [...names];
}

// The last declaration for a given name wins, in source order — short of one
// with a lower rank than an earlier one (see Rank): a conditional one doesn't
// replace an unconditional one, nor a layered one an unlayered one.
export function parseVarDeclarations(css: string, selectors?: string[], syntax: CssSyntax = 'scss'): Map<string, string> {
  const { declarations, add } = makeDeclarationCollector();
  scanDeclarations(css, selectors, (name, value, _position, rank) => add(name, value, rank), [], undefined, undefined, syntax);
  return declarations;
}

const normalizePrelude = (prelude: string) => prelude.replace(/\s+/g, '').toLowerCase();

// Walks every `@media <prelude> { ... }` block whose prelude matches `media`
// (ignoring whitespace and case), calling onBlock with its body and range.
function forEachMediaBlock(stripped: string, media: string, onBlock: (block: string, range: Range) => void): void {
  const wanted = normalizePrelude(media.replace(/^@media/i, ''));
  const masked = maskInert(stripped);
  const openRegex = /@media[^{;]*\{/gi;
  let match: RegExpExecArray | null;
  while ((match = openRegex.exec(masked))) {
    const start = match.index + match[0].length;
    const block = extractBlock(stripped, start, masked);
    const end = start + block.length + 1;
    if (normalizePrelude(stripped.slice(match.index + '@media'.length, start - 1)) === wanted) {
      onBlock(block, [start, end]);
      openRegex.lastIndex = end;
    } else {
      // Not this theme's media block: keep searching inside it.
      openRegex.lastIndex = start;
    }
  }
}

export interface VarDoc {
  /** Free text of the comment, before any tag. */
  description?: string;
  /** `true` for a bare `@deprecated`, or its reason text. */
  deprecated?: string | true;
}

// Parses the body of a `/** ... */` comment: leading `*` gutters are dropped,
// text before the first tag becomes the description, and `@deprecated [reason]`
// is picked up. Other tags are ignored.
function parseDocComment(body: string): VarDoc | undefined {
  const lines = body.split('\n').map((line) => line.replace(/^\s*\*?\s?/, '').trimEnd());
  const doc: VarDoc = {};
  const description: string[] = [];
  let inTags = false;
  for (const line of lines) {
    const tag = /^@(\w+)\s*(.*)$/.exec(line.trim());
    if (tag) {
      inTags = true;
      if (tag[1] === 'deprecated') doc.deprecated = tag[2].trim() || true;
    } else if (!inTags) {
      description.push(line);
    }
  }
  const text = description.join('\n').trim();
  if (text) doc.description = text;
  return doc.description !== undefined || doc.deprecated !== undefined ? doc : undefined;
}

// Returns a lookup from a position in the comment-stripped text to the
// `/** ... */` doc comment directly before it in the original css (only
// whitespace in between), if any.
function makeDocReader(css: string, stripped: StrippedCss): (strippedPos: number) => VarDoc | undefined {
  const commentStartByEnd = new Map(stripped.comments.map(([start, end]) => [end, start]));
  return (strippedPos) => {
    let end = toRawPosition(stripped, strippedPos);
    while (end > 0 && /\s/.test(css[end - 1])) end--;
    const start = commentStartByEnd.get(end);
    if (start === undefined || !css.startsWith('/**', start) || end - start <= 4) return undefined;
    return parseDocComment(css.slice(start + 3, end - 2));
  };
}

export interface ThemedDeclarations {
  /** Base values, from `:root`/`@theme`/`selectors` blocks outside any theme block. */
  declarations: Map<string, string>;
  /**
   * Names whose base value is conditional: only declared inside an
   * `@media`/`@supports`/`@container`/`@scope`/`@starting-style` rule, or a rule nested in a base block.
   */
  conditional: Set<string>;
  /** The rank of each base value's declaration, for merging the values of several files. */
  ranks: Map<string, Rank>;
  /** Per theme name, the values declared inside that theme's blocks. */
  themes: Map<string, Map<string, string>>;
  /** `/** ... *\/` doc comments placed directly before a declaration — from a base block, else from a theme block. */
  docs: Map<string, VarDoc>;
  /**
   * Declared names left out because they can only be written with an escape
   * (`--a\:b`), as written. One that stands for a plain name (`--\31 0` for
   * `--10`) is read as that name instead.
   */
  skipped: string[];
}

// Like parseVarDeclarations, but also collects values per theme. A theme is a
// selector (`[data-theme="dark"]`, `.dark`) or an `@media` prelude
// (`@media (prefers-color-scheme: dark)`, whose `:root`/`@theme`/`selectors`
// blocks are read — or its own declarations, when it's nested in a block). Theme blocks
// are excluded from the base values, so a theme can't overwrite the default
// value. Last declaration wins, per theme.
export function parseThemedDeclarations(
  css: string,
  selectors: string[] | undefined,
  themes: Record<string, string>,
  syntax: CssSyntax = 'scss',
): ThemedDeclarations {
  const strippedCss = stripCommentsWithMap(css, syntax);
  const stripped = strippedCss.text;
  const docAt = makeDocReader(css, strippedCss);
  const themeDocs = new Map<string, VarDoc>();
  const themeValues = new Map<string, Map<string, string>>();
  const skip: Range[] = [];
  const skipped = new Set<string>();
  // Where each base selector block starts, and where its selector matched. A
  // block shared with a theme (`:root, [data-theme="dark"] { ... }`) has the
  // base match in a different selector-list segment than the theme's, so it
  // must not be skipped from the base values — while `:root[data-theme=...]`
  // (the theme selector compounded onto the base one) still is.
  const maskedSelectors = maskInert(stripped);
  const basePositions = new Map<number, number[]>();
  const baseSelectors = [...BASE_SELECTORS, ...(selectors ?? [])];
  forEachSelectorBlock(stripped, baseSelectors, (_block, [start], _selector, position) => {
    const positions = basePositions.get(start);
    if (positions) positions.push(position);
    else basePositions.set(start, [position]);
  });
  for (const [themeName, themeSelector] of Object.entries(themes)) {
    const collector = makeDeclarationCollector();
    themeValues.set(themeName, collector.declarations);
    const onProperty = (name: string, value: string, position: number, important: boolean, own: boolean) => {
      // A declaration of the theme block itself outranks one from a rule nested
      // in it (`&:hover`, `@media (...)`) — which is a fallback, so a name
      // declared only there still doesn't disappear from the theme.
      const rank = own
        ? important ? Rank.Important : Rank.Plain
        : important ? Rank.ConditionalImportant : Rank.Conditional;
      if (!collector.add(name, value, rank)) return;
      const doc = docAt(position);
      if (doc) themeDocs.set(name, doc);
    };
    const collect = (block: string, offset: number) => {
      const inNested = rangeLookup(nestedRanges(block));
      forEachProperty(block, (name, value, position, important) => {
        onProperty(name, value, position, important, !inNested(position - offset));
      }, offset, skipped);
    };
    const selector = themeSelector.trim();
    if (/^@media\b/i.test(selector)) {
      forEachMediaBlock(stripped, selector, (mediaBlock, range) => {
        skip.push(range);
        // Nested in a block (`:root { @media (...) { --x: ... } }`), it holds the declarations itself.
        forEachOwnProperty(mediaBlock, (name, value, position, important) => onProperty(name, value, position, important, true), range[0], skipped);
        forEachSelectorBlock(mediaBlock, baseSelectors, (block, [innerStart]) => collect(block, range[0] + innerStart));
      });
    } else {
      forEachSelectorBlock(stripped, [selector], (block, range, _themeSelector, position) => {
        const bases = basePositions.get(range[0]) ?? [];
        const sharedWithBase = bases.some((basePosition) => !sameSelectorSegment(maskedSelectors, basePosition, position));
        if (!sharedWithBase) skip.push(range);
        collect(block, range[0]);
      });
    }
  }
  const { declarations, ranks, add } = makeDeclarationCollector();
  const docs = new Map<string, VarDoc>();
  scanDeclarations(css, selectors, (name, value, position, rank) => {
    if (!add(name, value, rank)) return;
    const doc = docAt(position);
    if (doc) docs.set(name, doc);
  }, skip, stripped, skipped, syntax);
  for (const [name, doc] of themeDocs) {
    if (!docs.has(name)) docs.set(name, doc);
  }
  const conditional = new Set([...ranks].filter(([, rank]) => rank < Rank.Layered).map(([name]) => name));
  return { declarations, conditional, ranks, themes: themeValues, docs, skipped: [...skipped] };
}

export interface PropertyRule {
  syntax?: string;
  inherits?: string;
  initialValue?: string;
}

const PROPERTY_DESCRIPTORS = [
  ['syntax', 'syntax'],
  ['inherits', 'inherits'],
  ['initial-value', 'initialValue'],
] as const;

// Parses `@property --name { syntax: '...'; inherits: ...; initial-value: ...; }`
// rules, as registered via the CSS Properties and Values API. Last rule for a
// given name wins, matching parseVarDeclarations' convention.
export function parsePropertyRules(css: string, syntax: CssSyntax = 'scss'): Map<string, PropertyRule> {
  const stripped = stripComments(css, syntax);
  const rules = new Map<string, PropertyRule>();
  const maskedCss = maskInert(stripped);
  // The at-rule and its descriptors are keywords, read in any case; the
  // name is captured as written — custom property names are case-sensitive.
  const openRegex = new RegExp(`@property\\s+(${NAME})\\s*\\{`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = openRegex.exec(maskedCss))) {
    const name = match[1];
    const start = match.index + match[0].length;
    const block = extractBlock(stripped, start, maskedCss);
    const masked = maskQuotedContent(block);
    const rule: PropertyRule = {};
    for (const [descriptor, key] of PROPERTY_DESCRIPTORS) {
      const descRegex = new RegExp(`(?:^|[;{\\s])${descriptor}(?=\\s*:)`, 'i');
      const descMatch = descRegex.exec(masked);
      if (!descMatch) continue;
      const nameEnd = descMatch.index + descMatch[0].length;
      const colonIndex = block.indexOf(':', nameEnd);
      rule[key] = extractValue(block, colonIndex + 1);
    }
    if (Object.keys(rule).length > 0) rules.set(name, rule);
    openRegex.lastIndex = start + block.length + 1;
  }
  return rules;
}


// Maps a position in comment-stripped text back to the original text.
function toRawPosition(stripped: StrippedCss, strippedPos: number): number {
  const index = lastAtOrBefore(stripped.removed, strippedPos, (span) => span.at);
  return index === -1 ? strippedPos : strippedPos + stripped.removed[index].shift;
}

// The index of the last item of a sorted list whose key is at most `value`, or -1.
function lastAtOrBefore<T>(items: T[], value: number, key: (item: T) => number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (key(items[middle]) <= value) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

// Where each line of text starts, to turn a position into a line and column.
export function lineStartsOf(text: string): number[] {
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  return lineStarts;
}

const startOf = (lineStart: number): number => lineStart;

export interface VarReference {
  name: string;
  /** Whether the reference has a fallback, e.g. `var(--x, red)`. */
  hasFallback: boolean;
  /** 1-based line and column of `var(` in the original css. */
  line: number;
  column: number;
}

// `var(--name)` or `var(--name, ...)`. The name has to be complete — followed
// by `)` or `,`: one cut short by an interpolation (SCSS `var(--color-#{$name})`,
// Less `var(--size-@{n})`) names no single variable, and isn't a reference.
const CSS_REF_RE = new RegExp(`\\bvar\\(\\s*(${NAME})\\s*(?:(,)|\\))`, 'gi');

// Every `var(--name)` reference in css, outside comments and quoted strings.
export function parseVarReferences(css: string, syntax: CssSyntax = 'scss'): VarReference[] {
  const stripped = stripCommentsWithMap(css, syntax);
  const masked = maskQuotedContent(stripped.text);
  const lineStarts = lineStartsOf(css);
  const refs: VarReference[] = [];
  for (const match of masked.matchAll(CSS_REF_RE)) {
    const rawPos = toRawPosition(stripped, match.index);
    const line = lastAtOrBefore(lineStarts, rawPos, startOf);
    refs.push({ name: match[1], hasFallback: match[2] === ',', line: line + 1, column: rawPos - lineStarts[line] + 1 });
  }
  return refs;
}

// `var(--name)` — or Tailwind v4's `bg-(--name)` / `bg-(color:--name)` shorthand.
// As in CSS, a name cut short isn't a reference: `var(--color-${name})` in a
// template literal, or `'var(--size-' + n + ')'`.
const SOURCE_REF_RE = new RegExp(`\\bvar\\(\\s*(${NAME})\\s*(?:(,)|\\))|(?<=[\\w-]-)\\((?:[\\w-]+:)?(${NAME})\\)`, 'g');

// Every `var(--name)` reference in a source file (TS/JSX, Vue, HTML, ...), and
// every Tailwind `bg-(--name)` shorthand. Textual, unlike parseVarReferences:
// in source code these references live inside strings, so strings aren't
// skipped — and neither are comments. Positions point to `var(` / `(`.
export function parseSourceVarReferences(text: string): VarReference[] {
  const lineStarts = lineStartsOf(text);
  const refs: VarReference[] = [];
  for (const match of text.matchAll(SOURCE_REF_RE)) {
    const line = lastAtOrBefore(lineStarts, match.index, startOf);
    refs.push({
      name: match[1] ?? match[3],
      hasFallback: match[2] === ',',
      line: line + 1,
      column: match.index - lineStarts[line] + 1,
    });
  }
  return refs;
}

const SOURCE_DECLARED_RE = new RegExp(`(?<!${NAME_CHAR})(${NAME})['"\`]?\\s*:`, 'g');
const SET_PROPERTY_RE = new RegExp(`\\bsetProperty\\(\\s*['"\`](${NAME})['"\`]`, 'g');

// Custom properties a source file sets itself: as an object key (`'--gap': 4`,
// `{ "--gap": ... }`), in a `style` attribute (`style="--gap: 4px"`), or with
// `setProperty('--gap', ...)`. Textual, like parseSourceVarReferences.
export function parseSourceDeclaredNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(SOURCE_DECLARED_RE)) names.add(match[1]);
  for (const match of text.matchAll(SET_PROPERTY_RE)) names.add(match[1]);
  return names;
}

const CSS_DECLARED_RE = new RegExp(`(?<!${NAME_CHAR}|&)(${WRITTEN_NAME})\\s*:`, 'g');
const PROPERTY_NAME_RE = new RegExp(`@property\\s+(${NAME})`, 'gi');

// Every custom property name declared anywhere in css — in any block, not just
// the scanned selectors — plus every `@property`-registered name.
export function parseDeclaredNames(css: string, syntax: CssSyntax = 'scss'): Set<string> {
  const masked = maskQuotedContent(stripComments(css, syntax));
  const names = new Set<string>();
  // Lenient about what precedes a name (`@apply [--gap:4px]` counts), short of
  // selector text: `.btn--active:hover`, or a nested `&--active:hover`.
  for (const match of masked.matchAll(CSS_DECLARED_RE)) names.add(unescapeName(match[1]) ?? match[1]);
  for (const match of masked.matchAll(PROPERTY_NAME_RE)) names.add(match[1]);
  return names;
}
