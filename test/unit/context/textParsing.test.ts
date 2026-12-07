import { describe, expect, it } from 'vitest';
import { formatTokens, parseSize, parseTokens } from '../../../src/context/textParsing';

describe('a size as it is typed', () => {
  it('is a number of bytes, or one with K, M or G for powers of 1024', () => {
    expect(parseSize('512')).toBe(512);
    expect(parseSize(' 8M ')).toBe(8 * 1024 * 1024);
    expect(parseSize('8 MiB')).toBe(8 * 1024 * 1024);
    expect(parseSize('512k')).toBe(512 * 1024);
    expect(parseSize('1G')).toBe(1024 ** 3);
    expect(parseSize('0')).toBe(0);
  });

  it('is nothing else', () => {
    for (const text of ['', 'M', '-1', '1.5M', '8 M B', '8T', '99999999999999999999G']) {
      expect(parseSize(text), text).toBeUndefined();
    }
  });
});

describe('a number of tokens as it is typed', () => {
  it('is a number, or one with k or M for thousands and millions', () => {
    expect(parseTokens('100k')).toBe(100_000);
    expect(parseTokens('1M')).toBe(1_000_000);
    expect(parseTokens(' 99500 ')).toBe(99_500);
    expect(parseTokens('8 K')).toBe(8_000);
  });

  it('is nothing else', () => {
    for (const text of ['', 'k', '1.5k', '-5', '100kb', '1G'])
      expect(parseTokens(text), text).toBeUndefined();
  });

  it('is written back the shortest way that reads the same', () => {
    for (const text of ['100k', '1M', '99500', '2500k', '0'])
      expect(formatTokens(parseTokens(text)!)).toBe(text);
    expect(formatTokens(2_000_000)).toBe('2M');
  });
});
