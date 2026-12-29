import { FRONTEND_MARKER_FILE_NAME } from "@t3tools/yoyo-link/companion";

type FrameGlobals = Window & typeof globalThis;

let loading: Promise<FrameGlobals> | null = null;

const loadFrame = () =>
  new Promise<FrameGlobals>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.src = `/${FRONTEND_MARKER_FILE_NAME}`;
    frame.addEventListener("load", () => {
      const globals = frame.contentDocument?.defaultView;
      if (globals) return resolve(globals);
      frame.remove();
      reject(new Error("The frame for local requests could not be loaded."));
    });
    document.body.append(frame);
  });

/**
 * The installed desktop app removes `Origin` from every request of its main frame, also to
 * 127.0.0.1 (`stripDesktopOriginHeaders`), and the companion and the bridge refuse a request
 * without it. Subframes keep it, but only if they were loaded from a file: `about:blank` loses it
 * for `fetch`. The development app removes nothing on loopback, so only an installed one shows this.
 */
export const originFrame = (): Promise<FrameGlobals> => {
  loading ??= loadFrame().catch((cause: unknown) => {
    loading = null;
    throw cause;
  });
  return loading;
};
