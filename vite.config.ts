import { defineConfig } from "vitest/config";

// Relative base: works on GitHub Pages (/trip-flights-app/) and inside the Android app.
export default defineConfig({
  base: "./",
  // tests-firebase/ needs the Firebase emulators: run it with `npm run test:firebase`.
  test: { exclude: ["**/node_modules/**", "tests-firebase/**"] },
});
