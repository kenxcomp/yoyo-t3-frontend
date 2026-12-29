import * as Effect from "effect/Effect";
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

const recordedText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (typeof value !== "object" || value === null) return "";
  const label: unknown = Reflect.get(value, "label");
  return typeof label === "string" ? label : "";
};

/** A text that an agent has recorded. The bridge gives such rows as they are. */
export const RecordedText = Schema.Unknown.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: recordedText,
      encode: (text): unknown => text,
    }),
  ),
  Schema.withDecodingDefaultKey(Effect.succeed("")),
);

/** Texts that an agent has recorded, without those that can't be shown. */
export const RecordedTexts = Schema.Unknown.pipe(
  Schema.decodeTo(
    Schema.Array(Schema.String),
    SchemaTransformation.transform({
      decode: (value): ReadonlyArray<string> =>
        Array.isArray(value) ? value.map(recordedText).filter((text) => text !== "") : [],
      encode: (texts): unknown => texts,
    }),
  ),
  Schema.withDecodingDefaultKey(Effect.succeed([])),
);

export const RecordedCount = Schema.Unknown.pipe(
  Schema.decodeTo(
    Schema.Number,
    SchemaTransformation.transform({
      decode: (value): number => (typeof value === "number" ? value : 0),
      encode: (count): unknown => count,
    }),
  ),
  Schema.withDecodingDefaultKey(Effect.succeed(0)),
);
