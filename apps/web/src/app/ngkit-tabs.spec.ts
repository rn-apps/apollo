import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  RnfTab,
  RnfTabList,
  RnfTabPanel,
  RnfTabs,
} from '@rn-forge/ng-tailwind';
import { urlState } from './core/url-state';

@Component({
  selector: 'app-test-tabs',
  imports: [RnfTabs, RnfTabList, RnfTab, RnfTabPanel],
  template: `
    <rnf-tabs
      [selected]="state.view() ?? ''"
      (selectedChange)="state.view.set($event)">
      <div rnfTabList ariaLabel="Views">
        <button rnfTab value="songs" type="button">Songs</button>
        <button rnfTab value="albums" type="button">Albums</button>
      </div>
      <div rnfTabPanel value="songs">Songs panel</div>
      <div rnfTabPanel value="albums">Albums panel</div>
    </rnf-tabs>
  `,
})
class Host {
  readonly state = urlState();
}

describe('ngkit tabs', () => {
  it('S3.4.1: url tabs', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'library', component: Host }])],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/library?view=albums', Host);
    const el = harness.fixture.nativeElement as HTMLElement;
    const tab = (name: string) =>
      Array.from(el.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === name,
      ) as HTMLButtonElement;

    expect(tab('Albums').getAttribute('aria-selected')).toBe('true');
    expect(tab('Songs').getAttribute('aria-selected')).toBe('false');

    tab('Songs').click();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(TestBed.inject(Router).url).toContain('view=songs');
    expect(tab('Songs').getAttribute('aria-selected')).toBe('true');
  });
});
