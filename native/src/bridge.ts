// Native bridge: real OS integration when running inside the Tauri shell,
// graceful web fallback otherwise (same code path the frozen web app uses).
// Imported only by the native branch build; the frozen web bundle is
// untouched.

export const isNative = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Save an export/backup file through the native save dialog. */
export async function saveFileNative(filename: string, contents: string): Promise<boolean> {
  if (!isNative()) return false;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const { writeTextFile } = await import("@tauri-apps/plugin-fs");
  const path = await save({ defaultPath: filename });
  if (!path) return false;
  await writeTextFile(path, contents);
  return true;
}

/** Open an import/backup file through the native open dialog. */
export async function openFileNative(): Promise<{ name: string; text: string } | null> {
  if (!isNative()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { readTextFile } = await import("@tauri-apps/plugin-fs");
  const picked = await open({ multiple: false });
  if (!picked || typeof picked !== "string") return null;
  return { name: picked.split(/[\\/]/).pop() ?? picked, text: await readTextFile(picked) };
}

/** OS notification (low stock, sync done, backup due). */
export async function notifyNative(title: string, body: string): Promise<boolean> {
  if (!isNative()) return false;
  const n = await import("@tauri-apps/plugin-notification");
  let granted = await n.isPermissionGranted();
  if (!granted) granted = (await n.requestPermission()) === "granted";
  if (!granted) return false;
  n.sendNotification({ title, body });
  return true;
}

/** Print via the OS print dialog (A4 reports; thermal via system printer). */
export function printNative(): void {
  window.print();
}

/** Persistent server URL + session token (app-private store, not web storage). */
export async function secureStore() {
  const { load } = await import("@tauri-apps/plugin-store");
  return load("pump-power-settings.json", { autoSave: true });
}
