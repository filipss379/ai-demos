/** A single-consumer queue the reply runner writes to and the HTTP request reads from. Writes never block. */
export class AsyncQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private waiting?: () => void;
  private closed = false;

  push(item: T) {
    if (this.closed) return;
    this.items.push(item);
    this.waiting?.();
  }

  close() {
    this.closed = true;
    this.waiting?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    try {
      while (true) {
        const item = this.items.shift();
        if (item !== undefined) {
          yield item;
        } else if (this.closed) {
          return;
        } else {
          await new Promise<void>((resolve) => (this.waiting = resolve));
          this.waiting = undefined;
        }
      }
    } finally {
      // The reader stopped (e.g. the client went away): later writes are dropped instead of piling up.
      this.closed = true;
      this.items.length = 0;
    }
  }
}
