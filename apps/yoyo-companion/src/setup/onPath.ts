import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { SetupError } from "./SetupError.ts";

const isSetupError = Schema.is(SetupError);

/** A failure of a file operation names the path that the user can look at. */
export const onPath = <A, E, R>(subject: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((cause) =>
      isSetupError(cause) ? cause : new SetupError({ reason: "file_error", subject, cause }),
    ),
  );
