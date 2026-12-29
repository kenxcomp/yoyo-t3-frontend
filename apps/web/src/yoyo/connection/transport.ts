import type { CompanionLocale, EndpointFile, YoyoContexts } from "@t3tools/yoyo-link/companion";
import type { BridgeCatalog, BridgeCheckout, BridgeRun } from "@t3tools/yoyo-link/bridge";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

export class EndpointUnavailable extends Schema.TaggedError<EndpointUnavailable>()(
  "EndpointUnavailable",
  {
    reason: Schema.Literals(["companion_missing", "endpoint_invalid", "development_server"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class CompanionSocketClosed extends Schema.TaggedError<CompanionSocketClosed>()(
  "CompanionSocketClosed",
  { cause: Schema.optional(Schema.Defect()) },
) {}

export interface CompanionSocket {
  /** False as soon as a close begins, which can be before `onClose`. */
  readonly isOpen: () => boolean;
  readonly send: (text: string) => Effect.Effect<void, CompanionSocketClosed>;
  /** The next message, in order. Fails once the socket is closed and nothing is left. */
  readonly receive: Effect.Effect<string, CompanionSocketClosed>;
}

/** Everything through which the session touches the browser. */
export class YoyoTransport extends Context.Service<
  YoyoTransport,
  {
    /** Reads the endpoint file from the app's own origin, never from a cache. */
    readonly readEndpoint: Effect.Effect<EndpointFile, EndpointUnavailable>;
    /**
     * Closing the scope closes the socket. `onClose` reports any other end at once, while
     * `receive` can still hand out older messages.
     */
    readonly openSocket: (
      port: number,
      onClose: () => void,
    ) => Effect.Effect<CompanionSocket, CompanionSocketClosed, Scope.Scope>;
    /** `fetch`, called with a string URL and with headers as a plain record. */
    readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  }
>()("@t3tools/web/yoyo/connection/transport/YoyoTransport") {}

export interface YoyoFacts {
  /** Null if no provider can run a model there. */
  readonly catalog: BridgeCatalog | null;
  /** Null if T3 could not load the conversation in time. */
  readonly runs: ReadonlyArray<BridgeRun> | null;
}

/** What the session needs to know from T3. */
export class YoyoLocalState extends Context.Service<
  YoyoLocalState,
  {
    readonly locale: Effect.Effect<CompanionLocale>;
    readonly contexts: Effect.Effect<YoyoContexts>;
    /** Emits after `contexts` has changed. */
    readonly contextChanges: Stream.Stream<void>;
    readonly facts: (target: {
      readonly checkout: BridgeCheckout;
      readonly threadId: string;
    }) => Effect.Effect<YoyoFacts>;
  }
>()("@t3tools/web/yoyo/connection/transport/YoyoLocalState") {}
