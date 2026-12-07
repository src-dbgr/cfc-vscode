import { StringDecoder } from 'node:string_decoder';

/**
 * Turns the chunks a process writes into lines. A line that is longer than `maxLineLength` is cut
 * there and the rest of it is dropped: what reads the lines is never handed a text without bound.
 */
export class LineSplitter {
  private readonly decoder = new StringDecoder('utf8');
  private pending = '';
  private overlong = false;

  constructor(
    private readonly onLine: (line: string) => void,
    private readonly maxLineLength = 64 * 1024,
  ) {}

  push(chunk: Buffer): void {
    this.feed(this.decoder.write(chunk));
  }

  /** The process has written its last: what is left is a line, with or without a line end. */
  end(): void {
    this.feed(this.decoder.end());
    if (this.pending !== '' || this.overlong) this.emit();
  }

  private feed(text: string): void {
    let from = 0;
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', from)) {
      this.append(text.slice(from, end));
      this.emit();
      from = end + 1;
    }
    this.append(text.slice(from));
  }

  private append(text: string): void {
    if (this.overlong) return;
    this.pending += text;
    if (this.pending.length > this.maxLineLength) {
      this.pending = this.pending.slice(0, this.maxLineLength);
      this.overlong = true;
    }
  }

  private emit(): void {
    const line = this.pending.endsWith('\r') ? this.pending.slice(0, -1) : this.pending;
    this.pending = '';
    this.overlong = false;
    this.onLine(line);
  }
}
