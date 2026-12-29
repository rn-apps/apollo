import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FilterForm } from './filter-form';
import { Filters } from './query-filters';

async function mount(filters: Filters) {
  const fixture = TestBed.createComponent(FilterForm);
  fixture.componentRef.setInput('filters', filters);
  const applied: Filters[] = [];
  const cancelled = vi.fn();
  fixture.componentInstance.applied.subscribe((f) => applied.push(f));
  fixture.componentInstance.cancelled.subscribe(cancelled);
  await fixture.whenStable();
  return { fixture, applied, cancelled };
}

const el = (fixture: ComponentFixture<unknown>) =>
  fixture.nativeElement as HTMLElement;
const button = (fixture: ComponentFixture<unknown>, text: string) =>
  Array.from(el(fixture).querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  )!;
const inputs = (fixture: ComponentFixture<unknown>) =>
  Array.from(el(fixture).querySelectorAll('input'));

describe('filter form', () => {
  it('S4.2.12: form', async () => {
    const { fixture, applied, cancelled } = await mount({
      genres: 'Jazz',
      year: '1959',
    });
    expect(
      Array.from(el(fixture).querySelectorAll('.rnf-field-label')).map((l) =>
        l.textContent?.trim(),
      ),
    ).toEqual(['Title', 'Artist', 'Album', 'Album artist', 'Genre', 'Year']);
    expect(inputs(fixture).map((i) => i.value)).toEqual([
      '',
      '',
      '',
      '',
      'Jazz',
      '1959',
    ]);

    const title = inputs(fixture)[0];
    title.value = 'So What';
    title.dispatchEvent(new Event('input'));
    button(fixture, 'Apply').click();
    expect(applied).toEqual([
      { title: 'So What', genres: 'Jazz', year: '1959' },
    ]);

    button(fixture, 'Clear filters').click();
    expect(applied[1]).toEqual({});

    button(fixture, 'Cancel').click();
    expect(cancelled).toHaveBeenCalledTimes(1);

    const empty = await mount({});
    const clear = button(empty.fixture, 'Clear filters');
    expect(
      clear.disabled || clear.getAttribute('aria-disabled') === 'true',
    ).toBe(true);
    clear.click();
    expect(empty.applied).toEqual([]);
  });
});
