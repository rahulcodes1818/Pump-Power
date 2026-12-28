// Independent action runtime — replaces @hatch/space-sdk.
// The business-logic handlers in actions.ts keep the same contract
// (defineAction({ description, request, response, handler(ctx, args) }))
// but run on plain Node.js + Express + SQLite. No Muse package is used.
import { z } from "zod";
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";

export { z };

export interface BlobStore {
  put(key: string, bytes: Uint8Array, opts?: { contentType?: string }): Promise<void>;
  getUrl(key: string): Promise<string>;
  head(key: string): Promise<{ contentType: string; size: number } | null>;
  delete(key: string): Promise<void>;
}

export interface Viewer {
  /** True only when the request carries the server SETUP_TOKEN (first-time
   *  Owner/Admin provisioning). Never true for normal client logins. */
  isOwner: boolean;
  source?: string;
  role?: string;
}

export interface Ctx {
  db<T extends Record<string, unknown>>(): SqliteRemoteDatabase<T>;
  blobs: BlobStore;
  viewer: Viewer | null;
  invalidateQueries(): void;
}

export interface ActionDef<R extends z.ZodTypeAny = z.ZodTypeAny, S extends z.ZodTypeAny = z.ZodTypeAny> {
  description: string;
  request: R;
  response: S;
  handler: (ctx: Ctx, args: z.infer<R>) => Promise<z.infer<S>>;
}

export function defineAction<R extends z.ZodTypeAny, S extends z.ZodTypeAny>(def: ActionDef<R, S>): ActionDef<R, S> {
  return def;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ActionsModule = Record<string, ActionDef<any, any>>;
