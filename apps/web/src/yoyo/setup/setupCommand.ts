/** What the page knows about this Mac. All paths are absolute. */
export interface SetupFacts {
  readonly home: string;
  /** T3's state folder, which holds `desktop-settings.json`. */
  readonly stateFolder: string;
  /** The frontend folder that T3 Code uses. Null if its settings can't be read. */
  readonly frontendFolder: string | null;
  /** Whether `yoyo-package/setup` is in it. Null if that can't be read. */
  readonly hasSetup: boolean | null;
}

export type SetupCommand =
  /** For the frontend folder of this Mac. */
  | { readonly kind: "known"; readonly command: string }
  /** For the usual folder. The page says so, because another one can be in use. */
  | { readonly kind: "default"; readonly command: string }
  /** The frontend was built without the setup program. */
  | { readonly kind: "without_setup" };

/** The line for the Terminal app. sh, bash, zsh and fish read it alike. */
export const toSetupCommand = (_facts: SetupFacts | null): SetupCommand => ({
  kind: "default",
  command: "",
});
