import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { provideApiClient } from '../../core/api-client';
import { albumSource } from './album-details';

const album = {
  id: 'a1',
  album: 'Kind of Blue',
  albumartist: 'Miles Davis',
  genre: 'Jazz',
  year: 1959,
  trackCount: 5,
  discCount: 1,
  totalLength: 2744,
  formats: ['FLAC', 'MP3'],
  comp: false,
  needsReviewCount: 0,
  missingCount: 0,
};

const isAlbum = (r: { url: string }) => /\/v1\/albums\/a1(\?|$)/.test(r.url);
const isTracks = (r: { url: string }) => r.url.includes('/v1/albums/a1/tracks');

describe('album details', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const tick = () => new Promise((r) => setTimeout(r));
  const load = async () => {
    const details = firstValueFrom(
      albumSource.load({ kind: 'album', id: 'a1' }),
    );
    await tick();
    http.expectOne(isAlbum).flush(album);
    const tracks = http.expectOne(isTracks);
    return { details, tracks };
  };

  it('S5.3.5: facts', async () => {
    const first = await load();
    const url = new URL(first.tracks.request.urlWithParams, 'http://a.local');
    expect(url.searchParams.get('pageSize')).toBe('1');
    expect(url.searchParams.get('sort')).toBe('disc+ track+');
    first.tracks.flush({
      items: [{ id: 7, path: '/m/7.flac' }],
      nextPageToken: 't2',
      totalSize: 5,
    });
    const shown = await first.details;
    expect(shown.title).toBe('Kind of Blue');
    expect(shown.subtitle).toBeUndefined();
    expect(shown.check).toBeUndefined();
    expect(shown.facts).toEqual([
      { key: 'albumartist', label: 'Album artist', value: 'Miles Davis' },
      { key: 'year', label: 'Year', value: '1959' },
      { key: 'genre', label: 'Genre', value: 'Jazz' },
      { key: 'tracks', label: 'Tracks', value: '5' },
      { key: 'discs', label: 'Discs', value: '1' },
      { key: 'length', label: 'Length', value: '45:44' },
      { key: 'formats', label: 'Formats', value: 'FLAC, MP3' },
    ]);
    expect(shown.artworkUrl).toBe('/v1/tracks/7/artwork');
    expect(shown.actions).toEqual(['play', 'open', 'edit']);

    const second = await load();
    second.tracks.flush(null, { status: 500, statusText: 'Error' });
    const bare = await second.details;
    expect(bare.title).toBe('Kind of Blue');
    expect(bare.artworkUrl).toBeNull();
  });

  it('S2.9.2: thousands (album)', async () => {
    const details = firstValueFrom(
      albumSource.load({ kind: 'album', id: 'a1' }),
    );
    await tick();
    http
      .expectOne(isAlbum)
      .flush({ ...album, trackCount: 12338, discCount: 12338 });
    http.expectOne(isTracks).flush({ items: [] });
    const facts = (await details).facts;
    for (const key of ['tracks', 'discs']) {
      expect(facts.find((f) => f.key === key)?.value).toBe('12,338');
    }
    expect(facts.find((f) => f.key === 'year')?.value).toBe('1959');
  });
});
