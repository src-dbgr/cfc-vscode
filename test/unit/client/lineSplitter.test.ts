import { describe, expect, it } from 'vitest';
import { LineSplitter } from '../../../src/client/process/lineSplitter';

function lines(chunks: (string | Buffer)[], maxLineLength?: number): string[] {
  const seen: string[] = [];
  const splitter = new LineSplitter((line) => seen.push(line), maxLineLength);
  for (const chunk of chunks) splitter.push(Buffer.from(chunk));
  splitter.end();
  return seen;
}

describe('the lines of a process', () => {
  it('puts together a line that comes in pieces, with either line end', () => {
    expect(lines(['{"event":', '"scan"}\n{"ev', 'ent":"file"}\r\n', 'last'])).toEqual([
      '{"event":"scan"}',
      '{"event":"file"}',
      'last',
    ]);
  });

  it('keeps a character whose bytes come in two chunks', () => {
    const bytes = Buffer.from('größe\n');
    expect(lines([bytes.subarray(0, 3), bytes.subarray(3)])).toEqual(['größe']);
  });

  it('cuts a line that is too long and goes on with the next', () => {
    expect(lines(['x'.repeat(50), 'y'.repeat(50), '\nshort\n'], 20)).toEqual(['x'.repeat(20), 'short']);
  });

  it('reports no line for an output that ends with a line end', () => {
    expect(lines(['a\n'])).toEqual(['a']);
    expect(lines([])).toEqual([]);
  });
});
