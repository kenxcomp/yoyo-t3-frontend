import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

/** Content of the installed `config.json`. All paths are absolute. */
export const CompanionSettings = Schema.Struct({
  bridge: Schema.String,
  python: Schema.String,
  t3Home: Schema.String,
});
export type CompanionSettings = typeof CompanionSettings.Type;

export class CompanionConfig extends Context.Service<CompanionConfig, CompanionSettings>()(
  "@t3tools/yoyo-companion/CompanionConfig",
) {}
