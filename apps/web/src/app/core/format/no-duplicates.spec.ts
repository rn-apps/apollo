import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const src = join(process.cwd(), 'apps/web/src');
const format = join(src, 'app', 'core', 'format') + sep;
const pattern =
  /\b(function\s+(bytes|duration|formatTime)\b|const\s+(bytes|duration|formatTime)\s*=)/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

describe('no duplicates', () => {
  it('S4.8.1: no duplicates', () => {
    const offenders = files(src)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .filter((f) => !f.startsWith(format))
      .filter((f) => pattern.test(readFileSync(f, 'utf8')));
    expect(offenders, `Local duplicates: ${offenders.join(', ')}`).toEqual([]);
  });
});
