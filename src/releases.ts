// Releases and recent builds for the admin page, read from the public GitHub repository.
// No key is needed: the repository is public and the admin page asks at most a few times an hour.
const REPO = "adibend/trip-flights-app";
const API = `https://api.github.com/repos/${REPO}`;

export interface Release {
  version: string; // "2.0.1"
  build: number | null; // CI build number, when the notes or title carry it
  date: string; // ISO
  notes: string; // first lines of the release notes
  url: string; // GitHub page of the release
  apk: string; // direct APK download
}

export interface BuildRun {
  build: number; // CI run number = app build number
  title: string; // first line of the commit message
  status: "passed" | "failed" | "running" | "cancelled";
  release: boolean; // a "Release vX" commit or a v* tag
  date: string;
  minutes: number | null;
  url: string;
}

async function getJson(path: string): Promise<any> {
  const r = await fetch(`${API}${path}`, { headers: { Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error(r.status === 403 ? "GitHub limit reached for now, try again later" : `GitHub ${r.status}`);
  return r.json();
}

export async function fetchReleases(max = 8): Promise<Release[]> {
  const list = (await getJson(`/releases?per_page=20`)) as any[];
  return list
    .filter((r) => /^v\d/.test(r.tag_name))
    .slice(0, max)
    .map((r) => ({
      version: String(r.tag_name).replace(/^v/, ""),
      build: Number(/build (\d+)/.exec(`${r.name} ${r.body}`)?.[1]) || null,
      date: r.published_at ?? r.created_at,
      notes: String(r.body ?? "").split("\n").map((l: string) => l.trim()).filter(Boolean).slice(0, 4).join("\n"),
      url: r.html_url,
      apk: (r.assets ?? []).find((a: any) => a.name.endsWith(".apk"))?.browser_download_url ?? r.html_url,
    }));
}

export async function fetchRuns(max = 10): Promise<BuildRun[]> {
  const d = await getJson(`/actions/runs?per_page=${max}&event=push`);
  return (d.workflow_runs as any[]).map((r) => {
    const title = String(r.head_commit?.message ?? r.display_title ?? "").split("\n")[0];
    const status: BuildRun["status"] =
      r.status !== "completed" ? "running" : r.conclusion === "success" ? "passed" : r.conclusion === "cancelled" ? "cancelled" : "failed";
    const ms = Date.parse(r.updated_at) - Date.parse(r.run_started_at ?? r.created_at);
    return {
      build: r.run_number,
      title,
      status,
      release: /^Release v\d/.test(title) || String(r.head_branch ?? "").startsWith("v"),
      date: r.created_at,
      minutes: status === "running" || !(ms > 0) ? null : Math.round(ms / 60000),
      url: r.html_url,
    };
  });
}

export interface ReleaseLabels {
  title: string; // "Releases and builds"
  releases: string; // "Published versions"
  builds: string; // "Recent builds"
  build: string; // "build"
  download: string; // "APK"
  notes: string; // "Notes"
  passed: string; failed: string; running: string; cancelled: string;
  release: string; // "release"
  min: string; // "min"
  installed: string; // "On phones: {list}"
  none: string; // "Nothing yet."
  loading: string;
}

/** The admin "Releases and builds" card, shared by the app and the web admin page. */
export function releasesCard(
  data: { releases: Release[]; runs: BuildRun[]; error: string; loading: boolean },
  L: ReleaseLabels,
  esc: (s: unknown) => string,
  when: (iso: string) => string,
  phones: { name: string; build: number }[] = [],
): string {
  const buildOf = (r: Release) => r.build ?? data.runs.find((x) => x.status === "passed" && x.title.startsWith(`Release v${r.version}`))?.build ?? null;
  const byBuild = new Map<number, string>();
  for (const r of data.releases) { const b = buildOf(r); if (b) byBuild.set(b, r.version); }
  const onPhones = phones.length
    ? `<p class="muted small">${esc(L.installed.replace("{list}", phones.map((p) => `${p.name}: ${byBuild.get(p.build) ? `${byBuild.get(p.build)} (${L.build} ${p.build})` : `${L.build} ${p.build}`}`).join(" · ")))}</p>`
    : "";
  const rels = data.releases.length
    ? `<ul class="rel-list">${data.releases.map((r, i) => {
        const b = buildOf(r);
        return `<li><div><b>${esc(r.version)}</b>${b ? ` <span class="muted small">${L.build} ${b}</span>` : ""}${i === 0 ? ` <span class="chip active">latest</span>` : ""}
          <span class="muted small"> · ${when(r.date)}</span></div>
          ${r.notes ? `<p class="muted small rel-notes">${esc(r.notes)}</p>` : ""}
          <div class="form-actions wrap"><a class="link" href="${esc(r.apk)}" target="_blank" rel="noopener">${L.download}</a><a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">${L.notes}</a></div></li>`;
      }).join("")}</ul>`
    : `<p class="muted small">${L.none}</p>`;
  const runs = data.runs.length
    ? `<ul class="run-list">${data.runs.map((r) => `<li class="run-${r.status}"><a href="${esc(r.url)}" target="_blank" rel="noopener">
        <span class="run-dot" aria-hidden="true"></span><b>${L.build} ${r.build}</b> ${L[r.status]}${r.release ? ` · <b>${L.release}</b>` : ""}
        <span class="muted small"> · ${when(r.date)}${r.minutes != null ? ` · ${r.minutes} ${L.min}` : ""}</span><br><span class="small">${esc(r.title)}</span></a></li>`).join("")}</ul>`
    : `<p class="muted small">${L.none}</p>`;
  return `<section class="card admin" id="sec-releases">
    <h2>${L.title}</h2>
    ${data.loading ? `<p class="muted small">${L.loading}</p>` : ""}${data.error ? `<p class="error small">${esc(data.error)}</p>` : ""}
    ${onPhones}
    <h3>${L.releases}</h3>${rels}
    <h3>${L.builds}</h3>${runs}
  </section>`;
}

export const RELEASE_LABELS_EN: ReleaseLabels = {
  title: "Releases and builds", releases: "Published versions", builds: "Recent builds", build: "build", download: "Download APK", notes: "Release notes",
  passed: "passed", failed: "failed", running: "running…", cancelled: "cancelled", release: "release", min: "min",
  installed: "On phones now: {list}", none: "Nothing yet.", loading: "Loading from GitHub…",
};
export const RELEASE_LABELS_HE: ReleaseLabels = {
  title: "גרסאות ובניות", releases: "גרסאות שפורסמו", builds: "בניות אחרונות", build: "בנייה", download: "הורדת APK", notes: "מה חדש",
  passed: "עברה", failed: "נכשלה", running: "רצה…", cancelled: "בוטלה", release: "גרסה", min: "דק׳",
  installed: "בטלפונים עכשיו: {list}", none: "עדיין אין.", loading: "טוען מ-GitHub…",
};
