import {
  ariaSort,
  sortArrow,
  sortFacets,
  toggleSort,
  type SortState,
} from './facet-sort';

const rows = [
  { value: 'Rock', count: 5063 },
  { value: 'Films', count: 3992 },
  { value: 'ábba tribute', count: 12 },
  { value: 'Crossover', count: 588 },
  { value: 'Blues', count: 588 },
];

const names = (state: SortState) =>
  sortFacets(rows, state).map((row) => row.value);

describe('S4.6.1: sort', () => {
  describe('sortFacets', () => {
    it('sorts names ascending', () => {
      expect(names({ key: 'name', dir: 'asc' })).toEqual([
        'ábba tribute',
        'Blues',
        'Crossover',
        'Films',
        'Rock',
      ]);
    });

    it('sorts names descending — the direction that was unreachable', () => {
      expect(names({ key: 'name', dir: 'desc' })).toEqual([
        'Rock',
        'Films',
        'Crossover',
        'Blues',
        'ábba tribute',
      ]);
    });

    it('sorts counts descending', () => {
      expect(names({ key: 'count', dir: 'desc' })).toEqual([
        'Rock',
        'Films',
        'Crossover',
        'Blues',
        'ábba tribute',
      ]);
    });

    it('sorts counts ascending — the other direction that was unreachable', () => {
      expect(names({ key: 'count', dir: 'asc' })).toEqual([
        'ábba tribute',
        'Blues',
        'Crossover',
        'Films',
        'Rock',
      ]);
    });

    it('breaks count ties by name so equal counts are not arbitrary', () => {
      const tied = sortFacets(rows, { key: 'count', dir: 'asc' })
        .filter((row) => row.count === 588)
        .map((row) => row.value);
      expect(tied).toEqual(['Blues', 'Crossover']);
    });

    it('does not mutate the input', () => {
      const before = rows.map((row) => row.value);
      sortFacets(rows, { key: 'name', dir: 'desc' });
      expect(rows.map((row) => row.value)).toEqual(before);
    });

    it('orders numerically, so Disc 2 precedes Disc 10', () => {
      const discs = [
        { value: 'Disc 10', count: 1 },
        { value: 'Disc 2', count: 1 },
      ];
      expect(
        sortFacets(discs, { key: 'name', dir: 'asc' }).map((row) => row.value),
      ).toEqual(['Disc 2', 'Disc 10']);
    });
  });

  describe('toggleSort', () => {
    it('reverses the active column instead of doing nothing', () => {
      expect(toggleSort({ key: 'count', dir: 'desc' }, 'count')).toEqual({
        key: 'count',
        dir: 'asc',
      });
      expect(toggleSort({ key: 'count', dir: 'asc' }, 'count')).toEqual({
        key: 'count',
        dir: 'desc',
      });
    });

    it('switches column at that column’s natural direction', () => {
      expect(toggleSort({ key: 'count', dir: 'asc' }, 'name')).toEqual({
        key: 'name',
        dir: 'asc',
      });
      expect(toggleSort({ key: 'name', dir: 'desc' }, 'count')).toEqual({
        key: 'count',
        dir: 'desc',
      });
    });

    it('reaches all four states by clicking alone', () => {
      let state: SortState = { key: 'count', dir: 'desc' };
      const seen = new Set<string>([`${state.key}:${state.dir}`]);
      for (const key of ['count', 'name', 'name', 'count'] as const) {
        state = toggleSort(state, key);
        seen.add(`${state.key}:${state.dir}`);
      }
      expect([...seen].sort()).toEqual([
        'count:asc',
        'count:desc',
        'name:asc',
        'name:desc',
      ]);
    });
  });

  describe('header presentation', () => {
    it('reports the real direction to assistive technology', () => {
      expect(ariaSort({ key: 'name', dir: 'desc' }, 'name')).toBe('descending');
      expect(ariaSort({ key: 'name', dir: 'asc' }, 'name')).toBe('ascending');
      expect(ariaSort({ key: 'name', dir: 'asc' }, 'count')).toBe('none');
    });

    it('shows an arrow only on the sorted column', () => {
      expect(sortArrow({ key: 'count', dir: 'desc' }, 'count')).toBe(' ↓');
      expect(sortArrow({ key: 'count', dir: 'asc' }, 'count')).toBe(' ↑');
      expect(sortArrow({ key: 'count', dir: 'asc' }, 'name')).toBe('');
    });
  });
});
