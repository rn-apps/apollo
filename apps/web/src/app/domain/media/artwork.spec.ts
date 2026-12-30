import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { Artwork, trackArtworkUrl } from './artwork';

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

describe('artwork', () => {
  const create = async (url: string | null) => {
    const fixture = TestBed.createComponent(Artwork);
    fixture.componentRef.setInput('url', url);
    fixture.componentRef.setInput('size', 64);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const set = async (next: string | null) => {
      fixture.componentRef.setInput('url', next);
      await fixture.whenStable();
    };
    return { fixture, el, set, img: () => el.querySelector('img') };
  };

  it('S7.7.2: fallback', async () => {
    const { fixture, el, set, img } = await create(null);
    const classes = el.className;
    expect(el.textContent?.trim()).toBe('♫');
    expect(img()).toBeNull();

    await set('/a');
    expect(img()?.getAttribute('src')).toBe('/a?size=64');
    expect(el.textContent).not.toContain('♫');
    expect(el.className).toBe(classes);

    img()!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.textContent?.trim()).toBe('♫');
    expect(img()).toBeNull();
    expect(el.className).toBe(classes);

    await set('/b?x=1');
    expect(img()?.getAttribute('src')).toBe('/b?x=1&size=64');
    expect(el.className).toBe(classes);
  });

  it('S7.7.2: fallback (new element)', async () => {
    const { set, img } = await create('/a');
    const first = img();
    expect(first).not.toBeNull();
    await set('/b');
    expect(img()).not.toBeNull();
    expect(img()).not.toBe(first);
  });

  it('S7.7.2: fallback (flag)', () => {
    expect(trackArtworkUrl(7, false)).toBeNull();
    for (const flag of [true, null, undefined]) {
      expect(trackArtworkUrl(7, flag)).toBe('/v1/tracks/7/artwork');
    }
  });

  it('S7.7.2: one component', () => {
    const root = join(process.cwd(), 'apps/web/src/app');
    const found = files(root)
      .filter((f) => /\.(ts|html)$/.test(f) && !f.endsWith('.spec.ts'))
      .filter((f) =>
        (readFileSync(f, 'utf8').match(/<img\b[^>]*>/g) ?? []).some(
          (tag) => !tag.includes('src="icon.svg"'),
        ),
      )
      .map((f) =>
        f
          .slice(root.length + 1)
          .split('\\')
          .join('/'),
      );
    expect(found).toEqual(['domain/media/artwork.ts']);
  });
});
