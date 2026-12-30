import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  provideRnfToasts,
  RnfToasts,
  RnfToastStack,
} from '@rn-forge/ng-tailwind';
import { vi } from 'vitest';

@Component({
  selector: 'app-test-toasts',
  imports: [RnfToastStack],
  template: '<rnf-toast-stack />',
})
class Host {}

describe('ngkit feedback', () => {
  it('S3.3.1: toast action', async () => {
    TestBed.configureTestingModule({
      providers: [provideRnfToasts({ closeLabel: 'Close' })],
    });
    const fixture = TestBed.createComponent(Host);
    const toasts = TestBed.inject(RnfToasts);
    const run = vi.fn();
    toasts.show({
      message: 'Tags saved',
      action: { label: 'Undo', run },
      durationMs: 0,
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Tags saved');

    const undo = Array.from(el.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Undo',
    );
    undo?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts.toasts()).toHaveLength(0);
    expect(el.textContent).not.toContain('Tags saved');
  });
});
