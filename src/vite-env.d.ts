/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_FIREBASE_EMULATOR?: string; // test builds only: host running the Firebase emulators
  readonly VITE_AI_URL?: string; // shared AI server (worker/ai.js), set by CI
  readonly VITE_BUILD?: string;
  readonly VITE_VERSION?: string; // "v2.0.0" for tagged versions
}
