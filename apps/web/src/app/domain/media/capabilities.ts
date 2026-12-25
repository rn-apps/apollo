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

/** The media operations the server's status allows, each with why not. */
export function mediaCapabilities(status: StatusFrame | null): Capabilities {
  const capability = (needs: readonly string[]): Capability => {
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
  };

  return Object.fromEntries(
    Object.entries(NEEDS).map(([op, needs]) => [op, capability(needs)]),
  ) as Capabilities;
}
