import { effect, Injectable, signal, type Signal } from '@angular/core';
import { createEventStream, injectInvalidation } from '@rn-forge/ng/core';
import { TERMINAL_STATES, type JobFrame, type StatusFrame } from './frames';
import { JOB_INVALIDATES, type ApolloKey } from './invalidation-keys';

/**
 * Apollo's single connection to `/v1/events`, exposed as signals. A terminal
 * `job` frame drops the job and invalidates the resources its type touches.
 */
@Injectable({ providedIn: 'root' })
export class LiveState {
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly statusState = signal<StatusFrame | null>(null);
  private readonly jobsState = signal<ReadonlyMap<string, JobFrame>>(new Map());
  private readonly lastFramesState = signal<ReadonlyMap<string, JobFrame>>(
    new Map(),
  );
  private readonly connectionState = signal<'open' | 'reconnecting' | 'closed'>(
    'closed',
  );

  /** The last `status` frame, `null` before the first. */
  readonly status: Signal<StatusFrame | null> = this.statusState.asReadonly();

  /** Non-terminal jobs by id. */
  readonly jobs: Signal<ReadonlyMap<string, JobFrame>> =
    this.jobsState.asReadonly();

  /** The last frame of every job seen since the app started, terminal ones included. */
  readonly lastFrames: Signal<ReadonlyMap<string, JobFrame>> =
    this.lastFramesState.asReadonly();

  /** `closed` before the first open, then `open` or `reconnecting`. */
  readonly connection: Signal<'open' | 'reconnecting' | 'closed'> =
    this.connectionState.asReadonly();

  constructor() {
    const stream = createEventStream({
      url: '/v1/events',
      events: {
        job: (event) =>
          this.onJob(
            JSON.parse((event as MessageEvent<string>).data) as JobFrame,
          ),
        status: (event) =>
          this.statusState.set(
            JSON.parse((event as MessageEvent<string>).data) as StatusFrame,
          ),
      },
    });
    let wasOpen = false;
    effect(() => {
      if (stream.connected()) {
        wasOpen = true;
        this.connectionState.set('open');
      } else {
        this.connectionState.set(wasOpen ? 'reconnecting' : 'closed');
      }
    });
  }

  private onJob(frame: JobFrame): void {
    this.lastFramesState.update((m) => new Map(m).set(frame.id, frame));
    const next = new Map(this.jobsState());
    if (TERMINAL_STATES.has(frame.state)) {
      next.delete(frame.id);
      this.invalidation.invalidate(...JOB_INVALIDATES[frame.type]);
    } else {
      next.set(frame.id, frame);
    }
    this.jobsState.set(next);
  }
}
