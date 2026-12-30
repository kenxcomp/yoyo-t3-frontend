import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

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

/**
 * Stops for ever before the change or program start number `index`. That covers the moment after each
 * of them as well, because it is the one before the next.
 */
export const cutServices = Effect.fn("SetupFixture.cutServices")(function* (
  index: number,
  paused: Deferred.Deferred<string>,
) {
  let count = 0;
  const cut = Effect.fn("SetupFixture.cut")(function* <A, E, R>(
    method: PropertyKey,
    call: Effect.Effect<A, E, R>,
  ) {
    if (++count !== index) return yield* call;
    yield* Deferred.succeed(paused, String(method));
    // A time limit of the program must not wake a run that counts as dead.
    return yield* Effect.uninterruptible(Effect.never);
  });
  const wrap = <T extends object>(target: T, methods: ReadonlySet<PropertyKey>): T =>
    new Proxy(target, {
      get(value, key, receiver) {
        const property: unknown = Reflect.get(value, key, receiver);
        if (typeof property !== "function") return property;
        if (methods.has(key)) {
          const mutate = property as (
            ...args: ReadonlyArray<unknown>
          ) => Effect.Effect<void, PlatformError.PlatformError>;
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
  return Layer.merge(
    Layer.succeed(FileSystem.FileSystem, wrap(yield* FileSystem.FileSystem, mutations)),
    Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      wrap(yield* ChildProcessSpawner.ChildProcessSpawner, new Set(["spawn"])),
    ),
  );
});
