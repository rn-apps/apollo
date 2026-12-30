import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|-\[#/;

function collect(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return collect(path);
    return /\.(ts|html|scss)$/.test(entry.name) &&
      entry.name !== 'theme.spec.ts'
      ? [path]
      : [];
  });
}

function read(path: string): string {
  if (!existsSync(path)) throw new Error(`Missing file: ${path}`);
  return readFileSync(path, 'utf8');
}

function names(css: string): Set<string> {
  return new Set([...css.matchAll(/(--rnf-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
}

function themeColors() {
  const theme = read(join(root, 'apps/web/src/styles/theme-apollo.css'));
  const token = (name: string) => {
    const found = new RegExp(`${name}:\\s*([^;]+);`).exec(theme);
    if (!found) throw new Error(`Missing token: ${name}`);
    return found[1].trim();
  };
  const rgb = (name: string) => {
    const hex = /^#([0-9a-f]{6})$/i.exec(token(name))![1];
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  };
  return { token, rgb };
}

function luminance(color: number[]): number {
  const [r, g, b] = color.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number[], b: number[]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe('theme', () => {
  it('S2.4.1: no colour literals', () => {
    const files = [
      ...collect(join(root, 'apps/web/src/app')),
      join(root, 'apps/web/src/styles/base.css'),
    ];
    const offenders = files.filter((file) => LITERAL.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it('S2.4.1: tokens set', () => {
    const ngkit = names(
      read(join(root, 'node_modules/@rn-forge/ng-tailwind/assets/tokens.css')),
    );
    const theme = names(
      read(join(root, 'apps/web/src/styles/theme-apollo.css')),
    );
    expect(ngkit.size).toBeGreaterThan(0);
    expect([...ngkit].filter((name) => !theme.has(name))).toEqual([]);
  });

  it('S4.2.7: contrast', () => {
    const { token, rgb } = themeColors();

    expect(token('--rnf-grid-row-selected').replace(/\s+/g, '')).toBe(
      'color-mix(insrgb,var(--rnf-accent)14%,var(--rnf-surface-1))',
    );
    const surface = rgb('--rnf-surface-1');
    const tint = rgb('--rnf-accent').map(
      (channel, i) => 0.14 * channel + 0.86 * surface[i],
    );
    for (const name of ['--rnf-text', '--rnf-text-muted']) {
      expect(contrast(rgb(name), tint), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('S2.9.1: hero action contrast', () => {
    const { token, rgb } = themeColors();
    const [r, g, b, alpha] = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/
      .exec(token('--apollo-hero-action-bg-hover'))!
      .slice(1)
      .map(Number);
    for (const name of ['--apollo-hero-1', '--apollo-hero-2']) {
      const fill = rgb(name).map(
        (channel, i) => alpha * [r, g, b][i] + (1 - alpha) * channel,
      );
      expect(contrast(rgb('--rnf-text'), fill), name).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('S2.9.2: badge contrast', () => {
    const { rgb } = themeColors();
    const mix = (top: number[], base: number[]) =>
      top.map((channel, i) => 0.14 * channel + 0.86 * base[i]);
    const info = rgb('--rnf-info');
    const surfaces = {
      'surface-1': rgb('--rnf-surface-1'),
      'surface-2': rgb('--rnf-surface-2'),
      'row-selected': mix(rgb('--rnf-accent'), rgb('--rnf-surface-1')),
    };
    for (const [name, surface] of Object.entries(surfaces)) {
      expect(contrast(info, mix(info, surface)), name).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('S4.2.5: touch size', () => {
    const theme = read(join(root, 'apps/web/src/styles/theme-apollo.css'));
    const coarse =
      /@media \(pointer: coarse\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/.exec(theme);
    expect(coarse).not.toBeNull();
    const [, block] = coarse!;
    expect(block).toMatch(/--rnf-grid-row-height:\s*44px;/);
    expect(block).toMatch(/--rnf-grid-check-width:\s*44px;/);
    expect(coarse!.index).toBeGreaterThan(
      theme.indexOf('--rnf-grid-check-width: 2.5rem'),
    );
  });
});
