import type { CapabilityOut, JobState, JobType } from '../../api/client';

/** A `job` frame: one changed job. */
export interface JobFrame {
  id: string;
  type: JobType;
  state: JobState;
  progress: number;
  progressNote: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/** A `status` frame: the `/v1/status` body; only the members apollo reads are typed. */
export interface StatusFrame {
  worker: { state: 'held' | 'paused' | 'running'; held: number };
  capabilities?: Record<string, CapabilityOut>;
  [key: string]: unknown;
}

/** States a job never leaves. */
export const TERMINAL_STATES: ReadonlySet<JobState> = new Set([
  'succeeded',
  'failed',
  'cancelled',
]);
