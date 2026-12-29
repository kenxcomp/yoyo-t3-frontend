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

export const SETUP_PROGRAM = "yoyo-package/setup";
const USUAL_PROGRAM = `~/.t3-extensions/active/${SETUP_PROGRAM}`;

const withoutEndSlash = (path: string) => path.replace(/\/+$/u, "");

/** fish reads a backslash inside single quotes as an escape, so none stays inside. */
const quoted = (path: string) => `'${path.replace(/['\\]/gu, (sign) => `'\\${sign}'`)}'`;

const shellPath = (path: string, home: string): string => {
  if (!/^[A-Za-z0-9._/-]+$/u.test(path)) return quoted(path);
  const base = `${withoutEndSlash(home)}/`;
  return path.startsWith(base) ? `~/${path.slice(base.length)}` : path;
};

/**
 * Named even if it is the usual one, because the setup program would else keep the folder of an
 * earlier setup. It adds `userdata` itself. A development app has another folder there.
 */
const t3HomeOption = ({ home, stateFolder }: SetupFacts): string => {
  const parent = /^(?<parent>.*)\/userdata\/*$/u.exec(stateFolder)?.groups?.parent;
  if (parent === undefined) return "";
  return ` --t3-home ${shellPath(parent || "/", home)}`;
};

/** The line for the Terminal app. sh, bash, zsh and fish read it alike. */
export const toSetupCommand = (facts: SetupFacts | null): SetupCommand => {
  const command = (program: string) =>
    `sh ${program} install${facts === null ? "" : t3HomeOption(facts)}`;
  if (facts === null || facts.frontendFolder === null) {
    return { kind: "default", command: command(USUAL_PROGRAM) };
  }
  if (facts.hasSetup === false) return { kind: "without_setup" };
  const program = `${withoutEndSlash(facts.frontendFolder)}/${SETUP_PROGRAM}`;
  return { kind: "known", command: command(shellPath(program, facts.home)) };
};
