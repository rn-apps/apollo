import {
  DestroyRef,
  EnvironmentProviders,
  Injectable,
  effect,
  inject,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
  signal,
  untracked,
  Signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { RnfModals } from '@rn-forge/ng-tailwind';
import { filter, firstValueFrom } from 'rxjs';
import { MEDIA_ADAPTERS, MediaTarget } from '../media/media';
import { decodeTarget, encodeTarget } from '../media/target-codec';
import { MediaEditorData, MediaEditorPanel } from './media-editor-panel';

/** Opens the media editor panel; provided with MEDIA_ADAPTERS by provideMediaEditor(). */
@Injectable()
export class MediaEditor {
  private readonly modals = inject(RnfModals);
  private readonly adapters = inject(MEDIA_ADAPTERS);
  private readonly state = signal<MediaTarget | null>(null);

  /** The open panel's target, following previous/next; null when closed. */
  readonly current: Signal<MediaTarget | null> = this.state.asReadonly();

  /** Opens the panel on `target` within `list` (default `[target]`); resolves when it closes. */
  async open(
    target: MediaTarget,
    list: readonly MediaTarget[] = [target],
  ): Promise<void> {
    if (this.state() !== null) return;
    const key = encodeTarget(target);
    let index = list.findIndex((t) => encodeTarget(t) === key);
    if (index < 0) {
      list = [target];
      index = 0;
    }
    this.state.set(target);
    const ref = this.modals.open<MediaEditorPanel, MediaEditorData, void>(
      MediaEditorPanel,
      {
        size: 'drawer',
        data: { adapters: this.adapters, list, index, current: this.state },
      },
    );
    await firstValueFrom(ref.closed, { defaultValue: undefined });
    this.state.set(null);
  }
}

/** Provides MediaEditor and binds `?item=` to it; for a route's `providers`, beside MEDIA_ADAPTERS. */
export function provideMediaEditor(): EnvironmentProviders {
  return makeEnvironmentProviders([
    MediaEditor,
    provideEnvironmentInitializer(bind),
  ]);
}

function bind(): void {
  const router = inject(Router);
  const editor = inject(MediaEditor);
  const destroyRef = inject(DestroyRef);
  const urlItem = (): string | null =>
    router.routerState.snapshot.root.queryParamMap.get('item');
  const navigate = (item: string | null): void => {
    void router.navigate([], {
      queryParams: { item },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  };

  let last: string | null = null;
  router.events
    .pipe(
      filter((e) => e instanceof NavigationEnd),
      takeUntilDestroyed(destroyRef),
    )
    .subscribe(() => {
      const item = urlItem();
      if (item === last) return;
      last = item;
      const target = item === null ? null : decodeTarget(item);
      if (target === null || editor.current() !== null) return;
      void editor.open(target);
    });

  let wasTarget = false;
  effect(() => {
    const t = editor.current();
    untracked(() => {
      if (t !== null) {
        wasTarget = true;
        const key = encodeTarget(t);
        if (urlItem() !== key) navigate(key);
      } else if (wasTarget) {
        wasTarget = false;
        if (urlItem() !== null) navigate(null);
      }
    });
  });
}
