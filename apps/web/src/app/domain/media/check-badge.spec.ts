import { TestBed } from '@angular/core/testing';
import { CheckBadge } from './check-badge';

const MISSING = [
  { key: 'album', label: 'Album' },
  { key: 'albumartist', label: 'Album artist' },
  { key: 'artist', label: 'Artists' },
  { key: 'genres', label: 'Genres' },
  { key: 'composers', label: 'Composers' },
];

async function render(inputs: Record<string, unknown>): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(CheckBadge);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('check badge', () => {
  it('S8.3.2: chips', async () => {
    const el = await render({
      state: 'needs-tags',
      missing: MISSING,
      limit: 2,
    });
    const list = el.querySelector('ul[aria-label="Missing tags"]')!;
    expect(
      Array.from(list.querySelectorAll('rnf-status-badge')).map((b) =>
        b.textContent?.trim(),
      ),
    ).toEqual(['Album', 'Album artist', '+3']);
    const more = list.querySelector('button')!;
    expect(more.textContent?.trim()).toBe('+3');
    expect(more.getAttribute('aria-label')).toBe(
      'Also missing Artists, Genres, Composers',
    );

    expect((await render({ state: 'ready' })).textContent?.trim()).toBe(
      'Ready',
    );
    expect((await render({ state: 'unreadable' })).textContent?.trim()).toBe(
      'Unreadable',
    );
    for (const [status, label] of [
      ['ok', 'Checks pass'],
      ['warning', 'Check warnings'],
      ['error', 'Check errors'],
      ['unchecked', 'Not checked'],
    ]) {
      expect((await render({ status })).textContent?.trim()).toBe(label);
    }
  });
});
