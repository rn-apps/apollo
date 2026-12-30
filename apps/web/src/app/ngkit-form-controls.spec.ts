import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RnfTriState, RnfTriStateField } from '@rn-forge/ng-tailwind';

@Component({
  selector: 'app-test-tri-state',
  imports: [RnfTriStateField],
  template: `
    <rnf-tri-state
      #f
      [initial]="{ mixed: ['Jazz', 'Blues'] }"
      [(state)]="state"
      mixedLabel="Mixed"
      clearLabel="Clear genre">
      <input
        [value]="f.draft() ?? ''"
        [placeholder]="f.placeholder() ?? ''"
        (input)="f.edit($any($event.target).value)" />
    </rnf-tri-state>
  `,
})
class Host {
  readonly state = signal<RnfTriState<string>>({ state: 'untouched' });
}

describe('ngkit form controls', () => {
  it('S3.2.1: tri-state', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Jazz');
    expect(el.textContent).toContain('Blues');

    const input = el.querySelector('input') as HTMLInputElement;
    input.value = 'Rock';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(fixture.componentInstance.state()).toEqual({
      state: 'set',
      value: 'Rock',
    });

    input.value = '';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(fixture.componentInstance.state()).toEqual({ state: 'untouched' });

    const clear = el.querySelector(
      'button[aria-label="Clear genre"]',
    ) as HTMLButtonElement | null;
    (
      clear ??
      Array.from(el.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Clear genre'),
      )
    )?.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.state()).toEqual({ state: 'delete' });
  });
});
