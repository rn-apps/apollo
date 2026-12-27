import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { FieldDescriptor as ApiFieldDescriptor } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { MediaTagsForm } from '../media-editor/tags-form';
import { toFieldDescriptor, TrackFields } from './fields';
import { MediaItem, TagValues } from './media';

const api = (
  name: string,
  kind: ApiFieldDescriptor['kind'],
  extra: Partial<ApiFieldDescriptor> = {},
): ApiFieldDescriptor => ({
  name,
  label: name.toUpperCase(),
  kind,
  group: 'identity',
  order: 1,
  ...extra,
});

@Component({
  imports: [MediaTagsForm],
  template: `<app-media-tags-form
    [item]="item()"
    (changes)="seen.push($event)" />`,
})
class Host {
  readonly seen: TagValues[] = [];
  readonly item = signal<MediaItem>({
    target: { kind: 'track', id: 1 },
    path: '/m/1.mp3',
    title: 't',
    artist: 'a',
    tags: { comp: true },
    fields: [{ key: 'comp', label: 'Compilation', kind: 'boolean' }],
    check: { status: 'unchecked', issues: [] },
    artworkUrl: null,
    audioUrl: '/a',
    duration: null,
    quality: { format: '', bitrateKbps: null, sampleRateHz: null },
  });
}

describe('field descriptors', () => {
  it('S5.1.3: field kinds', async () => {
    const mapped = [
      toFieldDescriptor(api('a', 'text')),
      toFieldDescriptor(api('b', 'integer')),
      toFieldDescriptor(api('c', 'list')),
      toFieldDescriptor(api('d', 'boolean')),
    ];
    expect(mapped.map((m) => m.kind)).toEqual([
      'text',
      'number',
      'list',
      'boolean',
    ]);
    expect(mapped[0].label).toBe('A');
    const full = toFieldDescriptor(
      api('genres', 'list', {
        readOnly: true,
        facet: 'genres',
        affectsPath: true,
      }),
    );
    expect(full).toMatchObject({
      key: 'genres',
      readOnly: true,
      group: 'identity',
      facet: 'genres',
      affectsPath: true,
    });

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    const http = TestBed.inject(HttpTestingController);
    const fields = TestBed.inject(TrackFields);
    const first = vi.fn();
    fields.descriptors().subscribe(first);
    await new Promise((r) => setTimeout(r));
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({ items: [api('a', 'text')] });
    await new Promise((r) => setTimeout(r));
    expect(first).toHaveBeenCalledTimes(1);
    const second = vi.fn();
    fields.descriptors().subscribe(second);
    await new Promise((r) => setTimeout(r));
    expect(second).toHaveBeenCalledTimes(1);
    expect(second.mock.calls[0][0][0].key).toBe('a');
    http.verify();
  });

  it('S5.1.3: boolean checkbox', async () => {
    TestBed.configureTestingModule({});
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const boxes = el.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect(boxes).toHaveLength(1);
    expect(boxes[0].checked).toBe(true);
    boxes[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.seen).toEqual([{ comp: false }]);
  });
});
