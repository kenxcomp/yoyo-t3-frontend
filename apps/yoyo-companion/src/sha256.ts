// oxlint-disable-next-line effecttsgo/node-builtin-import -- digests of public values are needed synchronously, without a service.
import * as NodeCrypto from "node:crypto";

export const sha256Hex = (data: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(data).digest("hex");
