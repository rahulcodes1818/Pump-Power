// Pump Power independent backend — Node.js + Express + SQLite (Drizzle).
// REST surface:
//   GET  /api/health
//   GET  /api/update-manifest          (auto-update check, public)
//   POST /api/actions/:name            (typed action contract, zod-validated)
//   POST /api/workflows/:module        { tool, input, sessionToken, adminToken }
//   POST /api/export/:format           xlsx | docx | pptx | pdf | csv
//   GET  /api/blobs/:key?exp&sig       HMAC-signed document download
// Everything else serves the built React client (client/dist) when present.
import express, { type Request, type Response, type NextFunction } from "express";
import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Actions } from "./actions.ts";
import { openDatabase, type DbHandle } from "./db.ts";
import { FileBlobStore } from "./blobs.ts";
import type { Ctx } from "./runtime.ts";
import { findWorkflow, WORKFLOWS } from "../../shared/workflows.ts";
import { toCsv, toDocx, toPdf, toPptx, toXlsx, type ExportRecord } from "./office.ts";

export interface AppOptions {
  dbPath: string;
  dataDir: string;
  setupToken?: string;
  blobSecret?: string;
  corsOrigin?: string;
  clientDist?: string;
}

const LOGIN_ACTIONS = new Set(["loginAccount", "verifyAdmin", "registerAccount", "setupAdmin", "resetPasswordWithRecovery"]);

export function createApp(opts: AppOptions): { app: express.Express; handle: DbHandle; blobs: FileBlobStore } {
  const handle = openDatabase(opts.dbPath);
  const blobs = new FileBlobStore(opts.dataDir, opts.blobSecret);
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https: ipc: http://ipc.localhost");
    if (opts.corsOrigin) {
      res.setHeader("Access-Control-Allow-Origin", opts.corsOrigin);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-PP-Setup-Token, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      if (req.method === "OPTIONS") { res.status(204).end(); return; }
    }
    next();
  });
  app.use(express.json({ limit: "16mb" }));

  // Simple per-IP rate limit on credential endpoints.
  const attempts = new Map<string, { count: number; resetAt: number }>();
  const rateLimited = (req: Request): boolean => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const cur = attempts.get(key);
    if (!cur || cur.resetAt < now) { attempts.set(key, { count: 1, resetAt: now + 60_000 }); return false; }
    cur.count += 1;
    return cur.count > 30;
  };

  const isSetupRequest = (req: Request): boolean => {
    if (!opts.setupToken) return false;
    const given = req.header("x-pp-setup-token") ?? "";
    const a = Buffer.from(given), b = Buffer.from(opts.setupToken);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const makeCtx = (req: Request): Ctx => ({
    db: () => handle.db as never,
    blobs,
    viewer: { isOwner: isSetupRequest(req), source: "independent" },
    invalidateQueries: () => undefined,
  });

  const fail = (res: Response, e: unknown) => {
    const message = e instanceof Error ? e.message : "Server error";
    const status = /login required|not authorized|cannot|denied|blocked|restricted/i.test(message) ? 403 : 400;
    res.status(status).json({ error: message });
  };

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true, app: "Pump Power", version: "1.1.0-independent",
      station: "ANANT FUEL CENTRE", stationId: "232702",
      dispenser: "GVR SIDSMU2T11C2M00 (2 nozzles)",
      orpak: "7.56.6.3.1001292 (DB 1347, Phase 7 Retail)",
      atg: "available",
      integrations: { orpak: "NOT CONNECTED", razorpay: "NOT CONNECTED", tally: "NOT CONNECTED", atg: "NOT CONNECTED" },
      modules: 60, tools: WORKFLOWS.length,
    });
  });

  // Auto-update manifest: clients compare `version` with their bundled
  // APP_VERSION. Set UPDATE_VERSION (+ optional notes/download URLs) in the
  // server environment when releasing; defaults to this server's version so
  // web clients reload into the freshly deployed frontend automatically.
  app.get("/api/update-manifest", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      version: process.env.UPDATE_VERSION || "1.1.0",
      notes: process.env.UPDATE_NOTES || "Emerald futuristic nozzle with animated glow, auto-update.",
      mandatory: process.env.UPDATE_MANDATORY === "true",
      downloads: {
        windows: process.env.UPDATE_DOWNLOAD_WINDOWS || "",
        macos: process.env.UPDATE_DOWNLOAD_MACOS || "",
        android: process.env.UPDATE_DOWNLOAD_ANDROID || "",
        ios: process.env.UPDATE_DOWNLOAD_IOS || "",
      },
    });
  });

  app.post("/api/actions/:name", async (req, res) => {
    const name = req.params["name"] ?? "";
    const action = (Actions as Record<string, import("./runtime.ts").ActionDef | undefined>)[name];
    if (!action) { res.status(404).json({ error: `Unknown action: ${name}` }); return; }
    if (LOGIN_ACTIONS.has(name) && rateLimited(req)) {
      res.status(429).json({ error: "Too many login attempts. Wait one minute and try again." });
      return;
    }
    try {
      const args = action.request.parse(req.body ?? {});
      const result = await action.handler(makeCtx(req), args);
      res.json(action.response.parse(result));
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/api/workflows/:module", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { tool?: string; input?: Record<string, string>; sessionToken?: string; adminToken?: string };
      const workflow = findWorkflow(req.params["module"] ?? "", body.tool ?? "");
      if (!workflow) { res.status(404).json({ error: "Unknown module/tool workflow." }); return; }
      const ctx = makeCtx(req);
      const first = await Actions.getState.handler(ctx, {
        sessionToken: body.sessionToken, adminToken: body.adminToken, cursor: 0, pageSize: 1000,
      });
      if (!first.role) { res.status(403).json({ error: "Login required: log in to run this workflow." }); return; }
      // Correct business totals need every authorized record (not just the
      // first page) from one environment only: demo/simulator records never
      // mix into production workflow calculations, and vice versa.
      const environment = first.developer || first.settings["demo"] === "on" ? "demo" as const : "production" as const;
      const records: typeof first.records = [];
      let cursor: number | null = 0;
      let state = first;
      while (cursor !== null) {
        state = await Actions.getState.handler(ctx, {
          sessionToken: body.sessionToken, adminToken: body.adminToken,
          cursor, pageSize: 1000, environment,
        });
        records.push(...state.records);
        cursor = state.nextCursor;
      }
      if (!state.readPermissions.includes(workflow.module)) {
        res.status(403).json({ error: `Role ${state.role} cannot access module ${workflow.module}.` });
        return;
      }
      const input: Record<string, string> = {};
      for (const field of workflow.fields) {
        const value = String(body.input?.[field.key] ?? "").trim();
        if (field.required && !value) throw new Error(`"${field.label}" is required for ${workflow.tool}.`);
        if (field.type === "number" && value && !Number.isFinite(Number(value))) {
          throw new Error(`"${field.label}" must be a number.`);
        }
        input[field.key] = value;
      }
      const result = workflow.run(input, records);
      let savedId = 0;
      // System-managed modules (users/audit) refuse direct record saves;
      // their workflows still compute and return the result.
      if (state.writePermissions.includes(workflow.module) &&
          !["users", "audit", "synclog", "nozzlestatus"].includes(workflow.module)) {
        const saved = await Actions.saveRecord.handler(ctx, {
          sessionToken: body.sessionToken, adminToken: body.adminToken,
          module: workflow.module, title: result.title.slice(0, 200),
          date: new Date().toISOString().slice(0, 10),
          amount: result.amount, qty: result.qty, status: result.status,
          party: String(result.data["party"] ?? result.data["supplier"] ?? result.data["employee"] ?? ""),
          product: String(result.data["product"] ?? ""),
          data: { ...result.data, tool: workflow.tool, engine: workflow.engine, summary: result.summary.slice(0, 500) },
          idempotencyKey: `workflow:${workflow.module}:${workflow.tool}:${Date.now()}`,
        });
        savedId = saved.id;
      }
      res.json({ ok: true, engine: workflow.engine, ...result, savedId });
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/api/export/:format", async (req, res) => {
    try {
      const format = req.params["format"] ?? "";
      const body = (req.body ?? {}) as { sessionToken?: string; adminToken?: string; module?: string };
      const ctx = makeCtx(req);
      const records: ExportRecord[] = [];
      let cursor = 0;
      for (;;) {
        const page = await Actions.listRecords.handler(ctx, {
          sessionToken: body.sessionToken, adminToken: body.adminToken,
          cursor, pageSize: 1000, module: body.module || undefined,
        });
        records.push(...page.records);
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      const state = await Actions.getState.handler(ctx, {
        sessionToken: body.sessionToken, adminToken: body.adminToken, cursor: 0, pageSize: 1,
      });
      const title = state.settings["pumpName"] || "Pump Power";
      const stamp = new Date().toISOString().slice(0, 10);
      const send = (buf: Buffer, type: string, ext: string) => {
        res.setHeader("Content-Type", type);
        res.setHeader("Content-Disposition", `attachment; filename="pumppower-report-${stamp}.${ext}"`);
        res.send(buf);
      };
      if (format === "xlsx") send(toXlsx(records, title), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx");
      else if (format === "docx") send(await toDocx(records, title), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx");
      else if (format === "pptx") send(toPptx(records, title), "application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx");
      else if (format === "pdf") send(await toPdf(records, title), "application/pdf", "pdf");
      else if (format === "csv") send(toCsv(records), "text/csv;charset=utf-8", "csv");
      else res.status(404).json({ error: `Unknown export format: ${format}. Use xlsx, docx, pptx, pdf or csv.` });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/blobs/:key", async (req, res) => {
    const key = decodeURIComponent(req.params["key"] ?? "");
    const exp = Number(req.query["exp"] ?? 0);
    const sig = String(req.query["sig"] ?? "");
    if (!blobs.verify(key, exp, sig)) { res.status(403).json({ error: "Document link expired or invalid. Open the document again from Pump Power." }); return; }
    const head = await blobs.head(key);
    if (!head) { res.status(404).json({ error: "Document not found." }); return; }
    res.setHeader("Content-Type", head.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${key.split("/").pop() ?? "document"}"`);
    res.send(blobs.read(key));
  });

  // Static client (production build) with SPA fallback.
  const here = dirname(fileURLToPath(import.meta.url));
  const distCandidates = [
    opts.clientDist,
    join(here, "..", "..", "client", "dist"),
    join(here, "..", "..", "..", "client", "dist"),
    join(process.cwd(), "client", "dist"),
  ].filter((p): p is string => Boolean(p));
  const dist = distCandidates.find((p) => existsSync(join(p, "index.html")));
  if (dist) {
    app.use(express.static(dist));
    app.use((req, res, next) => {
      if (req.method === "GET" && !req.path.startsWith("/api/")) res.sendFile(join(dist, "index.html"));
      else next();
    });
  } else {
    app.get("/", (_req, res) => {
      res.type("html").send(`<!doctype html><title>Pump Power API</title>
        <h1>Pump Power backend is running</h1>
        <p>API health: <a href="/api/health">/api/health</a></p>
        <p>Frontend build not found yet — run <code>npm run build:client</code>, or use <code>npm run dev:client</code> for development.</p>`);
    });
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError) { res.status(400).json({ error: "Invalid JSON body." }); return; }
    res.status(500).json({ error: "Server error. Check the backend console log." });
    console.error(err);
  });

  return { app, handle, blobs };
}
