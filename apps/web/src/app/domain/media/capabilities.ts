import type { StatusFrame } from '../../core/live/frames';
import { Capabilities, Capability, MediaOp } from './media';

export const WAITING_FOR_API = 'Waiting for the API';

/** What each operation needs from the server, in the order its reason is taken. */
const NEEDS: Record<MediaOp, readonly string[]> = {
  tags: ['library_mutation'],
  clean: ['library_mutation'],
  artwork: ['library_mutation'],
  trim: ['trim', 'library_mutation'],
  replace: ['replace', 'library_mutation'],
  check: [],
};

/** Whether the server has every one of `needs`, and why not. */
export function serverCapability(
  status: StatusFrame | null,
  needs: readonly string[],
): Capability {
  for (const name of needs) {
    const server = status?.capabilities?.[name];
    if (!server) {
      return { available: false, reason: WAITING_FOR_API };
    }
    if (!server.available) {
      return { available: false, reason: server.reason ?? undefined };
    }
  }
  return { available: true };
}

/** The media operations the server's status allows, each with why not. */
export function mediaCapabilities(status: StatusFrame | null): Capabilities {
  return Object.fromEntries(
    Object.entries(NEEDS).map(([op, needs]) => [
      op,
      serverCapability(status, needs),
    ]),
  ) as Capabilities;
}

/** Whether the server can fetch artwork from a URL, and why not. */
export function artworkUrlCapability(status: StatusFrame | null): Capability {
  return serverCapability(status, ['artwork_url']);
}
