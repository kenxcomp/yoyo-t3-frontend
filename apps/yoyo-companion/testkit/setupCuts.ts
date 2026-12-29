import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";

const mutations = new Set<PropertyKey>([
  "chmod",
  "chown",
  "copy",
  "copyFile",
  "link",
  "makeDirectory",
  "makeTempDirectory",
  "makeTempDirectoryScoped",
  "makeTempFile",
  "makeTempFileScoped",
  "remove",
  "rename",
  "symlink",
  "truncate",
  "utimes",
  "writeFile",
  "writeFileString",
]);
const fileMutations = new Set<PropertyKey>(["truncate", "write", "writeAll"]);

export const cutFileSystem = (
  fs: FileSystem.FileSystem,
  latch: { readonly index: number; readonly when: "before" | "after" },
  paused: Deferred.Deferred<string>,
) => {
  let count = 0;
  const cut = Effect.fn("SetupFixture.cut")(function* <A, E, R>(
    method: PropertyKey,
    call: Effect.Effect<A, E, R>,
  ) {
    if (++count !== latch.index) return yield* call;
    const stop = Deferred.succeed(paused, String(method)).pipe(Effect.andThen(Effect.never));
    return yield* latch.when === "before" ? stop : call.pipe(Effect.andThen(stop));
  });
  const wrap = <T extends object>(target: T, methods: ReadonlySet<PropertyKey>): T =>
    new Proxy(target, {
      get(value, key, receiver) {
        const property: unknown = Reflect.get(value, key, receiver);
        if (typeof property !== "function") return property;
        if (methods.has(key)) {
          const mutate = property as (
            ...args: ReadonlyArray<unknown>
          ) => Effect.Effect<void, PlatformError>;
          return (...args: ReadonlyArray<unknown>) => cut(key, mutate.apply(value, [...args]));
        }
        if (key === "open") {
          return (...args: ReadonlyArray<unknown>) => {
            const open: ReturnType<FileSystem.FileSystem["open"]> = property.apply(value, args);
            const flag = (args[1] as Parameters<FileSystem.FileSystem["open"]>[1])?.flag;
            const opened = flag?.startsWith("w") || flag?.startsWith("a") ? cut(key, open) : open;
            return opened.pipe(Effect.map((file) => wrap(file, fileMutations)));
          };
        }
        return property.bind(value);
      },
    });
  return wrap(fs, mutations);
};
