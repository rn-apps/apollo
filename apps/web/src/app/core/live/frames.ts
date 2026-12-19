import type { JobState, JobType } from '../../api/client';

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

/** A `status` frame. F1.7 widens it; only `worker` is sent today. */
export interface StatusFrame {
  worker: { state: 'held' | 'paused' | 'running'; held: number };
  [key: string]: unknown;
}

/** States a job never leaves. */
export const TERMINAL_STATES: ReadonlySet<JobState> = new Set([
  'succeeded',
  'failed',
  'cancelled',
]);
