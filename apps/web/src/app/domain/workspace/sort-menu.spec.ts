import { TestBed } from '@angular/core/testing';
import { SortMenu, SortOrder } from './sort-menu';

const orders: readonly SortOrder[] = [
  { label: 'Default order', term: null },
  { label: 'Title', term: 'title+' },
  { label: 'Newest first', term: 'year-' },
];

async function mount(current: string | null) {
  const fixture = TestBed.createComponent(SortMenu);
  fixture.componentRef.setInput('orders', orders);
  fixture.componentRef.setInput('current', current);
  const chosen: (string | null)[] = [];
  fixture.componentInstance.chosen.subscribe((term) => chosen.push(term));
  await fixture.whenStable();
  const button = (fixture.nativeElement as HTMLElement).querySelector(
    'button',
  )!;
  return { fixture, button, chosen };
}

const items = () =>
  Array.from(
    document.body.querySelectorAll<HTMLButtonElement>(
      'rnf-menu [role=menuitemradio]',
    ),
  );

describe('sort menu', () => {
  it('S4.2.11: menu', async () => {
    const { fixture, button, chosen } = await mount('year-');
    expect(button.textContent?.trim()).toBe('Sort');
    const open = async () => {
      button.click();
      await fixture.whenStable();
    };
    const pick = async (label: string) => {
      items()
        .find((i) => i.textContent?.trim() === label)!
        .click();
      await fixture.whenStable();
    };

    await open();
    expect(items().map((i) => i.textContent?.trim())).toEqual([
      'Default order',
      'Title',
      'Newest first',
    ]);
    expect(items().map((i) => i.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'true',
    ]);
    await pick('Title');
    await open();
    await pick('Default order');
    expect(chosen).toEqual(['title+', null]);
  });

  it('S4.2.11: accessible name', async () => {
    for (const [current, name] of [
      ['year-', 'Sort: Newest first'],
      [null, 'Sort: Default order'],
      ['bitrate-', 'Sort'],
    ] as const) {
      const { button } = await mount(current);
      expect(button.getAttribute('aria-label')).toBe(name);
    }
  });
});
