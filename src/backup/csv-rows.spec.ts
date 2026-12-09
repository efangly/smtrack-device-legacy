import { CsvRowCounter } from './csv-rows';

const count = (chunks: string[]) => {
  const counter = new CsvRowCounter();
  for (const c of chunks) counter.write(Buffer.from(c));
  return counter.lines;
};

describe('CsvRowCounter', () => {
  it('counts plain lines', () => {
    expect(count(['id,msg\n', 'a,b\n', 'c,d\n'])).toBe(3);
  });

  it('ignores newlines inside quoted fields', () => {
    expect(count(['id,msg\n', 'a,"line1\nline2\r\nline3"\n', 'b,ok\n'])).toBe(3);
  });

  it('handles escaped quotes and chunk boundaries', () => {
    expect(count(['id,msg\n', 'a,"he said ""hi""\n', 'there"\nb,"x', '\ny"\n'])).toBe(3);
  });
});
