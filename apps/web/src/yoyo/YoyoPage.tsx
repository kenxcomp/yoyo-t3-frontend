import type { YoyoSessionState } from "./connection/model";

export const YOYO_MODULES = ["hub", "groups", "review", "retry", "models"] as const;
export type YoyoModule = (typeof YOYO_MODULES)[number];

export interface YoyoPageProps {
  readonly supported: boolean;
  /** Null while the page is not supported, because no session exists then. */
  readonly state: YoyoSessionState | null;
  readonly view: YoyoModule;
  readonly actions: {
    readonly selectView: (view: YoyoModule) => void;
    readonly askAgain: () => void;
    readonly reconnect: () => void;
    readonly turnOnHub: () => Promise<void>;
    readonly backToApp: () => void;
  };
}

/** The whole page from its state. The route connects it to the session. */
export function YoyoPage(_props: YoyoPageProps) {
  return <main />;
}
