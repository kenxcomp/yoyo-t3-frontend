import * as Schema from "effect/Schema";

/** Content of `apps/yoyo-companion/yoyo.lock.json`. */
export const YoyoLock = Schema.Struct({
  repository: Schema.String,
  commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)),
  /** `digestFiles` over `plugins/` and `LICENSE` of the commit, before anything is left out. */
  digest: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
});
export type YoyoLock = typeof YoyoLock.Type;
