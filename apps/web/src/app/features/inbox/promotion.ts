import { Injectable, signal } from '@angular/core';

/** The inbox files under promotion review, in list order; kept in memory only. */
@Injectable({ providedIn: 'root' })
export class Promotion {
  readonly paths = signal<readonly string[]>([]);
}
