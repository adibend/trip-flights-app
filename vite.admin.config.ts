import { defineConfig } from "vitest/config";

// The web admin page, served by the app's Cloudflare server at /admin/ (home-IP locked there).
export default defineConfig({
  root: "admin",
  base: "/admin/",
  build: { outDir: "../dist-admin", emptyOutDir: true },
});
