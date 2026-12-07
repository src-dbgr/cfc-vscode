/**
 * A size as a person writes it and as cfc reads a `SIZE`: a number of bytes, optionally followed
 * by `K`, `M` or `G` (powers of 1024). The extension parses it to read a setting and hands cfc the
 * number of bytes.
 *
 * @returns the number of bytes; `undefined` if the text is no size (or one beyond what a number holds exactly)
 */
export function parseSize(text: string): number | undefined {
  const match = /^(\d+)\s*([KMG])?(?:I?B)?$/i.exec(text.trim());
  if (!match) return undefined;
  const shift = { '': 0, K: 10, M: 20, G: 30 }[(match[2] ?? '').toUpperCase()] ?? 0;
  const bytes = Number(match[1]) * 2 ** shift;
  return Number.isSafeInteger(bytes) ? bytes : undefined;
}

/**
 * A number of tokens as a person writes it and as cfc reads `TOKENS`: a number, optionally
 * followed by `k` or `M` (powers of ten, as the windows of the models are named: `100k` is 100,000
 * tokens).
 *
 * @returns the number of tokens; `undefined` if the text is none
 */
export function parseTokens(text: string): number | undefined {
  const match = /^(\d+)\s*([KM])?$/i.exec(text.trim());
  if (!match) return undefined;
  const factor = { '': 1, K: 1_000, M: 1_000_000 }[(match[2] ?? '').toUpperCase()] ?? 1;
  const tokens = Number(match[1]) * factor;
  return Number.isSafeInteger(tokens) ? tokens : undefined;
}

/** The shortest text {@link parseTokens} reads back to exactly `tokens`. */
export function formatTokens(tokens: number): string {
  if (tokens > 0 && tokens % 1_000_000 === 0) return `${tokens / 1_000_000}M`;
  if (tokens > 0 && tokens % 1_000 === 0) return `${tokens / 1_000}k`;
  return String(tokens);
}
