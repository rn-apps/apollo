import { MediaTarget } from './media';

export function encodeTarget(t: MediaTarget): string {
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
