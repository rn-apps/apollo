import { DestroyRef, Injectable, Signal, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { fromEvent, map } from 'rxjs';

export type ShellLayout = 'full' | 'icons' | 'tabs';

/** The shell layout for a viewport width in CSS pixels. */
export function layoutFor(width: number): ShellLayout {
  if (width > 1100) return 'full';
  if (width >= 820) return 'icons';
  return 'tabs';
}

/** The current shell layout, following window resizes. */
@Injectable({ providedIn: 'root' })
export class Viewport {
  readonly layout: Signal<ShellLayout> = toSignal(
    fromEvent(window, 'resize').pipe(
      map(() => layoutFor(window.innerWidth)),
      takeUntilDestroyed(inject(DestroyRef)),
    ),
    { initialValue: layoutFor(window.innerWidth) },
  );
}
