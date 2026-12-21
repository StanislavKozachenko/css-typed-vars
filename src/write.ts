import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Thrown when the output path can't be used: the message says why, on one line.
export class OutputError extends Error {
  /** The system error code behind it (`EACCES`, `EROFS`), when there is one. */
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

const REASONS: Record<string, string> = {
  EACCES: 'permission denied',
  EPERM: 'permission denied',
  EROFS: 'the file system is read-only',
  ENOTDIR: 'part of its path is a file, not a directory',
  EEXIST: 'part of its path is a file, not a directory',
};

// Whether two generated outputs are the same content: line endings alone
// (`\n` vs `\r\n`, as a Windows checkout or editor writes them) don't make
// one out of date. Only a `\r\n` pair is read as one; a lone `\r` stays what
// it was, since no generator here writes one.
export const sameGeneratedContent = (a: string, b: string): boolean =>
  a === b || a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

// Writes a generated file, creating its directory first if needed. Leaves a
// file that already has this content untouched, so an unchanged
// regeneration doesn't wake up file watchers (tsc --watch, a dev server, an
// IDE) downstream. Resolves to whether the file was written.
export async function writeOutput(path: string, content: string): Promise<boolean> {
  const current = await readFile(path, 'utf8').catch(() => null);
  if (current !== null && sameGeneratedContent(current, content)) return false;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, 'utf8');
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    // Asked rather than read from the code, which differs between platforms for a directory.
    const isDirectory = await stat(path).then((stats) => stats.isDirectory(), () => false);
    throw new OutputError(`css-typed-vars: cannot write "${path}": ${isDirectory ? 'it is a directory' : REASONS[code ?? ''] ?? message}.`, code);
  }
  return true;
}
