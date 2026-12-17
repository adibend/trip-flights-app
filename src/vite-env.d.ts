/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_AI_URL?: string; // shared AI server (worker/ai.js), set by CI
  readonly VITE_BUILD?: string;
}
