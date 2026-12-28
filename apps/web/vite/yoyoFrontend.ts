import type { Plugin } from "vite-plus";

/** Marks the build folder as this frontend. The Yoyo companion writes only into a marked folder. */
export function yoyoFrontendPlugin(): Plugin {
  return {
    name: "yoyo:frontend-marker",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "yoyo-frontend.json",
        source: `${JSON.stringify({ appId: "yoyo-t3-frontend" })}\n`,
      });
    },
  };
}
