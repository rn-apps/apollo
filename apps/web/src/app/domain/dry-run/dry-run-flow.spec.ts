import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { of } from 'rxjs';
import { vi } from 'vitest';
import type { JobFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { Plan } from '../media/media';
import { FakeUndoAdapter } from '../testing/fake-undo-adapter';
import { changedFields, formatValue } from './diff';
import { DryRunFlow, UNDO_ADAPTER, UndoAdapter } from './dry-run-flow';

const stable = () => TestBed.inject(ApplicationRef).whenStable();
const text = () => document.body.textContent ?? '';

async function click(label: string): Promise<void> {
  const button = Array.from(document.body.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === label,
  );
  expect(button, `button ${label}`).toBeTruthy();
  button?.click();
  await stable();
}

const plan = (token = 't1'): Plan => ({
  token,
  items: [
    {
      target: { kind: 'track', id: 1 },
      before: { title: 'A', artist: 'X' },
      after: { title: 'B', artist: 'X' },
    },
    {
      target: { kind: 'track', id: 2 },
      before: { genre: ['Jazz'] },
      after: { genre: ['Jazz', 'Blues'] },
    },
  ],
  refusals: [
    {
      target: { kind: 'track', id: 3 },
      code: 'file-missing',
      message: 'Gone',
    },
  ],
});

const stale = () =>
  new HttpErrorResponse({
    status: 409,
    headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
    error: { type: '/problems/plan-stale', title: 'Conflict', status: 409 },
  });

const lastFrames = signal<ReadonlyMap<string, JobFrame>>(new Map());
const undoPlan: Plan = {
  token: 'u1',
  items: [
    {
      target: { kind: 'track', id: 1 },
      before: { title: 'B' },
      after: { title: 'A' },
    },
  ],
  refusals: [],
};
const toasts = () => TestBed.inject(RnfToasts).toasts();

describe('DryRunFlow', () => {
  beforeEach(() => {
    lastFrames.set(new Map());
    TestBed.configureTestingModule({
      providers: [
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: { lastFrames } },
      ],
    });
  });

  it('S4.3.2: undo toast', async () => {
    const undo = new FakeUndoAdapter(undoPlan);
    TestBed.configureTestingModule({
      providers: [{ provide: UNDO_ADAPTER, useValue: undo }],
    });
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview: () => Promise.resolve(plan()),
      apply: () => Promise.resolve({ batchId: 'b1' }),
    });
    await stable();
    await stable();
    await click('Apply');
    expect(await result).toEqual({ batchId: 'b1' });
    await stable();

    expect(toasts()).toHaveLength(1);
    const first = toasts()[0].options;
    expect(first.message).toBe('Changes applied');
    expect(first.tone).toBe('success');
    expect(first.action?.label).toBe('Undo');
    first.action?.run();
    await stable();
    await stable();

    const rows = Array.from(document.body.querySelectorAll('tbody tr')).map(
      (r) =>
        Array.from(r.querySelectorAll('td')).map((c) => c.textContent?.trim()),
    );
    expect(rows).toEqual([['Track 1', 'title', 'B', 'A']]);
    await click('Apply');
    await stable();
    expect(undo.calls).toEqual([
      { op: 'preview', arg: 'b1' },
      { op: 'apply', arg: 'u1' },
    ]);
    const all = toasts();
    const last = all[all.length - 1].options;
    expect(last.message).toBe('Changes undone');
    expect(last.action).toBeUndefined();
  });

  it('S14.2.2: failed undo', async () => {
    const busy = new HttpErrorResponse({
      status: 409,
      headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
      error: {
        type: '/problems/library-busy',
        title: 'Conflict',
        status: 409,
        detail: 'Library is busy',
      },
    });
    const undo: UndoAdapter = {
      preview: () => Promise.reject(busy),
      apply: () => Promise.reject(busy),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: UNDO_ADAPTER, useValue: undo }],
    });
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview: () => Promise.resolve(plan()),
      apply: () => Promise.resolve({ batchId: 'b1' }),
    });
    await stable();
    await stable();
    await click('Apply');
    await result;
    toasts()[0].options.action?.run();
    await stable();
    await stable();

    expect(toasts()).toHaveLength(2);
    expect(toasts()[1].options.message).toContain('Library is busy');
    expect(toasts()[1].options.tone).toBe('danger');
  });

  it('S4.3.2: no undo without an adapter', async () => {
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview: () => Promise.resolve(plan()),
      apply: () => Promise.resolve({ batchId: 'b1' }),
    });
    await stable();
    await stable();
    await click('Apply');
    await result;
    await stable();
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].options.message).toBe('Changes applied');
    expect(toasts()[0].options.action).toBeUndefined();
  });

  it('S14.5.2: no undo', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: UNDO_ADAPTER, useValue: new FakeUndoAdapter(undoPlan) },
      ],
    });
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Empty trash',
      undo: false,
      preview: () => Promise.resolve(plan()),
      apply: () => Promise.resolve({ batchId: 'b1' }),
    });
    await stable();
    await stable();
    await click('Apply');
    await result;
    await stable();
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].options.message).toBe('Changes applied');
    expect(toasts()[0].options.action).toBeUndefined();
  });

  it('S4.3.2: job result', async () => {
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview: () => Promise.resolve(plan()),
      apply: () => Promise.resolve({ jobId: 'j1' }),
    });
    await stable();
    await stable();
    await click('Apply');
    expect(await result).toEqual({ jobId: 'j1' });
    await stable();
    await stable();

    expect(toasts()).toHaveLength(0);
    const progress = document.body.querySelector(
      'app-job-progress[data-variant=full]',
    );
    expect(progress).toBeTruthy();
    expect(progress?.textContent).toContain('Save tags');

    lastFrames.set(
      new Map([
        [
          'j1',
          {
            id: 'j1',
            type: 'scan',
            state: 'running',
            progress: 40,
            progressNote: null,
            error: null,
            createdAt: '2026-01-01T00:00:00Z',
            startedAt: null,
            finishedAt: null,
          } satisfies JobFrame,
        ],
      ]),
    );
    await stable();
    const bar = document.body.querySelector(
      'app-job-progress rnf-progress-bar progress',
    ) as HTMLProgressElement | null;
    expect(bar?.value).toBe(40);

    await click('Close');
    expect(document.body.querySelector('app-job-progress')).toBeNull();
  });

  it('S4.1.9: job not shown', async () => {
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Edit album',
      showJob: false,
      preview: () => Promise.resolve(plan()),
      apply: () => Promise.resolve({ jobId: 'j1' }),
    });
    await stable();
    await stable();
    await click('Apply');
    expect(await result).toEqual({ jobId: 'j1' });
    await stable();
    await stable();
    expect(document.body.querySelector('app-job-dialog')).toBeNull();
  });

  it('S4.3.1: diff', async () => {
    const preview = vi.fn().mockResolvedValue(plan());
    const apply = vi.fn().mockResolvedValue({ batchId: 'b1' });
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview,
      apply,
    });
    await stable();
    await stable();

    const rows = Array.from(document.body.querySelectorAll('tbody tr')).map(
      (r) =>
        Array.from(r.querySelectorAll('td')).map((c) => c.textContent?.trim()),
    );
    expect(rows).toEqual([
      ['Track 1', 'title', 'A', 'B'],
      ['Track 2', 'genre', 'Jazz', 'Jazz, Blues'],
    ]);
    expect(text()).toContain('2 changes · 1 refused');
    const h3 = document.body.querySelector('h3');
    expect(h3?.textContent?.trim()).toBe('file-missing');
    const section = h3?.closest('section');
    expect(section?.textContent).toContain('Track 3');
    expect(section?.textContent).toContain('Gone');

    await click('Apply');
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith('t1');
    expect(await result).toEqual({ batchId: 'b1' });
  });

  it('S4.3.1: empty diff', async () => {
    const preview = vi.fn().mockResolvedValue({
      token: 't',
      refusals: [],
      items: [
        {
          target: { kind: 'track', id: 1 },
          before: { title: 'A' },
          after: { title: 'A' },
        },
      ],
    } satisfies Plan);
    const apply = vi.fn();
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview,
      apply,
    });
    await stable();
    await stable();

    expect(text()).toContain('Nothing to change');
    const labels = Array.from(document.body.querySelectorAll('button')).map(
      (b) => b.textContent?.trim(),
    );
    expect(labels).not.toContain('Apply');
    await click('Close');
    expect(await result).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it('S4.3.1: stale plan', async () => {
    const preview = vi
      .fn()
      .mockResolvedValueOnce(plan('t1'))
      .mockResolvedValueOnce(plan('t2'));
    const apply = vi
      .fn()
      .mockRejectedValueOnce(stale())
      .mockResolvedValueOnce({ batchId: 'b2' });
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview,
      apply,
    });
    await stable();
    await stable();

    await click('Apply');
    await stable();
    expect(preview).toHaveBeenCalledTimes(2);
    expect(text()).toContain('The library changed since the preview.');

    await click('Apply');
    expect(apply).toHaveBeenLastCalledWith('t2');
    expect(await result).toEqual({ batchId: 'b2' });
  });
});

describe('DryRunDialog rows', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: { lastFrames } },
      ],
    });
  });

  const openWith = async (value: Plan) => {
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview: () => Promise.resolve(value),
      apply: () => Promise.resolve({ batchId: 'b1' }),
    });
    await stable();
    await stable();
    return result;
  };
  const rows = () =>
    Array.from(document.body.querySelectorAll('tbody tr')).map((r) =>
      Array.from(r.querySelectorAll('td')).map((c) => c.textContent?.trim()),
    );
  const labels = () =>
    Array.from(document.body.querySelectorAll('button')).map((b) =>
      b.textContent?.trim(),
    );
  const relocation = { from: '/m/a.mp3', to: '/m/b.mp3' };

  it('S6.1.3: relocation row', async () => {
    const target = { kind: 'track', id: 1 } as const;
    void openWith({
      token: 't',
      refusals: [],
      items: [
        {
          target,
          before: { album: 'A' },
          after: { album: 'B' },
          relocation,
        },
        { target, before: {}, after: {}, relocation },
      ],
    });
    await stable();
    await stable();
    expect(rows()).toEqual([
      ['Track 1', 'album', 'A', 'B'],
      ['Track 1', 'File', '/m/a.mp3', '/m/b.mp3'],
      ['Track 1', 'File', '/m/a.mp3', '/m/b.mp3'],
    ]);
    expect(text()).toContain('2 changes');
    expect(labels()).toContain('Apply');
    await click('Cancel');
  });

  it('S6.1.3: refusal', async () => {
    void openWith({
      token: 't',
      items: [],
      refusals: [
        {
          target: { kind: 'track', id: 1 },
          code: 'destination-exists',
          message: 'Another file holds the destination',
        },
      ],
    });
    await stable();
    await stable();
    expect(text()).toContain('Another file holds the destination');
    expect(labels()).toContain('Close');
    expect(labels()).not.toContain('Apply');
    await click('Close');
  });
  it('S6.2.3: affected', async () => {
    const item = (id: number) => ({
      target: { kind: 'track', id } as const,
      before: { album: 'A' },
      after: { album: 'B' },
    });
    void openWith({
      token: 't',
      refusals: [],
      items: [item(1), item(2)],
      affected: 250,
      truncated: true,
    });
    await stable();
    await stable();
    expect(text()).toContain('250 tracks will change');
    expect(text()).toContain('Showing the first 2');
    await click('Cancel');
  });
});

describe('DryRunFlow opt-in values', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: { lastFrames } },
      ],
    });
  });

  const one = { kind: 'track', id: 1 } as const;
  const two = { kind: 'track', id: 2 } as const;
  const reviewed = {
    target: one,
    before: { album: 'Frist', title: 'A' },
    after: { album: 'First', title: 'B' },
  };
  const picked: Plan = {
    token: 'n1',
    refusals: [],
    items: [{ target: one, before: { title: 'A' }, after: { title: 'B' } }],
  };

  const boxes = () =>
    Array.from(
      document.body.querySelectorAll<HTMLInputElement>('input[type=checkbox]'),
    );
  const box = (label: string) =>
    boxes().find((b) => b.getAttribute('aria-label') === label)!;
  const applyDisabled = () => {
    const apply = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply',
    )!;
    return apply.disabled || apply.getAttribute('aria-disabled') === 'true';
  };

  const start = async (narrowed: Plan, items: Plan['items'] = [reviewed]) => {
    const narrow = vi.fn(() => of(narrowed));
    const preview = vi.fn().mockResolvedValue({
      token: 'p1',
      refusals: [],
      items,
      note: 'Relocate is usually right',
      narrow,
    } satisfies Plan);
    const apply = vi.fn().mockResolvedValue({ batchId: 'b1' });
    const result = TestBed.inject(DryRunFlow).run({
      title: 'Update tags from path',
      preview,
      apply,
    });
    await stable();
    await stable();
    return { narrow, preview, apply, result };
  };

  it('S11.4.1: ticks', async () => {
    const { narrow, apply, result } = await start(picked, [
      reviewed,
      { target: two, before: { album: 'X' }, after: { album: 'Y' } },
    ]);
    expect(text()).toContain('Relocate is usually right');
    expect(boxes().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Track 1 album',
      'Track 1 title',
      'Track 2 album',
    ]);
    expect(boxes().some((b) => b.checked)).toBe(false);
    expect(applyDisabled()).toBe(true);

    await click('Select all');
    expect(boxes().every((b) => b.checked)).toBe(true);
    expect(applyDisabled()).toBe(false);
    await click('Clear all');
    expect(boxes().some((b) => b.checked)).toBe(false);
    expect(applyDisabled()).toBe(true);

    box('Track 1 title').click();
    await stable();
    expect(applyDisabled()).toBe(false);
    await click('Apply');
    await stable();
    expect(narrow).toHaveBeenCalledWith([{ target: one, fields: ['title'] }]);
    expect(apply).toHaveBeenCalledWith('n1');
    expect(await result).toEqual({ batchId: 'b1' });
  });

  it('S11.4.1: confirm again', async () => {
    const moved = await start({
      ...picked,
      items: [{ ...reviewed, relocation: { from: '/m/a', to: '/m/b' } }],
    });
    await click('Select all');
    await click('Apply');
    await stable();
    expect(text()).toContain('Check what your choice will do.');
    expect(text()).toContain('/m/b');
    expect(boxes()).toHaveLength(0);
    expect(moved.apply).not.toHaveBeenCalled();
    await click('Cancel');
    expect(await moved.result).toBeNull();
    expect(moved.apply).not.toHaveBeenCalled();
  });

  it('S11.4.1: confirm again, refusal', async () => {
    const refused = await start({
      token: '',
      items: [],
      refusals: [{ target: one, code: 'file-missing', message: 'Gone' }],
    });
    await click('Select all');
    await click('Apply');
    await stable();
    expect(text()).toContain('Check what your choice will do.');
    expect(text()).toContain('Gone');
    expect(refused.preview).toHaveBeenCalledTimes(1);
    await click('Close');
    expect(await refused.result).toBeNull();
    expect(refused.apply).not.toHaveBeenCalled();
  });

  it('S11.4.1: confirm again, changed value', async () => {
    const changed = await start({
      ...picked,
      items: [{ ...reviewed, before: { album: 'Frist', title: 'C' } }],
    });
    await click('Select all');
    await click('Apply');
    await stable();
    expect(text()).toContain('The library changed since the preview.');
    expect(changed.preview).toHaveBeenCalledTimes(2);
    expect(changed.apply).not.toHaveBeenCalled();
    await click('Cancel');
    expect(await changed.result).toBeNull();
  });
});

describe('diff', () => {
  it('S4.3.1: changed fields', () => {
    const target = { kind: 'track', id: 1 } as const;
    expect(
      changedFields({
        target,
        before: { a: 'x', b: ['l'] },
        after: { b: ['l'], c: 1 },
      }),
    ).toEqual([
      { field: 'a', before: 'x', after: null },
      { field: 'c', before: null, after: 1 },
    ]);
    expect(formatValue(null)).toBe('—');
    expect(formatValue(['a', 'b'])).toBe('a, b');
    expect(formatValue(3)).toBe('3');
  });
});
