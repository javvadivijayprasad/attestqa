import { defineConfig } from "tsup";

// The AWS SDK is a dependency and stays external; it is loaded only when the
// embedder makes its first call. No .d.ts is shipped: attestqa loads the
// plug-in by convention (duck-typed on its `embedder` and `createEmbedder`
// exports), not as a typed module.
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm", "cjs"],
  dts: false,
  sourcemap: true,
  clean: true,
  target: "node18",
});
