// oxlint-disable-next-line effecttsgo/node-builtin-import -- digests of public values are needed synchronously, without a service.
import * as NodeCrypto from "node:crypto";

export const sha256Hex = (text: string) =>
  NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
