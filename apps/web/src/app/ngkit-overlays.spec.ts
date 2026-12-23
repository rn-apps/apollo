import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  RnfModal,
  RnfModalActions,
  RnfModals,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { vi } from 'vitest';

@Component({
  selector: 'app-test-panel',
  imports: [RnfModal, RnfModalTitle, RnfModalActions],
  template: `<rnf-modal [dirty]="true" [discard]="discard"
    ><h2 rnfModalTitle>Edit</h2>
    <p>Body</p>
    <div rnfModalActions><button type="button">Save</button></div></rnf-modal
  >`,
})
class Panel {
  readonly discard = {
    title: 'Discard changes?',
    message: 'Your edits will be lost.',
    confirmLabel: 'Discard',
    cancelLabel: 'Keep editing',
    tone: 'danger' as const,
  };
}

const text = () => document.body.textContent ?? '';

describe('ngkit overlays', () => {
  it('S3.1.1: side panel dirty guard', async () => {
    const modals = TestBed.inject(RnfModals);
    const ref = modals.open(Panel, { size: 'drawer', ariaLabel: 'Edit' });
    const closed = vi.fn();
    ref.closed.subscribe(closed);
    await TestBed.inject(ApplicationRef).whenStable();

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await TestBed.inject(ApplicationRef).whenStable();
    expect(text()).toContain('Discard changes?');

    const keep = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Keep editing',
    );
    keep?.click();
    await TestBed.inject(ApplicationRef).whenStable();

    expect(text()).not.toContain('Discard changes?');
    expect(text()).toContain('Edit');
    expect(closed).not.toHaveBeenCalled();

    ref.close();
  });
});
