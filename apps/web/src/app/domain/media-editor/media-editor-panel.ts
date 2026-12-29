import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  WritableSignal,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  CommandRegistry,
  formatShortcut,
  injectInvalidation,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfConfirm,
  RnfConfirmOptions,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
  RnfTab,
  RnfTabList,
  RnfTabPanel,
  RnfTabs,
  RnfTooltip,
} from '@rn-forge/ng-tailwind';
import {
  catchError,
  concat,
  defer,
  firstValueFrom,
  from,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap,
} from 'rxjs';
import type { JobState } from '../../api/client';
import {
  AnnotationForm,
  AnnotationSubject,
} from '../annotations/annotation-form';
import {
  AlbumAnnotationValues,
  AnnotationsApi,
  AnnotationValues,
} from '../annotations/annotations-api';
import { QualityPipe } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { Viewport } from '../../core/viewport';
import { BulkOperation } from '../bulk-edit/bulk';
import { DryRunFlow, DryRunRequest } from '../dry-run/dry-run-flow';
import { Artwork, inboxArtworkUrl, trackArtworkUrl } from '../media/artwork';
import { CheckBadge, missingTags } from '../media/check-badge';
import {
  ApplyResult,
  ArtworkSource,
  Capabilities,
  EditorTarget,
  MediaAdapter,
  MediaItem,
  MediaOp,
  MediaTarget,
  PATH_MISMATCH,
  Plan,
  ReplaceSource,
  TagValues,
  TrimRange,
} from '../media/media';
import { encodeTarget } from '../media/target-codec';
import { PlayIcon } from '../player/play-icon';
import { Player } from '../player/player';
import { PlaylistForm } from '../playlists/playlist-form';
import { PlaylistChanges, PlaylistsApi } from '../playlists/playlists-api';
import { Relocate } from '../relocate/relocate';
import { AlbumAdapter } from './album-adapter';
import { AlbumForm } from './album-form';
import { ArtworkPicker } from './artwork-picker';
import { MediaReplaceForm } from './replace-form';
import { MediaTagsForm } from './tags-form';
import { MediaTrimForm } from './trim-form';

/** An album's save that has queued its job; `trackId` is the album's first track. */
export interface AlbumSave {
  albumId: string;
  jobId: string;
  trackId: number;
}

/** A check being loaded, loaded or failed. */
interface CheckLoad {
  check?: MediaItem['check'];
  loading?: true;
  failed?: true;
}

/** What the media editor panel is opened with. */
export interface MediaEditorData {
  adapters: Record<MediaTarget['kind'], MediaAdapter>;
  /** Null where no route provides one; no album is in the list then. */
  albums: AlbumAdapter | null;
  albumSaved: Subject<AlbumSave>;
  list: readonly EditorTarget[];
  index: number;
  current: WritableSignal<EditorTarget | null>;
}

/** The confirm shown before edits are lost by a move or a close. */
export const DISCARD_CHANGES: RnfConfirmOptions = {
  title: 'Discard changes?',
  message: 'Your edits to this item will be lost.',
  confirmLabel: 'Discard',
  cancelLabel: 'Keep editing',
  tone: 'danger',
};

const PREVIOUS_SHORTCUT = '$mod+ArrowUp';
const NEXT_SHORTCUT = '$mod+ArrowDown';

/** A tab with a null `op` is always enabled. */
interface Tab {
  value: string;
  label: string;
  op: MediaOp | null;
  /** Disables the tab, saying why. */
  reason?: string;
}

const TABS: readonly Tab[] = [
  { value: 'tags', label: 'Tags', op: 'tags' },
  { value: 'artwork', label: 'Artwork', op: 'artwork' },
  { value: 'trim', label: 'Trim', op: 'trim' },
  { value: 'replace', label: 'Replace', op: 'replace' },
  { value: 'checks', label: 'Checks', op: 'check' },
];

/** An album has these only. */
const ALBUM_TABS = TABS.filter((t) => ['tags', 'artwork'].includes(t.value));

const ABOUT_TAB: Tab = { value: 'about', label: 'About', op: null };

/** An artist or a playlist has this only. */
const ABOUT_TABS: readonly Tab[] = [ABOUT_TAB];

const NO_FOLDER = 'This album has no folder in the library';

const NO = { available: false };

/** An artist has its annotation only, a playlist its name; `tags` stands for it. */
const ABOUT_CAPABILITIES: Capabilities = {
  tags: { available: true },
  clean: NO,
  artwork: NO,
  trim: NO,
  replace: NO,
  check: NO,
};

/** The fields an album's id is made of. */
const ALBUM_ID_FIELDS = ['album', 'albumartist'];

/** What a save changes that no job reports, by the kind of its target. */
const SAVE_INVALIDATES: Record<MediaTarget['kind'], readonly ApolloKey[]> = {
  track: ['tracks', 'albums', 'facets', 'audit', 'errors'],
  inbox: ['inbox', 'audit'],
};

/** The media editor's side panel: header and tabs for one target, with previous and next. */
@Component({
  selector: 'app-media-editor-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AlbumForm,
    AnnotationForm,
    Artwork,
    ArtworkPicker,
    CheckBadge,
    MediaReplaceForm,
    MediaTagsForm,
    MediaTrimForm,
    PlayIcon,
    PlaylistForm,
    QualityPipe,
    RnfButton,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
    RnfStateBlock,
    RnfStateHeading,
    RnfStatusBadge,
    RnfTab,
    RnfTabList,
    RnfTabPanel,
    RnfTabs,
    RnfTooltip,
  ],
  template: `
    <rnf-modal
      [class]="
        phone() ? '[--rnf-drawer-width:100vw]' : '[--rnf-drawer-width:640px]'
      "
      [dirty]="dirty()"
      [discard]="discard">
      <div ngProjectAs="[rnfModalTitle]" class="flex items-center gap-2">
        <h2 rnfModalTitle class="min-w-0 flex-1 truncate">
          {{ head()?.title }}
        </h2>
        @if (hasList) {
          <button
            #previousButton
            type="button"
            rnfButton
            size="sm"
            [disabled]="atStart()"
            [rnfTooltip]="previousTooltip"
            (click)="move(-1, $event.currentTarget)">
            Previous
          </button>
          <button
            #nextButton
            type="button"
            rnfButton
            size="sm"
            [disabled]="atEnd()"
            [rnfTooltip]="nextTooltip"
            (click)="move(1, $event.currentTarget)">
            Next
          </button>
        }
      </div>
      @if (head(); as head) {
        <div class="flex items-center gap-4">
          <app-artwork
            class="size-32 flex-none"
            [url]="head.artworkUrl"
            [size]="256" />
          <div class="flex min-w-0 flex-col gap-1">
            <p>{{ head.artist }}</p>
            @if (item(); as item) {
              @let shown = check() ?? item.check;
              @if (item.origin?.source; as source) {
                <p class="wrap-anywhere text-sm">
                  Source:
                  @if (isWeb(source)) {
                    <a
                      target="_blank"
                      rel="noopener noreferrer"
                      [href]="source"
                      >{{ source }}</a
                    >
                  } @else {
                    {{ source }}
                  }
                </p>
              }
              @if (item.origin?.jobId; as jobId) {
                <p class="text-sm">Job: {{ jobId }}</p>
              }
              <div class="flex flex-wrap items-center gap-2">
                <rnf-status-badge
                  tone="neutral"
                  [label]="item.quality | quality" />
                <app-check-badge
                  [status]="shown.status"
                  [state]="shown.state ?? null"
                  [missing]="missing()" />
                @if (item.audioUrl !== null) {
                  @let previewLabel =
                    previewing() ? 'Pause preview' : 'Play preview';
                  <button
                    type="button"
                    class="grid size-8 flex-none cursor-pointer place-items-center rounded-full border border-border-strong bg-surface-2 text-accent hover:border-accent disabled:pointer-events-none disabled:opacity-50 pointer-coarse:size-11"
                    [attr.aria-label]="previewLabel"
                    [rnfTooltip]="previewLabel"
                    (click)="preview(item, item.audioUrl)">
                    <app-play-icon [playing]="previewing()" />
                  </button>
                }
              </div>
            }
          </div>
        </div>
      }
      <rnf-tabs [(selected)]="tab">
        <div rnfTabList ariaLabel="Editor sections">
          @for (t of tabs(); track t.value) {
            <button
              rnfTab
              type="button"
              [value]="t.value"
              [disabled]="tabReason(t) !== null"
              [attr.cdkFocusInitial]="$first ? '' : null"
              [rnfTooltip]="tabReason(t)">
              {{ t.label }}
            </button>
          }
        </div>
        @if (playlist(); as playlist) {
          <div rnfTabPanel value="about">
            <app-playlist-form
              [playlistId]="playlist.id"
              [disabled]="saving()"
              [version]="reload()"
              (changed)="renamed($event)"
              (remove)="removePlaylist(playlist.id)" />
          </div>
        } @else if (artist(); as artist) {
          <div rnfTabPanel value="about">
            <app-annotation-form
              [subject]="artist"
              [disabled]="saving()"
              [version]="reload()"
              (changed)="annotated($event)"
              (remove)="removeAnnotation($event)" />
          </div>
        } @else {
          <div rnfTabPanel value="tags">
            @if (item(); as item) {
              <app-media-tags-form [item]="item" (changes)="edited($event)" />
            }
            @if (album(); as album) {
              @if (aboutDirty()) {
                <p>Save or discard your edits first.</p>
              }
              <app-album-form
                [album]="album"
                [locked]="aboutDirty()"
                [adapter]="albumAdapter().bulk"
                [job]="job()?.id ?? null"
                (operations)="operated($event)"
                (jobEnded)="jobEnded($event)" />
            }
          </div>
          <div rnfTabPanel value="artwork">
            @if (tab() === 'artwork' && head()) {
              <app-artwork-picker
                [url]="pickerUrl()"
                [fromUrl]="artworkAdapter().artworkFromUrl()"
                [removable]="!isAlbum()"
                [disabled]="dirty() || saving()"
                (picked)="setArtwork($event)" />
            }
          </div>
          @if (isAlbum()) {
            <div rnfTabPanel value="about">
              @if (albumSubject(); as subject) {
                <!-- Kept while it holds edits; else loaded when the tab opens. -->
                @if (tab() === 'about' || aboutDirty()) {
                  @if (tagsDirty()) {
                    <p>Save or discard your edits first.</p>
                  }
                  <app-annotation-form
                    [subject]="subject"
                    [disabled]="tagsDirty() || saving() || jobRunning()"
                    [version]="reload()"
                    (changed)="annotated($event)"
                    (remove)="removeAnnotation($event)" />
                }
              }
            </div>
          } @else {
            <div rnfTabPanel value="trim">
              @if (item(); as item) {
                @if (dirty()) {
                  <p>Save or discard your edits first.</p>
                }
                <app-media-trim-form
                  [item]="item"
                  [disabled]="dirty() || saving()"
                  (trimmed)="trim($event)" />
              }
            </div>
            <div rnfTabPanel value="replace">
              @if (item(); as item) {
                @if (dirty()) {
                  <p>Save or discard your edits first.</p>
                }
                <app-media-replace-form
                  [item]="item"
                  [adapter]="adapter()"
                  [disabled]="dirty() || saving()"
                  (replaced)="replace($event)" />
              }
            </div>
            <div rnfTabPanel value="checks">
              @if (checked()?.loading) {
                <p>Checking…</p>
              } @else if (checked()?.failed) {
                <rnf-state-block tone="danger" live="assertive">
                  <h3 rnfStateHeading>Could not check the file</h3>
                </rnf-state-block>
              } @else if (check(); as check) {
                @if (check.issues.length === 0) {
                  <p>No check issues</p>
                } @else {
                  <ul>
                    @for (issue of check.issues; track $index) {
                      <li>{{ issue.message }}</li>
                    }
                  </ul>
                }
                @if (pathMismatch()) {
                  <div class="flex flex-wrap gap-2">
                    <button
                      type="button"
                      rnfButton
                      [disabled]="!caps().tags.available || dirty() || saving()"
                      [disabledReason]="actionReason('tags')"
                      (click)="fromPath()">
                      Update tags from path
                    </button>
                    @if (isTrack()) {
                      <button
                        type="button"
                        rnfButton
                        [disabled]="
                          !caps().tags.available || dirty() || saving()
                        "
                        [disabledReason]="actionReason('tags')"
                        (click)="relocateFile()">
                        Relocate file
                      </button>
                    }
                  </div>
                }
              }
            </div>
          }
        }
      </rnf-tabs>
      @if (loadFailure(); as failure) {
        <rnf-state-block tone="danger" live="assertive">
          <h3 rnfStateHeading>Could not load the album</h3>
          <p>{{ message(failure.error) }}</p>
        </rnf-state-block>
      }
      @if (failure(); as failure) {
        <rnf-state-block tone="danger" live="assertive">
          <h3 rnfStateHeading>Could not save</h3>
          <p data-testid="editor-error">{{ message(failure.error) }}</p>
        </rnf-state-block>
      }
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="close()">Close</button>
        @if (!artist() && !playlist()) {
          <button
            type="button"
            rnfButton
            [disabled]="!caps().clean.available || dirty() || saving()"
            [disabledReason]="actionReason('clean')"
            (click)="clean()">
            Clean tags
          </button>
        }
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="!savable() || !dirty() || saving()"
          [disabledReason]="savable() ? null : caps().tags.reason"
          (click)="save()">
          Save
        </button>
        @if (hasList) {
          <button
            type="button"
            rnfButton
            [disabled]="!savable() || !dirty() || saving() || atEnd()"
            [disabledReason]="saveAndNextReason()"
            (click)="saveAndNext()">
            Save and next
          </button>
        }
      </div>
    </rnf-modal>
  `,
})
export class MediaEditorPanel {
  private readonly data = inject<MediaEditorData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly confirm = inject(RnfConfirm);
  private readonly flow = inject(DryRunFlow);
  private readonly relocate = inject(Relocate);
  private readonly annotations = inject(AnnotationsApi);
  private readonly playlists = inject(PlaylistsApi);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly player = inject(Player);
  private readonly viewport = inject(Viewport);
  protected readonly phone = computed(() => this.viewport.layout() === 'tabs');
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly previousButton = viewChild<
    string,
    ElementRef<HTMLButtonElement>
  >('previousButton', { read: ElementRef });
  private readonly nextButton = viewChild<
    string,
    ElementRef<HTMLButtonElement>
  >('nextButton', { read: ElementRef });

  protected readonly hasList = this.data.list.length > 1;
  protected readonly previousTooltip = `Previous item (${formatShortcut(PREVIOUS_SHORTCUT)})`;
  protected readonly nextTooltip = `Next item (${formatShortcut(NEXT_SHORTCUT)})`;
  protected readonly discard = DISCARD_CHANGES;
  protected readonly tab = signal<string>('tags');
  private readonly index = signal(this.data.index);
  private readonly target = computed(() => this.data.list[this.index()]);
  protected readonly isAlbum = computed(() => this.target().kind === 'album');
  protected readonly isTrack = computed(() => this.target().kind === 'track');
  /** The open artist; null for anything else. */
  protected readonly artist = computed(() => {
    const t = this.target();
    return t.kind === 'artist' ? t : null;
  });
  /** The open playlist; null for anything else. */
  protected readonly playlist = computed(() => {
    const t = this.target();
    return t.kind === 'playlist' ? t : null;
  });
  protected readonly tabs = computed(() => {
    if (this.artist() || this.playlist()) return ABOUT_TABS;
    if (!this.isAlbum()) return TABS;
    const keyless = this.album()?.annotationKey === null;
    return [
      ...ALBUM_TABS,
      keyless ? { ...ABOUT_TAB, reason: NO_FOLDER } : ABOUT_TAB,
    ];
  });
  protected readonly atStart = computed(() => this.index() === 0);
  protected readonly atEnd = computed(
    () => this.index() === this.data.list.length - 1,
  );
  protected readonly caps = computed<Capabilities>(() => {
    const t = this.target();
    if (t.kind === 'artist' || t.kind === 'playlist') return ABOUT_CAPABILITIES;
    return t.kind === 'album'
      ? this.albumAdapter().capabilities()
      : this.data.adapters[t.kind].capabilities(t)();
  });
  /** The open item's adapter; only for a track or inbox file. */
  protected readonly adapter = computed(
    () => this.data.adapters[this.single().kind],
  );
  private confirming = false;
  /** The item whose first field takes the focus once it has rendered. */
  private readonly focusing = signal<EditorTarget | null>(null);

  /** Whether the panel holds edits that a move or close would lose; the tags form sets it. */
  readonly dirty = signal(false);
  private readonly changes = signal<TagValues>({});
  /** The edited annotation; null when unchanged. */
  private readonly annotation = signal<
    AnnotationValues | AlbumAnnotationValues | null
  >(null);
  protected readonly aboutDirty = computed(() => this.annotation() !== null);
  protected readonly tagsDirty = computed(
    () => this.dirty() && !this.aboutDirty(),
  );
  /** The edited playlist name and query; null when unchanged. */
  private readonly rename = signal<PlaylistChanges | null>(null);
  /** Whether the edits can be saved; an annotation needs no capability. */
  protected readonly savable = computed(
    () => this.aboutDirty() || this.caps().tags.available,
  );
  protected readonly reload = signal(0);
  /** The target of the last job started here, encoded; it reloads as jobs end. */
  private readonly jobTarget = signal<string | null>(null);
  /** The album form's last operations. */
  private readonly operations = signal<BulkOperation[]>([]);
  /** The album save's job, with the operations it was given. */
  protected readonly job = signal<{
    id: string;
    operations: BulkOperation[];
    failed?: boolean;
  } | null>(null);
  /** A save that succeeds drops all edits, so none are taken while it runs. */
  protected readonly jobRunning = computed(() => this.job()?.failed === false);
  /** The last album load error, until the next load. */
  protected readonly loadFailure = signal<{ error: unknown } | null>(null);
  protected readonly saving = signal(false);
  /** The last preview or apply error, until the next attempt or item. */
  protected readonly failure = signal<{ error: unknown } | null>(null);
  protected readonly message = problemMessage;

  private readonly wanted = toObservable(
    computed(() => ({ target: this.target(), n: this.reload() })),
  );

  /** The open track or inbox file; null for anything else. */
  protected readonly item = toSignal(
    this.wanted.pipe(
      switchMap(({ target: t }) =>
        t.kind === 'album' || t.kind === 'artist' || t.kind === 'playlist'
          ? of(null)
          : concat(of(null), this.load(t)),
      ),
    ),
    { initialValue: null },
  );

  /**
   * A staged file that a job replaced has another path, as its extension
   * follows the new file, so its drawer closes.
   */
  private load(target: MediaTarget): Observable<MediaItem | null> {
    const loaded = this.data.adapters[target.kind].load(target);
    if (this.jobTarget() !== encodeTarget(target)) return loaded;
    return loaded.pipe(
      catchError((error: unknown) => {
        if (target.kind !== 'inbox') throw error;
        this.ref.close();
        return of(null);
      }),
    );
  }

  /** The open album; null for anything else. */
  protected readonly album = toSignal(
    this.wanted.pipe(
      switchMap(({ target: t }) =>
        defer(() => {
          this.loadFailure.set(null);
          if (t.kind !== 'album') return of(null);
          return concat(
            of(null),
            this.albumAdapter()
              .load(t.id)
              .pipe(
                catchError((error: unknown) => {
                  this.loadFailure.set({ error });
                  return of(null);
                }),
              ),
          );
        }),
      ),
    ),
    { initialValue: null },
  );

  /** The open playlist's name, for the header; the form shows a failed load. */
  private readonly playlistName = toSignal(
    this.wanted.pipe(
      switchMap(({ target: t }) =>
        t.kind === 'playlist'
          ? from(this.playlists.get(t.id)).pipe(
              map(({ name }) => name),
              catchError(() => of('')),
              startWith(''),
            )
          : of(''),
      ),
    ),
    { initialValue: '' },
  );

  private readonly checking = computed(() => this.tab() === 'checks');

  /** The check loaded for the Checks tab; null where the item's own stands. */
  protected readonly checked = toSignal(
    toObservable(
      computed(() => ({
        target: this.target(),
        n: this.reload(),
        on: this.checking(),
      })),
    ).pipe(
      switchMap(({ target: t, on }) => {
        if (
          !on ||
          t.kind === 'album' ||
          t.kind === 'artist' ||
          t.kind === 'playlist'
        ) {
          return of(null);
        }
        const adapter = this.data.adapters[t.kind];
        if (!adapter.check) return of(null);
        return adapter.check(t).pipe(
          map((check): CheckLoad => ({ check })),
          catchError(() => of<CheckLoad>({ failed: true })),
          startWith<CheckLoad>({ loading: true }),
        );
      }),
    ),
    { initialValue: null },
  );

  protected readonly check = computed(
    () => this.checked()?.check ?? this.item()?.check,
  );
  /** The open album's annotation; null without a folder in the library. */
  protected readonly albumSubject = computed((): AnnotationSubject | null => {
    const album = this.album();
    if (!album?.annotationKey) return null;
    const { annotationKey: key, albumartist } = album;
    return { kind: 'album', key, albumartist, album: album.album };
  });

  /** What the header shows. */
  protected readonly head = computed(() => {
    const artist = this.artist();
    if (artist) return { title: artist.name, artist: '', artworkUrl: null };
    if (this.playlist()) {
      return { title: this.playlistName(), artist: '', artworkUrl: null };
    }
    return this.item() ?? this.album();
  });

  /**
   * The open target's picture; its endpoint even where it has none, so that an
   * Undo asks again. Null for an album with no tracks.
   */
  protected readonly pickerUrl = computed(() => {
    const head = this.item() ?? this.album();
    if (head === null) return null;
    if (head.artworkUrl !== null) return head.artworkUrl;
    const target =
      'tracks' in head ? (head.tracks[0] ?? null) : (head.target ?? null);
    if (target === null) return null;
    return target.kind === 'inbox'
      ? inboxArtworkUrl(target.path, undefined)
      : trackArtworkUrl(target.id, undefined);
  });

  /** Whether the player is playing the open item. */
  protected readonly previewing = computed(
    () =>
      this.player.playing() &&
      this.player.current()?.key === encodeTarget(this.target()),
  );

  constructor() {
    const registry = inject(CommandRegistry);
    const destroyRef = inject(DestroyRef);
    const opts = { allowInEditable: true };
    registry.registerShortcut(
      NEXT_SHORTCUT,
      () => void this.move(1, this.focusedNavButton()),
      opts,
      destroyRef,
    );
    registry.registerShortcut(
      PREVIOUS_SHORTCUT,
      () => void this.move(-1, this.focusedNavButton()),
      opts,
      destroyRef,
    );
    effect(() => {
      const tabs = this.tabs();
      const open = tabs.find((t) => t.value === this.tab());
      if (
        open === undefined ||
        open.reason !== undefined ||
        (open.op !== null &&
          open.op !== 'tags' &&
          !this.caps()[open.op].available)
      ) {
        this.tab.set(tabs[0].value);
      }
    });
    effect(() => {
      const wanted = this.focusing();
      const item = this.item();
      if (!wanted || !item) return;
      if (encodeTarget(item.target) !== encodeTarget(wanted)) return;
      this.focusing.set(null);
      this.focusFirstField();
    });
    effect(() => {
      this.invalidation.version('tracks');
      this.invalidation.version('inbox');
      untracked(() => {
        if (this.jobTarget() !== encodeTarget(this.target())) return;
        if (this.dirty() || this.saving()) return;
        this.reload.update((n) => n + 1);
      });
    });
  }

  protected readonly missing = computed(() => {
    const check = this.check();
    return check ? missingTags(check) : [];
  });

  protected readonly pathMismatch = computed(
    () => this.check()?.issues.some((i) => i.code === PATH_MISMATCH) ?? false,
  );

  /** The reason a tab is disabled, or null. */
  protected tabReason(t: Tab): string | null {
    if (t.reason !== undefined) return t.reason;
    if (t.op === null || this.caps()[t.op].available) return null;
    return this.caps()[t.op].reason ?? '';
  }

  /** The reason a clean or tags-from-path action is disabled, or null. */
  protected actionReason(op: 'clean' | 'tags'): string | null {
    const cap = this.caps()[op];
    if (!cap.available) return cap.reason ?? null;
    return this.dirty() ? 'Save or discard your edits first.' : null;
  }

  /** The reason Save and next is disabled, or null. */
  protected saveAndNextReason(): string | null {
    if (this.atEnd()) return 'This is the last item';
    return this.savable() ? null : (this.caps().tags.reason ?? null);
  }

  protected isWeb(source: string): boolean {
    return /^https?:\/\//.test(source);
  }

  /** Plays the item, or toggles it when the player already holds it. */
  protected preview(item: MediaItem, src: string): void {
    const key = encodeTarget(item.target);
    if (this.player.current()?.key === key) {
      this.player.toggle();
      return;
    }
    const { title, artist, artworkUrl } = item;
    this.player.play([{ key, title, artist, src, artworkSrc: artworkUrl }]);
  }

  protected edited(changes: TagValues): void {
    this.changes.set(changes);
    this.dirty.set(Object.keys(changes).length > 0);
  }

  protected annotated(
    values: AnnotationValues | AlbumAnnotationValues | null,
  ): void {
    this.annotation.set(values);
    this.dirty.set(values !== null);
  }

  protected removeAnnotation(key: string): Promise<void> {
    const kind = this.isAlbum() ? 'album' : 'artist';
    return this.writeAnnotation({
      title: 'Delete annotation',
      preview: () => this.annotations.remove(kind, key),
      apply: (token) => this.annotations.remove(kind, key, token),
    });
  }

  private saveAnnotation(
    subject: AnnotationSubject,
    after?: () => void,
  ): Promise<void> {
    const values = this.annotation();
    if (values === null) return Promise.resolve();
    const write = (token?: string) => {
      if (subject.kind === 'artist') {
        const artist = values as AnnotationValues;
        return token === undefined
          ? this.annotations.saveArtist(subject.name, artist)
          : this.annotations.saveArtist(subject.name, artist, token);
      }
      const album = values as AlbumAnnotationValues;
      return token === undefined
        ? this.annotations.saveAlbum(subject.key, album)
        : this.annotations.saveAlbum(subject.key, album, token);
    };
    return this.writeAnnotation(
      {
        title: 'Save annotation',
        preview: () => write() as Promise<Plan>,
        apply: (token) => write(token) as Promise<ApplyResult>,
      },
      after,
    );
  }

  private writeAnnotation(
    request: DryRunRequest,
    after?: () => void,
  ): Promise<void> {
    return this.run(request, (result) => {
      if ('jobId' in result) return;
      this.invalidation.invalidate('facets', 'albums', 'audit');
      this.clear();
      this.reload.update((n) => n + 1);
      after?.();
    });
  }

  protected renamed(rename: PlaylistChanges | null): void {
    this.rename.set(rename);
    this.dirty.set(rename !== null);
  }

  protected removePlaylist(id: string): Promise<void> {
    return this.writePlaylist(
      {
        title: 'Delete playlist',
        preview: () => this.playlists.remove(id),
        apply: (token) => this.playlists.remove(id, token),
      },
      () => this.ref.close(),
    );
  }

  private savePlaylist(id: string, after?: () => void): Promise<void> {
    const rename = this.rename();
    if (rename === null) return Promise.resolve();
    return this.writePlaylist(
      {
        title: 'Save playlist',
        preview: () => this.playlists.patch(id, rename),
        apply: (token) => this.playlists.patch(id, rename, token),
      },
      () => {
        this.reload.update((n) => n + 1);
        after?.();
      },
    );
  }

  private writePlaylist(
    request: DryRunRequest,
    after: () => void,
  ): Promise<void> {
    return this.run(request, (result) => {
      if ('jobId' in result) return;
      this.invalidation.invalidate('playlists', 'audit');
      this.clear();
      after();
    });
  }

  protected operated(operations: BulkOperation[]): void {
    this.operations.set(operations);
    this.dirty.set(operations.length > 0 || this.aboutDirty());
  }

  protected jobEnded(state: JobState): void {
    const job = this.job();
    if (job === null) return;
    if (state === 'succeeded') this.succeeded(job.operations);
    else {
      this.job.set({ ...job, failed: true });
      this.dirty.set(this.operations().length > 0);
    }
  }

  /**
   * A rename gives the album another id, so the drawer closes; else the album
   * loads again. Returns whether the drawer stays open.
   */
  private succeeded(operations: BulkOperation[]): boolean {
    this.job.set(null);
    this.clear();
    if (
      operations.some((operation) => ALBUM_ID_FIELDS.includes(operation.field))
    ) {
      this.ref.close();
      return false;
    }
    this.reload.update((n) => n + 1);
    return true;
  }

  private saveAlbum(after?: () => void): Promise<void> {
    const album = this.album();
    if (album === null) return Promise.resolve();
    const { bulk } = this.albumAdapter();
    const index = this.index();
    const operations = this.operations();
    const { tracks } = album;
    const [first] = tracks as Extract<MediaTarget, { kind: 'track' }>[];
    this.job.set(null);
    return this.run(
      {
        title: 'Edit album',
        showJob: false,
        preview: () => bulk.apply(tracks, operations, true),
        apply: (token) => bulk.apply(tracks, operations, false, token),
      },
      (result) => {
        const stayed = this.index() === index;
        if ('jobId' in result) {
          this.data.albumSaved.next({
            albumId: album.target.id,
            jobId: result.jobId,
            trackId: first.id,
          });
          if (!stayed) return;
          this.job.set({ id: result.jobId, operations, failed: false });
          this.dirty.set(false);
        } else {
          this.invalidation.invalidate(...SAVE_INVALIDATES.track);
          // A closed drawer has nowhere to move.
          if (!stayed || !this.succeeded(operations)) return;
        }
        after?.();
      },
    );
  }

  protected save(after?: () => void): Promise<void> {
    const playlist = this.playlist();
    if (playlist) return this.savePlaylist(playlist.id, after);
    const artist = this.artist();
    if (artist) return this.saveAnnotation(artist, after);
    const subject = this.albumSubject();
    if (subject && this.aboutDirty()) {
      return this.saveAnnotation(subject, after);
    }
    if (this.isAlbum()) return this.saveAlbum(after);
    const target = this.single();
    const adapter = this.data.adapters[target.kind];
    const changes = this.changes();
    return this.apply(
      'Save tags',
      () => firstValueFrom(adapter.saveTags(target, changes, true)),
      (token) =>
        firstValueFrom(adapter.saveTags(target, changes, false, token)),
      after,
    );
  }

  protected saveAndNext(): Promise<void> {
    const from = this.index();
    return this.save(() => {
      // A move made while the save ran decides.
      if (this.index() === from) void this.moveToFirstField();
    });
  }

  private async moveToFirstField(): Promise<void> {
    this.tab.set('tags');
    const fromAlbum = this.isAlbum();
    await this.move(1);
    // An album's fields load on their own, so its tab takes the focus.
    if (fromAlbum) this.focusSelectedTab();
    else this.focusing.set(this.target());
  }

  protected clean(): Promise<void> {
    const target = this.single();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Clean tags',
      () => firstValueFrom(adapter.cleanTags(target, true)),
      (token) => firstValueFrom(adapter.cleanTags(target, false, token)),
    );
  }

  protected fromPath(): Promise<void> {
    const target = this.single();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Update tags from path',
      () => firstValueFrom(adapter.tagsFromPath(target, true)),
      (token) => firstValueFrom(adapter.tagsFromPath(target, false, token)),
    );
  }

  protected async relocateFile(): Promise<void> {
    const target = this.single() as Extract<MediaTarget, { kind: 'track' }>;
    this.saving.set(true);
    this.failure.set(null);
    try {
      const result = await this.relocate.run([target.id]);
      if (result === null) return;
      // The job's end invalidates the tracks, which loads the item again.
      this.jobTarget.set(encodeTarget(target));
      this.reload.update((n) => n + 1);
    } catch (error) {
      this.failure.set({ error });
    } finally {
      this.saving.set(false);
    }
  }

  protected trim(range: TrimRange): Promise<void> {
    const target = this.single();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Trim',
      () => firstValueFrom(adapter.trim(target, range, true)),
      (token) => firstValueFrom(adapter.trim(target, range, false, token)),
    );
  }

  protected replace(source: ReplaceSource): Promise<void> {
    const target = this.single();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Replace',
      () => firstValueFrom(adapter.replace(target, source, true)),
      (token) => firstValueFrom(adapter.replace(target, source, false, token)),
    );
  }

  protected setArtwork(source: ArtworkSource): Promise<void> {
    const title = source === null ? 'Remove artwork' : 'Replace artwork';
    if (this.isAlbum()) return this.setAlbumArtwork(title, source);
    const target = this.single();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      title,
      () => firstValueFrom(adapter.setArtwork(target, source, true)),
      (token) =>
        firstValueFrom(adapter.setArtwork(target, source, false, token)),
    );
  }

  private setAlbumArtwork(title: string, source: ArtworkSource): Promise<void> {
    const album = this.album();
    if (album === null) return Promise.resolve();
    const adapter = this.albumAdapter();
    const [first] = album.tracks as Extract<MediaTarget, { kind: 'track' }>[];
    return this.run(
      {
        title,
        preview: () =>
          firstValueFrom(adapter.setArtwork(album.target, source, true)),
        apply: (token) =>
          firstValueFrom(
            adapter.setArtwork(album.target, source, false, token),
          ),
      },
      (result) => {
        if ('jobId' in result) {
          this.data.albumSaved.next({
            albumId: album.target.id,
            jobId: result.jobId,
            trackId: first.id,
          });
        }
      },
    );
  }

  private apply(
    title: string,
    preview: () => Promise<Plan>,
    apply: (token: string) => Promise<ApplyResult>,
    after?: () => void,
  ): Promise<void> {
    const target = this.single();
    return this.run({ title, preview, apply }, (result) => {
      // A job invalidates when it ends; a batch has no job.
      const job = 'jobId' in result;
      if (job) this.jobTarget.set(encodeTarget(target));
      else this.invalidation.invalidate(...SAVE_INVALIDATES[target.kind]);
      this.clear();
      if (after) after();
      else if (!job) this.reload.update((n) => n + 1);
    });
  }

  private async run(
    request: DryRunRequest,
    done: (result: ApplyResult) => void,
  ): Promise<void> {
    this.saving.set(true);
    this.failure.set(null);
    try {
      const result = await this.flow.run(request);
      if (result !== null) done(result);
    } catch (error) {
      this.failure.set({ error });
    } finally {
      this.saving.set(false);
    }
  }

  private clear(): void {
    this.changes.set({});
    this.operations.set([]);
    this.annotation.set(null);
    this.rename.set(null);
    this.dirty.set(false);
  }

  /** Present whenever an album is open: the editor refuses one without it. */
  protected albumAdapter(): AlbumAdapter {
    if (this.data.albums === null) throw new Error('No album adapter');
    return this.data.albums;
  }

  protected artworkAdapter(): AlbumAdapter | MediaAdapter {
    return this.isAlbum() ? this.albumAdapter() : this.adapter();
  }

  /** The target of everything only a track or inbox file has. */
  private single(): MediaTarget {
    const target = this.target();
    if (
      target.kind === 'album' ||
      target.kind === 'artist' ||
      target.kind === 'playlist'
    ) {
      throw new Error(`No such action on target kind ${target.kind}`);
    }
    return target;
  }

  private async guard(): Promise<boolean> {
    if (!this.dirty()) return true;
    if (this.confirming) return false;
    this.confirming = true;
    try {
      return await this.confirm.ask(DISCARD_CHANGES);
    } finally {
      this.confirming = false;
    }
  }

  private navButtons(): HTMLButtonElement[] {
    return [this.previousButton(), this.nextButton()].flatMap((ref) =>
      ref ? [ref.nativeElement] : [],
    );
  }

  private focusedNavButton(): HTMLButtonElement | undefined {
    return this.navButtons().find((b) => b === document.activeElement);
  }

  /** Focuses the button used for a move, or the other one once that is disabled. */
  private keepFocus(pressed: EventTarget): void {
    afterNextRender(
      () => {
        const buttons = this.navButtons();
        const used = buttons.find((b) => b === pressed);
        const next = used?.disabled ? buttons.find((b) => b !== used) : used;
        next?.focus();
      },
      { injector: this.injector },
    );
  }

  private focusSelectedTab(): void {
    afterNextRender(
      () => {
        this.host.nativeElement
          .querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          ?.focus();
      },
      { injector: this.injector },
    );
  }

  private focusFirstField(): void {
    afterNextRender(
      () => {
        this.host.nativeElement
          .querySelector<HTMLElement>(
            'app-media-tags-form :is(input, select, textarea):not([readonly], :disabled)',
          )
          ?.focus();
      },
      { injector: this.injector },
    );
  }

  /** Moves by one item; `pressed` is the previous or next button to keep focus on. */
  protected async move(
    step: 1 | -1,
    pressed?: EventTarget | null,
  ): Promise<void> {
    if (this.confirming) return;
    const next = this.index() + step;
    if (next < 0 || next >= this.data.list.length) return;
    if (!(await this.guard())) return;
    this.focusing.set(null);
    this.job.set(null);
    this.jobTarget.set(null);
    this.index.set(next);
    this.data.current.set(this.data.list[next]);
    this.clear();
    this.failure.set(null);
    if (pressed) this.keepFocus(pressed);
  }

  protected async close(): Promise<void> {
    if (this.confirming) return;
    if (await this.guard()) this.ref.close();
  }
}
