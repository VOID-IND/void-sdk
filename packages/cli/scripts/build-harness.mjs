import { build } from "esbuild";

// The harness runs in the browser, so every dependency is bundled into one file.
await build({
  entryPoints: ["src/harness/main.ts"],
  outfile: "dist/harness.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});
