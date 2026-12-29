import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Real foreign files and links are compared.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import { listing } from "../../testkit/payload.ts";
import { scriptAt, starter, statusOf } from "../../testkit/pythonBridge.ts";
import {
  link,
  put,
  refusal,
  remove,
  setupFixture,
  type SetupFixture,
} from "../../testkit/setup.ts";
import { findYoyo } from "./findYoyo.ts";
import { installSummary } from "./summary.ts";

const snapshot = (path: string) => Effect.promise(() => listing(path));
const foreignPlugin = (env: SetupFixture, location: string, plugin = "t3-workflow") =>
  Effect.promise(async () => {
    const root = NodePath.join(env.home, location, plugin);
    await NodeFSP.cp(NodePath.join(env.payload.folder, "yoyo/plugins", plugin), root, {
      recursive: true,
    });
    return root;
  });

it.live.each([
  { location: ".local/share/yoyo", slot: 0 },
  { location: ".local/share/yoyo-for-claude", slot: 1 },
  { location: "checkout/plugins", slot: 0 },
  { location: ".local/share/yoyo/versions/custom/plugins", slot: 1 },
] as const)(
  "YB-07 preserves and uses an existing installation at $location",
  ({ location, slot }) =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const root = yield* foreignPlugin(env, location);
      const folder = env.paths.skillFolders[slot];
      yield* link(
        NodePath.join(root, "skills/t3-branch-coordinator"),
        NodePath.join(folder, "t3-branch-coordinator"),
      );
      const before = yield* snapshot(root);
      const beforeSkills = yield* snapshot(folder);
      const report = yield* env.install();
      expect(report.yoyo).toEqual({
        kind: "foreign",
        root,
        missing: ["t3-tri-plan", "t3-cr-loop"],
      });
      expect(installSummary(report)).toContain(
        `Your own Yoyo in ${root} is used. Nothing in it was changed.`,
      );
      expect(installSummary(report)).toContain(
        "It has no t3-cr-loop. The Yoyo page works without it.",
      );
      const service = yield* (yield* starter(env)).start();
      expect((yield* statusOf(env, env.config.t3Home)).service).toEqual(service);
      expect(yield* snapshot(root)).toEqual(before);
      yield* env.uninstall;
      expect(yield* snapshot(root)).toEqual(before);
      expect(yield* snapshot(folder)).toEqual(beforeSkills);
      expect((yield* statusOf(env, env.config.t3Home)).service.instanceId).toBe(service.instanceId);
    }),
);

it.live.each(["links", "clone"] as const)(
  "YB-08 restarts with the owner's updated bridge via %s",
  (change) =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const root = yield* foreignPlugin(env, "checkout/plugins");
      const entry = NodePath.join(env.paths.skillFolders[0], "t3-branch-coordinator");
      yield* link(NodePath.join(root, "skills/t3-branch-coordinator"), entry);
      const runner = yield* starter(env);
      const first = yield* runner.start();
      const next = change === "links" ? yield* foreignPlugin(env, "new-checkout/plugins") : root;
      yield* Effect.promise(() => NodeFSP.appendFile(scriptAt(next), "\n# Updated by owner\n"));
      if (change === "links") {
        yield* remove(entry);
        yield* link(NodePath.join(next, "skills/t3-branch-coordinator"), entry);
      }
      const second = yield* runner.start();
      expect(second.instanceId).not.toBe(first.instanceId);
      expect(second.source).not.toBe(first.source);
    }),
);

it.live.each(["too old", "tri-plan only", "dangling", "copied", "other contract"] as const)(
  "YB-09 refuses %s without modifying the home",
  (kind) =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const folder = env.paths.skillFolders[0];
      const coordinator = NodePath.join(folder, "t3-branch-coordinator");
      const root = yield* foreignPlugin(env, "foreign/plugins");
      let reason: "yoyo_incomplete" | "yoyo_too_old" | "yoyo_other_contract" = "yoyo_incomplete";
      if (kind === "tri-plan only") {
        const planner = yield* foreignPlugin(env, "foreign/plugins", "t3-tri-plan");
        yield* link(
          NodePath.join(planner, "skills/t3-tri-plan"),
          NodePath.join(folder, "t3-tri-plan"),
        );
      } else if (kind === "copied") {
        yield* put(NodePath.join(coordinator, "SKILL.md"), "Copied coordinator\n");
      } else {
        const target =
          kind === "dangling"
            ? NodePath.join(env.home, "gone")
            : NodePath.join(root, "skills/t3-branch-coordinator");
        yield* link(target, coordinator);
        if (kind === "too old") {
          yield* remove(scriptAt(root));
          reason = "yoyo_too_old";
        } else if (kind === "other contract") {
          yield* put(NodePath.join(root, "nativebridge/__init__.py"), "CONTRACT = 2\n");
          reason = "yoyo_other_contract";
        }
      }
      const subject = reason === "yoyo_incomplete" ? folder : root;
      const before = yield* snapshot(env.home);
      expect(yield* findYoyo.pipe(Effect.provide(env.hostLayer()))).toEqual({
        kind: "refused",
        reason,
        folder: subject,
      });
      yield* refusal(env.install(), reason, subject);
      expect(yield* snapshot(env.home)).toEqual(before);
    }),
);

it.live("YB-09 finds a usable second skill folder despite a dangling first entry", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* link(
      NodePath.join(env.home, "gone"),
      NodePath.join(env.paths.skillFolders[0], "t3-branch-coordinator"),
    );
    const root = yield* foreignPlugin(env, "foreign/plugins");
    yield* link(
      NodePath.join(root, "skills/t3-branch-coordinator"),
      NodePath.join(env.paths.skillFolders[1], "t3-branch-coordinator"),
    );
    expect(yield* findYoyo.pipe(Effect.provide(env.hostLayer()))).toMatchObject({
      kind: "foreign",
      root,
    });
  }),
);

it.live("YB-09 finds a usable Yoyo beside a dangling coordinator in the same folder", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    const [folder] = env.paths.skillFolders;
    yield* link(NodePath.join(env.home, "gone"), NodePath.join(folder, "t3-branch-coordinator"));
    const root = yield* foreignPlugin(env, "foreign/plugins");
    const other = env.payload.files
      .map(({ path }) => /^yoyo\/plugins\/t3-workflow\/skills\/([^/]+)\//u.exec(path)?.[1])
      .find((name) => name !== undefined && name !== "t3-branch-coordinator");
    yield* link(NodePath.join(root, `skills/${other}`), NodePath.join(folder, `${other}`));
    expect(yield* findYoyo.pipe(Effect.provide(env.hostLayer()))).toMatchObject({
      kind: "foreign",
      root,
    });
  }),
);

it.live("YB-09 installs once when both skill folders resolve to one directory", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    const [agents, claude] = env.paths.skillFolders;
    yield* Effect.promise(() => NodeFSP.mkdir(agents, { recursive: true }));
    yield* link(agents, claude);
    expect((yield* env.install()).skillsChanged).toBe(true);
    const links = (yield* snapshot(agents)).filter(({ type }) => type === "link");
    const packagedSkills = env.payload.files.filter(({ path }) =>
      /^yoyo\/plugins\/[^/]+\/skills\/[^/]+\/SKILL\.md$/u.test(path),
    );
    expect(links).toHaveLength(packagedSkills.length);
    expect(yield* Effect.promise(() => NodeFSP.readlink(claude))).toBe(agents);
    expect((yield* env.install()).skillsChanged).toBe(false);
  }),
);

it.live("YB-09 uses own workflow but refuses to install over a foreign planner", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install();
    const folder = env.paths.skillFolders[1];
    const planner = yield* foreignPlugin(env, "foreign/plugins", "t3-tri-plan");
    yield* remove(NodePath.join(folder, "t3-tri-plan"));
    yield* link(NodePath.join(planner, "skills/t3-tri-plan"), NodePath.join(folder, "t3-tri-plan"));
    const before = yield* snapshot(env.home);
    expect(yield* findYoyo.pipe(Effect.provide(env.hostLayer()))).toMatchObject({
      kind: "own",
      mixedWith: folder,
    });
    yield* refusal(env.install(), "yoyo_mixed", folder);
    expect(yield* snapshot(env.home)).toEqual(before);
  }),
);
