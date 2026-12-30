import { moveOne, toBottom, toTop } from './order';

describe('playlist order', () => {
  it('S13.3.1: order', () => {
    const ids = [1, 2, 3, 4, 5];
    expect(moveOne(ids, 0, 2)).toEqual([2, 3, 1, 4, 5]);
    expect(moveOne(ids, 4, 0)).toEqual([5, 1, 2, 3, 4]);
    expect(toTop(ids, [4, 2])).toEqual([2, 4, 1, 3, 5]);
    expect(toBottom(ids, [4, 2])).toEqual([1, 3, 5, 2, 4]);
    expect(ids).toEqual([1, 2, 3, 4, 5]);
  });
});
