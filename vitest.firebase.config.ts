import { defineConfig } from "vitest/config";

// Accounts, approval and admin actions against the Firebase emulators with the real firestore.rules.
export default defineConfig({
  test: { include: ["tests-firebase/**/*.test.ts"], testTimeout: 30000, hookTimeout: 30000, fileParallelism: false },
  define: { "import.meta.env.VITE_FIREBASE_EMULATOR": JSON.stringify("127.0.0.1") },
});
