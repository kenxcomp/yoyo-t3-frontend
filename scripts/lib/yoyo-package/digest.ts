// oxlint-disable-next-line effecttsgo/node-builtin-import -- hashes files of the package, and the archive while it is written, without a service in the frozen signature.
import * as NodeCrypto from "node:crypto";

export const createSha256 = () => NodeCrypto.createHash("sha256");

export const sha256Bytes = (bytes: Uint8Array) => createSha256().update(bytes).digest("hex");
