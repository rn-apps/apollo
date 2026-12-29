import { EditorTarget, MediaTarget } from './media';

export function encodeTarget(t: EditorTarget): string {
  if (t.kind === 'album') return `album:${t.id}`;
  if (t.kind === 'artist') return `artist:${t.name}`;
  if (t.kind === 'playlist') return `playlist:${t.id}`;
  return t.kind === 'track' ? `track:${t.id}` : `inbox:${t.path}`;
}

export function decodeTarget(s: string): MediaTarget | null {
  const i = s.indexOf(':');
  if (i < 0) return null;
  const kind = s.slice(0, i);
  const rest = s.slice(i + 1);
  if (kind === 'track' && /^[1-9]\d*$/.test(rest)) {
    return { kind: 'track', id: Number(rest) };
  }
  if (kind === 'inbox' && rest.length > 0) {
    return { kind: 'inbox', path: rest };
  }
  return null;
}

/** As `decodeTarget`, and `album:<id>`, `artist:<name>` and `playlist:<id>` too. */
export function decodeEditorTarget(s: string): EditorTarget | null {
  if (s.startsWith('album:')) {
    const id = s.slice('album:'.length);
    return id.length > 0 ? { kind: 'album', id } : null;
  }
  if (s.startsWith('artist:')) {
    const name = s.slice('artist:'.length);
    return name.length > 0 ? { kind: 'artist', name } : null;
  }
  if (s.startsWith('playlist:')) {
    const id = s.slice('playlist:'.length);
    return id.length > 0 ? { kind: 'playlist', id } : null;
  }
  return decodeTarget(s);
}
