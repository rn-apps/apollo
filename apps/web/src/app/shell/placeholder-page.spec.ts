import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { PlaceholderPage } from './placeholder-page';

describe('placeholder page', () => {
  it('S2.5.6: says so', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'inbox', component: PlaceholderPage }]),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/inbox');
    harness.detectChanges();
    const el = harness.routeNativeElement;
    expect(el?.querySelector('h1')?.textContent?.trim()).toBe('Inbox');
    expect(el?.textContent).toContain('Not built yet');
  });
});
