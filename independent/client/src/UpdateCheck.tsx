import { useCallback, useEffect, useRef, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";

/* Auto-update (2026-12-28).
   - Checks the Pump Power server's /api/update-manifest on launch, every
     6 hours and when the app comes back to the foreground.
   - Web/PWA: a newer version reloads the app automatically after a short
     countdown (the server already serves the new frontend), with Cancel.
   - Native desktop (Tauri): downloads + installs + relaunches through the
     Tauri updater plugin (signed GitHub Release, latest.json). Until the
     updater signing key + first signed release exist, the plugin check
     fails cleanly and the banner falls back to the manifest download link.
   - Android/iOS: the OS requires the user to confirm installs, so the
     banner opens the download/store link — never a fake silent install.
   - Muse Space build: no manifest meta tag / server URL is configured, so
     no check runs (the Space itself updates when a new build is published).
   Auto-install can be turned off in Install App -> Auto-update. */

export const APP_VERSION = "1.1.0";
const CHECK_MS = 6 * 60 * 60 * 1000;
const COUNTDOWN_S = 20;

interface UpdateManifest {
  version: string;
  notes?: string;
  mandatory?: boolean;
  downloads?: { windows?: string; macos?: string; android?: string; ios?: string; web?: string };
}

function manifestUrl(): string | null {
  if (typeof document === "undefined") return null;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="pp-update-manifest"]')?.content?.trim();
  const server = (window as { __PP_NATIVE_CONFIG__?: { serverUrl?: string } }).__PP_NATIVE_CONFIG__?.serverUrl
    || localStorage.getItem("pp-server-url") || "";
  if (server) return `${server.replace(/\/$/, "")}/api/update-manifest`;
  return meta || null;
}

const isNative = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const platform = (): "windows" | "macos" | "android" | "ios" | "web" => {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS/i.test(ua)) return "macos";
  return "web";
};

function isNewer(remote: string, local: string): boolean {
  const parse = (v: string) => v.replace(/^v/i, "").split("-")[0]?.split(".").map((n) => Number(n) || 0) ?? [];
  const a = parse(remote); const b = parse(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

export const autoUpdateEnabled = () => localStorage.getItem("pp-auto-update") !== "off";
export function setAutoUpdateEnabled(on: boolean) {
  localStorage.setItem("pp-auto-update", on ? "on" : "off");
}

/* Desktop silent install via the Tauri updater plugin, using the raw IPC
   bridge so no extra JS package is needed. Throws when the plugin/release
   is not available yet; the caller falls back to the download link. */
async function nativeDesktopUpdate(): Promise<boolean> {
  const internals = (window as {
    __TAURI_INTERNALS__?: {
      invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      transformCallback: (cb: (msg: unknown) => void) => number;
    };
  }).__TAURI_INTERNALS__;
  if (!internals) return false;
  const update = await internals.invoke("plugin:updater|check") as { rid?: number } | null;
  if (!update || typeof update.rid !== "number") return false;
  const onEvent = `__CHANNEL__:${internals.transformCallback(() => undefined)}`;
  await internals.invoke("plugin:updater|download_and_install", { rid: update.rid, onEvent });
  await internals.invoke("plugin:process|restart");
  return true;
}

export function UpdateBanner() {
  const [manifest, setManifest] = useState<UpdateManifest | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const cancelled = useRef(false);

  const check = useCallback(async () => {
    const url = manifestUrl();
    if (!url || !navigator.onLine) return;
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (!res.ok) return;
      const data = await res.json() as UpdateManifest;
      if (!data.version || !isNewer(data.version, APP_VERSION)) return;
      if (!data.mandatory && localStorage.getItem("pp-update-dismissed") === data.version) return;
      cancelled.current = false;
      setManifest(data);
      setCountdown(autoUpdateEnabled() || data.mandatory ? COUNTDOWN_S : null);
    } catch { /* offline / server unreachable: stay silent, retry next cycle */ }
  }, []);

  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), CHECK_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    const onManual = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pp-check-update", onManual);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pp-check-update", onManual);
    };
  }, [check]);

  const performUpdate = useCallback(async () => {
    if (!manifest) return;
    setCountdown(null);
    setError("");
    const plat = platform();
    if (isNative() && (plat === "windows" || plat === "macos")) {
      setBusy("Downloading update… the app will restart automatically.");
      try {
        if (await nativeDesktopUpdate()) return; // app relaunches
        throw new Error("updater release not available yet");
      } catch {
        setBusy("");
        const link = manifest.downloads?.[plat];
        if (link) { window.open(link, "_blank", "noopener"); setError("Auto-install release is not published yet — opened the installer download instead."); }
        else setError("Auto-install release is not published yet. The new version will install automatically once it is released.");
        return;
      }
    }
    if (isNative()) {
      const link = manifest.downloads?.[plat === "android" ? "android" : "ios"];
      if (link) { window.open(link, "_blank", "noopener"); setBusy(""); return; }
      setError(plat === "android"
        ? "New version is ready on the server. Android needs your confirmation to install — ask for the latest APK link."
        : "New version is ready. iOS updates install through TestFlight / the App Store.");
      return;
    }
    setBusy("Updating…");
    window.location.reload();
  }, [manifest]);

  useEffect(() => {
    if (countdown === null || !manifest) return;
    if (countdown <= 0) { if (!cancelled.current) void performUpdate(); return; }
    const t = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countdown, manifest, performUpdate]);

  if (!manifest) return null;
  const plat = platform();
  return (
    <div role="status" className="no-print mb-3 overflow-hidden rounded-2xl text-white shadow-sm"
      style={{ background: "linear-gradient(120deg,#0a1f44 40%,#065f46)" }}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="rounded-xl bg-emerald-400/20 p-2"><Download size={20} className="text-emerald-300" /></span>
        <div className="min-w-[200px] flex-1">
          <p className="font-bold">Pump Power v{manifest.version} available <span className="font-semibold text-emerald-200">(you have v{APP_VERSION})</span></p>
          <p className="text-sm text-blue-100">
            {busy || error || manifest.notes || "A newer version is ready."}
            {!busy && !error && countdown !== null && (
              <> Updating automatically in {countdown}s{isNative() && plat !== "android" && plat !== "ios" ? " — download, install and restart" : ""}.</>
            )}
          </p>
        </div>
        <button onClick={() => void performUpdate()} disabled={Boolean(busy)}
          className="flex items-center gap-1.5 rounded-full bg-emerald-400 px-4 py-2 text-sm font-extrabold text-emerald-950 disabled:opacity-60">
          <RefreshCw size={15} className={busy ? "animate-spin" : ""} /> Update now
        </button>
        {countdown !== null && !manifest.mandatory && (
          <button onClick={() => { cancelled.current = true; setCountdown(null); }}
            className="rounded-full bg-white/15 px-4 py-2 text-sm font-bold">Cancel auto-update</button>
        )}
        {!manifest.mandatory && (
          <button aria-label="Dismiss update reminder"
            onClick={() => { localStorage.setItem("pp-update-dismissed", manifest.version); setManifest(null); }}
            className="rounded-full bg-white/15 p-2"><X size={16} /></button>
        )}
      </div>
    </div>
  );
}

/* Toggle + manual check, shown on the Install App page. */
export function AutoUpdateSettings() {
  const [on, setOn] = useState(autoUpdateEnabled);
  const [checked, setChecked] = useState("");
  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--dim)]">
        Current version <b className="text-[var(--text)]">v{APP_VERSION}</b>. Pump Power checks for a new
        version on launch and every 6 hours. On the web it reloads into the new version automatically;
        on Windows/macOS it downloads, installs and restarts by itself once the signed update release is
        published; on Android/iOS the system asks you to confirm the install.
      </p>
      <label className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface2)] px-4 py-3">
        <span className="font-bold">Automatic updates</span>
        <input type="checkbox" checked={on} aria-label="Automatic updates"
          onChange={(e) => { setOn(e.target.checked); setAutoUpdateEnabled(e.target.checked); }}
          className="h-5 w-5 accent-emerald-600" />
      </label>
      <button
        onClick={() => { window.dispatchEvent(new Event("pp-check-update")); setChecked("Checking for updates… if a new version exists, a banner appears at the top."); }}
        className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold">
        <RefreshCw size={15} /> Check for updates now
      </button>
      {checked && <p className="text-sm font-semibold text-emerald-700">{checked}</p>}
    </div>
  );
}
