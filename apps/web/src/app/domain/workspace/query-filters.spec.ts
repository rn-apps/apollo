import { readFilters, writeFilters } from './query-filters';

describe('query filters', () => {
  it('S4.2.9: parsing (round trip)', () => {
    const values = [
      'Jazz',
      'So What',
      'a:b',
      "it's",
      'a\\b',
      'a\\:b',
      'say "hi"',
      'it\'s "a\\b"',
    ];
    for (const value of values) {
      const q = writeFilters('love', { title: value });
      expect(q.startsWith('love ')).toBe(true);
      expect(readFilters(q)).toEqual({ title: value });
    }
  });

  it('S4.2.9: parsing (exact text)', () => {
    expect(writeFilters('', { genres: 'Jazz' })).toBe("genres:'Jazz'");
    expect(writeFilters('', { title: "it's" })).toBe('title:"it\'s"');
    expect(writeFilters('', { title: 'a\\:b' })).toBe("title:'a\\\\:b'");
    expect(writeFilters('', { title: 'Hello,' })).toBe("title:'Hello'");
    expect(writeFilters('', { title: ',' })).toBe('');
  });

  it('S4.2.9: parsing (others kept)', () => {
    const q = 'love genres:Jazz ^comp:1 year+';
    const current = readFilters(q)!;
    expect(writeFilters(q, { ...current, year: '1959' })).toBe(
      "love genres:Jazz ^comp:1 year+ year:'1959'",
    );
    expect(writeFilters(q, { genres: 'Bop' })).toBe(
      "love genres:'Bop' ^comp:1 year+",
    );
    expect(writeFilters(q, {})).toBe('love ^comp:1 year+');
  });

  it('S4.2.9: parsing (twice)', () => {
    const q = 'title:a title:b';
    expect(readFilters(q)).toEqual({ title: 'a' });
    expect(writeFilters(q, { title: 'a' })).toBe(q);
    expect(writeFilters(q, { title: 'c' })).toBe("title:'c'");
    expect(writeFilters(q, {})).toBe('');
  });

  it('S4.2.9: parsing (none)', () => {
    expect(readFilters('')).toEqual({});
    for (const q of [
      'title:a , title:b',
      "title:'Hello,'",
      "title:'open",
      'love\\',
    ]) {
      expect(readFilters(q)).toBeNull();
      expect(writeFilters(q, { title: 'x' })).toBe(q);
    }
  });
});
