import { assertDifferentDatabases, toJson } from './db';

describe('legacy-sync db helpers', () => {
  it('rejects identical source and target databases', () => {
    expect(() =>
      assertDifferentDatabases('postgresql://a:1@host/db', 'postgresql://b:2@host:5432/db'),
    ).toThrow('same database');
    expect(() =>
      assertDifferentDatabases('postgresql://a:1@old/db', 'postgresql://a:1@new/db'),
    ).not.toThrow();
  });

  it('keeps non-finite numbers', () => {
    expect(toJson([{ a: NaN, b: -Infinity, c: 1.5 }])).toBe(
      '[{"a":"NaN","b":"-Infinity","c":1.5}]',
    );
  });
});
