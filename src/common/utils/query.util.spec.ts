import { isRealDate, MAX_PER_PAGE, parsePagination } from './query.util';

describe('parsePagination', () => {
  it.each([
    [undefined, undefined, 1, 10],
    ['3', '25', 3, 25],
    ['-1', '-5', 1, 10],
    ['0', 'abc', 1, 10],
    ['2', '999999', 2, MAX_PER_PAGE],
  ])('page=%s perpage=%s', (page, perpage, expectedPage, expectedPerPage) => {
    expect(parsePagination(page, perpage)).toEqual({
      page: expectedPage,
      perpage: expectedPerPage,
    });
  });
});

describe('isRealDate', () => {
  it('รับเฉพาะวันที่ที่มีจริง', () => {
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(isRealDate('2026-02-29')).toBe(false);
    expect(isRealDate('2026-13-45')).toBe(false);
    expect(isRealDate('2026-1-1')).toBe(false);
  });
});
