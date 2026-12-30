import { decodeEditorTarget, decodeTarget, encodeTarget } from './target-codec';
import { EditorTarget, MediaTarget } from './media';

describe('S4.1.1: target codec', () => {
  const targets: MediaTarget[] = [
    { kind: 'track', id: 42 },
    { kind: 'inbox', path: 'Artist/Album/01 x.flac' },
    { kind: 'inbox', path: 'a:b/c d:e.mp3' },
    { kind: 'inbox', path: '/abs/path.flac' },
  ];

  it.each(targets)('round-trips %j', (target) => {
    expect(decodeTarget(encodeTarget(target))).toEqual(target);
  });

  it('encodes to kind:value', () => {
    expect(encodeTarget({ kind: 'track', id: 42 })).toBe('track:42');
    expect(encodeTarget({ kind: 'inbox', path: 'a:b' })).toBe('inbox:a:b');
  });

  it.each(['track:abc', 'track:0', 'track:', 'inbox:', 'foo:1', 'track'])(
    'rejects %s',
    (s) => {
      expect(decodeTarget(s)).toBeNull();
    },
  );
});

it('S4.1.9: album codec', () => {
  const targets: EditorTarget[] = [
    { kind: 'album', id: 'abc' },
    { kind: 'track', id: 42 },
    { kind: 'inbox', path: 'a:b' },
  ];
  expect(encodeTarget(targets[0])).toBe('album:abc');
  for (const target of targets) {
    expect(decodeEditorTarget(encodeTarget(target))).toEqual(target);
  }
  expect(decodeEditorTarget('album:')).toBeNull();
  expect(decodeTarget('album:abc')).toBeNull();
});

it('S7.4.2: codec', () => {
  const target: EditorTarget = { kind: 'artist', name: 'AC/DC: Live' };
  expect(encodeTarget(target)).toBe('artist:AC/DC: Live');
  expect(decodeEditorTarget('artist:AC/DC: Live')).toEqual(target);
  expect(decodeEditorTarget('artist:')).toBeNull();
  expect(decodeTarget('artist:x')).toBeNull();
});
