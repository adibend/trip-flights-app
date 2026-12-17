import { CapacitorHttp } from "@capacitor/core";
import { isNative } from "./http";

/** Build number baked in by CI (GITHUB_RUN_NUMBER); "0" for local builds. */
export const BUILD = Number(import.meta.env.VITE_BUILD ?? 0);
/** "2.0.0" for published versions, "dev" for test builds. */
export const VERSION = (import.meta.env.VITE_VERSION ?? "dev").replace(/^v/, "");
export const REPO = "adibend/trip-flights-app";
// Downloads come from the app's own Cloudflare server (works with a private repo);
// local builds without it fall back to the GitHub release.
const DL = import.meta.env.VITE_AI_URL || `https://github.com/${REPO}/releases/latest/download`;
export const APK_URL = `${DL}/trip-flights.apk`;
const VERSION_URL = `${DL}/version.json`;

export interface UpdateInfo {
  build: number;
  version: string;
  apkUrl: string;
}

/** Asks the download server whether a newer APK exists. */
export async function checkForUpdate(current = BUILD): Promise<UpdateInfo | null> {
  if (!isNative() || !current) return null;
  try {
    const r = await CapacitorHttp.get({ url: VERSION_URL, headers: { Accept: "application/json" } });
    const data = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    return isNewer(data, current) ? { build: Number(data.build), version: String(data.version ?? data.build), apkUrl: APK_URL } : null;
  } catch {
    return null; // offline or no release yet
  }
}

export const isNewer = (data: unknown, current: number) =>
  !!data && typeof data === "object" && Number((data as { build?: unknown }).build) > current;
