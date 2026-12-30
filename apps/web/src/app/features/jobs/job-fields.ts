import type { JobType } from '../../api/client';
import { dayMonth } from '../../core/format';
import type { FieldSet } from '../../domain/workspace/query-filters';

const TYPES = [
  'scan',
  'relocate',
  'bulk_edit',
  'download',
  'replace',
  'apple_sync',
  'intake',
  'artwork',
  'check',
  'apple_stats',
  'trim',
  'undo',
  'inbox_promote',
] as const satisfies readonly JobType[];

/** "1 Dec", "1 Dec to 15 Dec", "from 1 Dec" or "up to 15 Dec". */
function days(value: string): string {
  const [from, to] = value.split('..');
  if (to === undefined) return dayMonth(from);
  if (!from) return `up to ${dayMonth(to)}`;
  if (!to) return `from ${dayMonth(from)}`;
  return `${dayMonth(from)} to ${dayMonth(to)}`;
}

/** The job search's form fields and chips. */
export const JOB_FIELDS: FieldSet = [
  {
    key: 'type',
    label: 'Type',
    kind: 'select',
    options: TYPES,
    chip: (value) => `Type: ${value}`,
  },
  {
    key: 'status',
    label: 'Status',
    kind: 'select',
    options: ['pending', 'running', 'succeeded', 'failed', 'cancelled'],
    chip: (value) => `Status: ${value}`,
  },
  {
    key: 'error',
    label: 'Error',
    kind: 'text',
    chip: (value) => `Error contains ${value}`,
  },
  {
    key: 'queued',
    label: 'Queued',
    kind: 'dates',
    chip: (value) => `Queued: ${days(value)}`,
  },
];
