import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** A name that a later bridge adds to a list becomes `unknown`, so one row never hides a page. */
export const knownOr = <const Name extends string>(names: ReadonlyArray<Name>) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.Union([Schema.Literals(names), Schema.Literal("unknown")]),
      SchemaTransformation.transform({
        decode: (name): Name | "unknown" => names.find((known) => known === name) ?? "unknown",
        encode: (name): string => name,
      }),
    ),
  );
