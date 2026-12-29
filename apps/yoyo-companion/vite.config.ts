import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: { companion: "src/main.ts" },
    outDir: "dist",
    clean: true,
    // `install` copies one file, so nothing may stay outside of it.
    deps: { alwaysBundle: () => true, onlyBundle: false },
    banner: { js: "#!/usr/bin/env node\n" },
    outputOptions: { codeSplitting: false },
  },
});
