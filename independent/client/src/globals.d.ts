declare module "*.css";
declare module "*.zip" { const url: string; export default url; }

// Tauri plugin typings ship with the packages in the independent install;
// these fallbacks keep `tsc` green before `npm install` on a fresh clone.
declare module "@tauri-apps/plugin-store" {
  export function load(path: string, opts?: { autoSave?: boolean }): Promise<{
    get<T>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
  }>;
}
declare module "@tauri-apps/plugin-sql" {
  export default class Database {
    static load(path: string): Promise<Database>;
    execute(sql: string, params?: unknown[]): Promise<unknown>;
    select<T>(sql: string, params?: unknown[]): Promise<T>;
  }
}
declare module "@tauri-apps/plugin-notification" {
  export function isPermissionGranted(): Promise<boolean>;
  export function requestPermission(): Promise<string>;
  export function sendNotification(opts: { title: string; body: string }): void;
}
declare module "@tauri-apps/plugin-dialog" {
  export function save(opts?: { defaultPath?: string }): Promise<string | null>;
  export function open(opts?: { multiple?: boolean }): Promise<string | string[] | null>;
}
declare module "@tauri-apps/plugin-fs" {
  export function writeTextFile(path: string, contents: string): Promise<void>;
  export function readTextFile(path: string): Promise<string>;
}
declare module "*.jpg" { const url: string; export default url; }
