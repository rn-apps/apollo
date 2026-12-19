import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Plan } from '../media/media';
import { changedFields, formatValue } from './diff';
import { DryRunFlow } from './dry-run-flow';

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

describe('DryRunFlow', () => {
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
