import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { CompanionHost } from "../CompanionHost.ts";
import type { YoyoPlugin } from "./payload.ts";
import type { SetupError } from "./SetupError.ts";

/** Plan section 5. `root` is the folder of the t3-workflow plugin whose bridge is used. */
export type FoundYoyo =
  | {
      /** Installed by the user. Nothing of it is ever changed. */
      readonly kind: "foreign";
      readonly root: string;
      readonly missing: ReadonlyArray<YoyoPlugin>;
    }
  | {
      readonly kind: "own";
      readonly root: string;
      /** A skill folder that also has an entry of another Yoyo, but none of t3-workflow. */
      readonly mixedWith: string | null;
    }
  | { readonly kind: "none" }
  | {
      readonly kind: "refused";
      readonly reason: "yoyo_too_old" | "yoyo_other_contract" | "yoyo_incomplete";
      /** The folder that the sentence names. */
      readonly folder: string;
    };

/** Which Yoyo is used now. Setup, status and each start of the bridge ask the same question. */
export const findYoyo: Effect.Effect<
  FoundYoyo,
  SetupError,
  CompanionHost | FileSystem.FileSystem | Path.Path
> = Effect.succeed({ kind: "none" });
