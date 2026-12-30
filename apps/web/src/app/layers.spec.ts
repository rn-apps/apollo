import { ESLint } from 'eslint';
import { join } from 'node:path';

const web = join(process.cwd(), 'apps/web');
const eslint = new ESLint({
  cwd: web,
  overrideConfigFile: 'eslint.config.mjs',
});

async function findings(
  file: string,
  code: string,
  ruleId = 'apollo/layers',
): Promise<string[]> {
  const [result] = await eslint.lintText(code, {
    filePath: join(web, 'src/app', file),
  });
  return result.messages
    .filter((m) => m.ruleId === ruleId)
    .map((m) => m.message);
}

describe('layers', () => {
  it('S2.6.1: core imports no other layer', async () => {
    expect(await findings('core/a.ts', "import '../shell/nav';")).toEqual([
      'core may not import shell ("../shell/nav").',
    ]);
    expect(await findings('core/a.ts', "import '../api/client';")).toEqual([]);
    expect(await findings('core/x/a.ts', "import '../b';")).toEqual([]);
  });

  it('S2.6.2: shell may import domain', async () => {
    expect(await findings('shell/a.ts', "import '../domain/x';")).toEqual([]);
    expect(
      await findings('shell/a.ts', "import '../core/x'; import './b';"),
    ).toEqual([]);
    expect(await findings('domain/a.ts', "import '../shell/x';")).toEqual([
      'domain may not import shell ("../shell/x").',
    ]);
    expect(
      await findings('shell/a.ts', "import '../features/library/x';"),
    ).toHaveLength(1);
  });

  it('S2.6.1: domain imports only core', async () => {
    expect(await findings('domain/a.ts', "import '../core/x';")).toEqual([]);
    expect(await findings('shell/a.ts', "import '../core/x';")).toEqual([]);
    expect(await findings('domain/a.ts', "import '../shell/x';")).toHaveLength(
      1,
    );
    expect(
      await findings('domain/a.ts', "import '../features/library/x';"),
    ).toHaveLength(1);
  });

  it('S2.6.1: a feature imports no other feature', async () => {
    expect(
      await findings('features/library/a.ts', "import '../albums/x';"),
    ).toEqual([
      'features/library may not import features/albums ("../albums/x").',
    ]);
    expect(
      await findings('features/library/sub/a.ts', "import '../a';"),
    ).toEqual([]);
    expect(
      await findings(
        'features/library/a.ts',
        "import '../../core/x'; import '../../shell/x'; import '../../domain/x';",
      ),
    ).toEqual([]);
  });

  it('S2.6.1: no layer imports the root', async () => {
    expect(
      await findings('shell/a.ts', "import '../app.routes';"),
    ).toHaveLength(1);
    expect(
      await findings(
        'app.routes.ts',
        "export const r = () => import('./features/library/page');",
      ),
    ).toEqual([]);
  });

  it('S2.6.1: re-exports and dynamic imports are checked', async () => {
    expect(
      await findings('core/a.ts', "export * from '../shell/x';"),
    ).toHaveLength(1);
    expect(
      await findings('core/a.ts', "export { y } from '../domain/x';"),
    ).toHaveLength(1);
    expect(
      await findings(
        'core/a.ts',
        "export const f = () => import('../features/x/page');",
      ),
    ).toHaveLength(1);
  });

  it('S2.2.2: no HttpClient', async () => {
    const rule = 'no-restricted-imports';
    expect(
      await findings(
        'features/x/a.ts',
        "import { HttpClient } from '@angular/common/http';",
        rule,
      ),
    ).toHaveLength(1);
    expect(
      await findings(
        'features/x/a.ts',
        "import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';",
        rule,
      ),
    ).toEqual([]);
  });
});
