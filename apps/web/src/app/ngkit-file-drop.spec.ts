import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RnfFileDrop, RnfFileRejection } from '@rn-forge/ng-tailwind';
import { vi } from 'vitest';

@Component({
  selector: 'app-test-file-drop',
  imports: [RnfFileDrop],
  template: `<rnf-file-drop
    accept="image/*"
    [maxSize]="4"
    label="Drop an image here"
    buttonLabel="Choose file"
    (fileAccepted)="accepted.push($event)"
    (fileRejected)="rejected.push($event)" />`,
})
class Host {
  readonly accepted: File[] = [];
  readonly rejected: RnfFileRejection[] = [];
}

describe('ngkit file drop', () => {
  it('S3.7.1: file drop', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const host = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    const zone = el.querySelector('rnf-file-drop') as HTMLElement;
    const cover = new File(['abcd'], 'cover.png', { type: 'image/png' });
    const notes = new File(['abcd'], 'notes.txt', { type: 'text/plain' });
    const big = new File(['abcde'], 'big.png', { type: 'image/png' });

    // jsdom cannot build a DataTransfer that holds files.
    const drop = (...files: File[]) => {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { files } });
      zone.dispatchEvent(event);
      fixture.detectChanges();
    };

    expect(zone.textContent).toContain('Drop an image here');
    const button = Array.from(zone.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Choose file',
    ) as HTMLButtonElement;
    expect(button).toBeDefined();

    zone.dispatchEvent(new Event('dragenter', { cancelable: true }));
    fixture.detectChanges();
    expect(zone.hasAttribute('data-drag-over')).toBe(true);

    drop(cover);
    expect(host.accepted).toHaveLength(1);
    expect(host.accepted[0]).toBe(cover);
    expect(host.rejected).toHaveLength(0);
    expect(zone.hasAttribute('data-drag-over')).toBe(false);

    drop(notes, big);
    expect(host.rejected).toHaveLength(2);
    expect(host.rejected[0].file).toBe(notes);
    expect(host.rejected[0].reason).toBe('type');
    expect(host.rejected[1].file).toBe(big);
    expect(host.rejected[1].reason).toBe('size');
    expect(host.accepted).toHaveLength(1);

    const picker = zone.querySelector('input[type=file]') as HTMLInputElement;
    const click = vi.spyOn(picker, 'click').mockImplementation(() => undefined);
    button.click();
    expect(click).toHaveBeenCalledTimes(1);

    Object.defineProperty(picker, 'files', { value: [cover] });
    picker.dispatchEvent(new Event('change'));
    expect(host.accepted).toHaveLength(2);
    expect(host.accepted[1]).toBe(cover);
  });
});
