/**
 * The entries of a ustar archive. `tar` of macOS has no options for a fixed time and owner, and
 * equal input must give an equal archive.
 */
const BLOCK_BYTES = 512;
const NAME_BYTES = 100;
const PREFIX_BYTES = 155;

const encoder = new TextEncoder();

export const TAR_END = new Uint8Array(2 * BLOCK_BYTES);

/** What follows a file of this size up to the next block. */
export const tarPadding = (size: number) =>
  new Uint8Array((BLOCK_BYTES - (size % BLOCK_BYTES)) % BLOCK_BYTES);

/** The parts for the two name fields, or null if the path does not fit. */
const splitPath = (path: string): { readonly name: string; readonly prefix: string } | null => {
  if (!/^[\x20-\x7e]*$/u.test(path)) return null;
  if (path.length <= NAME_BYTES) return { name: path, prefix: "" };
  const slash = path.lastIndexOf("/", PREFIX_BYTES);
  return slash > 0 && path.length - slash - 1 <= NAME_BYTES
    ? { name: path.slice(slash + 1), prefix: path.slice(0, slash) }
    : null;
};

const header = (input: {
  readonly name: string;
  readonly prefix: string;
  readonly mode: number;
  readonly size: number;
  readonly seconds: number;
  readonly type: "0" | "x";
}) => {
  const block = new Uint8Array(BLOCK_BYTES);
  const text = (offset: number, value: string) => block.set(encoder.encode(value), offset);
  const octal = (offset: number, digits: number, value: number) =>
    text(offset, value.toString(8).padStart(digits, "0"));
  text(0, input.name);
  octal(100, 7, input.mode);
  octal(108, 7, 0);
  octal(116, 7, 0);
  octal(124, 11, input.size);
  octal(136, 11, input.seconds);
  text(148, " ".repeat(8));
  text(156, input.type);
  text(257, "ustar\u000000");
  octal(329, 7, 0);
  octal(337, 7, 0);
  text(345, input.prefix);
  const checksum = block.reduce((sum, byte) => sum + byte, 0);
  text(148, `${checksum.toString(8).padStart(6, "0")}\0 `);
  return block;
};

/** A pax record begins with its own length in bytes, and that number counts as well. */
const paxPath = (path: string) => {
  const rest = encoder.encode(` path=${path}\n`).length;
  let length = rest;
  while (length !== rest + String(length).length) length = rest + String(length).length;
  return encoder.encode(`${length} path=${path}\n`);
};

const concat = (parts: ReadonlyArray<Uint8Array>) => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** Everything before the content of a file. Owner and group are 0 and have no names. */
export const tarHeader = (input: {
  readonly path: string;
  readonly mode: number;
  readonly size: number;
  readonly seconds: number;
}): Uint8Array => {
  const fields = splitPath(input.path);
  if (fields !== null) return header({ ...input, ...fields, type: "0" });
  const record = paxPath(input.path);
  const extended = { name: "PaxHeader", prefix: "", mode: 0o644, seconds: input.seconds };
  return concat([
    header({ ...extended, size: record.length, type: "x" }),
    record,
    tarPadding(record.length),
    header({ ...input, name: "long-path", prefix: "", type: "0" }),
  ]);
};
