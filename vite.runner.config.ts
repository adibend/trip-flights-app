import { defineConfig } from "vite";

// Bundles the background checker into one plain script for the Capacitor Background Runner.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist/runners",
    emptyOutDir: false,
    target: "es2020",
    minify: false,
    lib: { entry: "src/background.ts", formats: ["iife"], name: "TripFlightsRunner", fileName: () => "background.js" },
  },
});
