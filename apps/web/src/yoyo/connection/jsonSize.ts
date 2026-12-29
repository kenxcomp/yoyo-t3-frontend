const encoder = new TextEncoder();

export const jsonBytes = (value: unknown): number =>
  encoder.encode(JSON.stringify(value)).byteLength;

/** How many rows must leave at the front of a JSON list so that `excess` bytes disappear. */
export const oldestRowsOver = (rows: ReadonlyArray<unknown>, excess: number): number => {
  let left = excess;
  let count = 0;
  while (left > 0 && count < rows.length) {
    // Each row but the last one also takes its comma along.
    left -= jsonBytes(rows[count]) + (count < rows.length - 1 ? 1 : 0);
    count += 1;
  }
  return count;
};
