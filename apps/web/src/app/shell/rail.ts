import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { NAV_SECTIONS, isActiveRoute } from './navigation';

/** The primary navigation rail: full, or icons-only when `compact`. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  selector: 'app-rail',
  templateUrl: './rail.html',
})
export class Rail {
  readonly compact = input(false);
  protected readonly sections = NAV_SECTIONS;
  private readonly router = inject(Router);
  private readonly path = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects.split(/[?#]/)[0]),
    ),
    { initialValue: this.router.url.split(/[?#]/)[0] },
  );

  protected active(href: string): boolean {
    return isActiveRoute(href, this.path());
  }
}
