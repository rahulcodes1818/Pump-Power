import { defineAction, z, type ActionsModule, type Ctx } from "./runtime.ts";
import { toPaise, toMilli, paiseToRupees, milliToLitres } from "./money.ts";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema.ts";
import { SOURCE_FILE_COUNT, SOURCE_ZIP_BASE64, SOURCE_ZIP_BYTES, SOURCE_ZIP_NAME, SOURCE_ZIP_SHA256 } from "./sourceData.ts";

type Row = typeof schema.records.$inferSelect;
type Env = "production" | "simulator" | "demo";
type DataMap = Record<string, string | number>;
type Actor = {
  kind: "space-owner" | "admin" | "account"; user: string; role: string; branchId: string;
  // Temporary developer/staging account: Owner-level module permissions, but
  // hard-locked server-side to the demo/simulator environments. It can never
  // read or write client production records, provision accounts, rotate the
  // gateway token or change station/integration settings. Provisioned only
  // by the Space owner / separate Admin (never by the client Owner account),
  // expires automatically, and can be revoked by Space owner/Admin/client
  // Owner before production delivery.
  developer?: boolean; expiresAt?: string;
};

const recordOut = z.object({
  id: z.number(), module: z.string(), title: z.string(), date: z.string(),
  amount: z.number(), qty: z.number(), status: z.string(), party: z.string(),
  product: z.string(), data: z.record(z.string(), z.union([z.string(), z.number()])),
  environment: z.string(), branch_id: z.string(), version: z.number(),
  updated_at: z.string(),
});
const serviceOut = z.object({
  id: z.string(), name: z.string(),
  state: z.enum(["NOT CONFIGURED", "NOT CONNECTED", "CONNECTING", "AUTHENTICATION FAILED", "CONNECTED", "DEGRADED", "OFFLINE"]),
  live: z.boolean(), source: z.string(), detail: z.string(),
  lastHeartbeatAt: z.string(), lastSyncAt: z.string(), lastError: z.string(),
});
const recordIn = z.object({
  adminToken: z.string().optional(),
  sessionToken: z.string().optional(),
  id: z.number().int().positive().optional(),
  version: z.number().int().positive().optional(),
  environment: z.enum(["production", "simulator", "demo"]).optional(),
  branchId: z.string().trim().min(1).max(60).optional(),
  idempotencyKey: z.string().trim().min(4).max(200).optional(),
  originalId: z.number().int().positive().optional(),
  module: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(200),
  date: z.string().max(20).default(""),
  amount: z.number().finite().default(0),
  qty: z.number().finite().default(0),
  status: z.string().max(60).default(""),
  party: z.string().max(160).default(""),
  product: z.string().max(80).default(""),
  data: z.record(z.string(), z.union([z.string().max(20000), z.number().finite()])).default({}),
});

// Client-confirmed station/automation profile (client-supplied 2026-12-28,
// screenshot-verified). Configuration defaults only; they do NOT imply a live
// Orpak connection.
const CONFIRMED_PROFILE: Record<string, string> = {
  oilCompany: "IndianOil (IOCL)",
  stationName: "ANANT FUEL CENTRE",
  stationId: "232702",
  hwDispenserMake: "Gilbarco Veeder-Root (GVR)",
  hwDispenserModel: "SIDSMU2T11C2M00",
  hwNozzleCount: "2",
  hwAutomation: "Orpak",
  orpakVersion: "7.56.6.3.1001292",
  orpakDbId: "1347",
  orpakPhase: "7 Retail",
  atgAvailable: "available",
  monitoringPortal: "IOCL Vishleshan",
  hardwareVendor: "IndianOil (IOCL) ANANT FUEL CENTRE (Station ID 232702): GVR dispenser SIDSMU2T11C2M00, 2 nozzles, Orpak 7.56.6.3.1001292 (DB 1347, Phase 7 Retail), ATG available, IOCL Vishleshan portal — authorized read-only integration only, NOT CONNECTED until vendor authorization/API access granted",
};

const ALL_MODULES = [
  "dashboard","branch","products","shift","meter","sales","dispenser","tank","dip","intake","tanker","stockrecon","ordering","supplier",
  "cash","cashtally","upi","digital","bank","creditcustomers","creditslips","statement","outstanding","creditlimit",
  "expenses","pettycash","purchase","accounting","tax","profitloss","closing","dailyreport","analytics","advancedanalytics",
  "shop","lubricants","pos","barcode","retailpurchase","staff","attendance","payroll","scheduling",
  "machines","power","safety","cleanliness","incidents","licenses","inspections","documents","import","export","printing","backup","sync","users","audit","notifications","search",
  "devices","synclog","nozzlestatus","tallyqueue","tallyexports",
];
const READ: Record<string, string[] | "all"> = {
  "Owner": "all",
  "Branch Manager": ALL_MODULES.filter((m) => !["users", "backup"].includes(m)),
  "Accountant": ["dashboard","products","meter","sales","supplier","cash","cashtally","upi","digital","bank","creditcustomers","creditslips","statement","outstanding","creditlimit","expenses","pettycash","purchase","accounting","tax","profitloss","closing","dailyreport","analytics","advancedanalytics","pos","licenses","documents","export","printing","sync","notifications","search","devices","synclog","tallyqueue","tallyexports"],
  "Cashier": ["dashboard","products","shift","sales","cash","cashtally","upi","digital","creditcustomers","creditslips","statement","outstanding","expenses","pettycash","pos","shop","lubricants","barcode","printing","notifications","search"],
  "Fuel Operator": ["dashboard","products","shift","meter","sales","dispenser","tank","dip","stockrecon","cashtally","creditslips","expenses","attendance","machines","power","safety","cleanliness","incidents","notifications","search","devices","synclog","nozzlestatus"],
  "Inventory Manager": ["dashboard","products","dispenser","tank","dip","intake","tanker","stockrecon","ordering","supplier","shop","lubricants","barcode","retailpurchase","sales","documents","printing","notifications","search","devices","synclog","nozzlestatus"],
  "HR Manager": ["dashboard","shift","staff","attendance","payroll","scheduling","documents","printing","notifications","search"],
  "Auditor": ALL_MODULES.filter((m) => !["users", "backup"].includes(m)),
};
const WRITE: Record<string, string[]> = {
  "Owner": ALL_MODULES.filter((m) => !["audit", "synclog", "nozzlestatus"].includes(m)),
  "Branch Manager": ALL_MODULES.filter((m) => !["users", "backup", "audit", "synclog", "nozzlestatus", "devices"].includes(m)),
  "Accountant": ["cash","cashtally","upi","digital","bank","creditcustomers","creditslips","statement","outstanding","creditlimit","expenses","pettycash","purchase","accounting","tax","profitloss","closing","dailyreport","documents","export","tallyqueue","tallyexports"],
  "Cashier": ["cash","cashtally","upi","digital","creditslips","expenses","pettycash","pos"],
  "Fuel Operator": ["shift","meter","dip","cashtally","creditslips","expenses","attendance","machines","power","safety","cleanliness","incidents","notifications"],
  "Inventory Manager": ["products","tank","dip","intake","tanker","stockrecon","ordering","supplier","shop","lubricants","barcode","retailpurchase","documents","notifications"],
  "HR Manager": ["shift","staff","attendance","payroll","scheduling","documents","notifications"],
  "Auditor": [],
};
const FINALIZED_MODULES = new Set(["sales","intake","meter","cash","upi","digital","bank","creditslips","expenses","pettycash","purchase","accounting","payroll","closing","tallyqueue","pos"]);
const FINALIZED_STATUSES = new Set(["completed","paid","settled","matched","posted","closed","synced","tallied","deposited","received","filed","approved"]);
const isFinalized = (r: Row) => r.environment === "production" && FINALIZED_MODULES.has(r.module) && FINALIZED_STATUSES.has(r.status.trim().toLowerCase());

function parseData(r: Row): DataMap {
  try { return JSON.parse(r.data) as DataMap; } catch { return {}; }
}
function toOut(r: Row): z.infer<typeof recordOut> {
  return {
    id: r.id, module: r.module, title: r.title, date: r.date, amount: r.amountPaise ? paiseToRupees(r.amountPaise) : r.amount, qty: r.qtyMilli ? milliToLitres(r.qtyMilli) : r.qty,
    status: r.status, party: r.party, product: r.product, data: parseData(r),
    environment: r.environment, branch_id: r.branchId, version: r.version,
    updated_at: r.updatedAt.toISOString(),
  };
}
function externalIdOf(module: string, data: DataMap): string {
  const key = module === "upi" ? "ref" : module === "bank" ? "settlementId" : module === "tallyqueue" ? "guid" : module === "devices" ? "code" : "externalId";
  return String(data[key] ?? "").trim();
}
function externalKey(env: Env, branchId: string, module: string, data: DataMap): string | null {
  const ext = externalIdOf(module, data);
  return ext ? `${env}|${branchId}|${module}|${ext}` : null;
}
function recordValues(input: {
  module: string; title: string; date?: string; amount?: number; qty?: number; status?: string;
  party?: string; product?: string; data?: DataMap; environment?: Env; branchId?: string;
  idempotencyKey?: string | null; mutationId?: string;
}) {
  const env = input.environment ?? "production";
  const branchId = input.branchId ?? "main";
  const data = input.data ?? {};
  return {
    module: input.module, title: input.title.slice(0, 200), date: input.date ?? "",
    amount: input.amount ?? 0, qty: input.qty ?? 0, amountPaise: toPaise(input.amount ?? 0), qtyMilli: toMilli(input.qty ?? 0), status: input.status ?? "",
    party: input.party ?? "", product: input.product ?? "", data: JSON.stringify(data),
    environment: env, branchId, externalKey: externalKey(env, branchId, input.module, data),
    idempotencyKey: input.idempotencyKey ?? null, version: 1,
    lastMutationId: input.mutationId ?? randomHex(16), updatedAt: new Date(),
  };
}
function auditValues(action: string, detail: string, actor: string, env: Env = "production", branchId = "main") {
  return recordValues({
    module: "audit", title: `${action}: ${detail}`.slice(0, 200),
    date: new Date().toISOString().slice(0, 10), status: "Logged",
    data: { action, detail: detail.slice(0, 500), actor, simulated: env === "simulator" ? 1 : 0 },
    environment: env, branchId,
  });
}
async function audit(ctx: Ctx, action: string, detail: string, actor = "system", env: Env = "production", branchId = "main") {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.records).values(auditValues(action, detail, actor, env, branchId));
}
async function runBatch(ctx: Ctx, statements: BatchItem<"sqlite">[]) {
  const db = ctx.db<typeof schema>();
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}
function versionInsertSql(recordId: number, mutationId: string, action: string, actor: string) {
  const now = Date.now();
  return sql`INSERT INTO record_versions (record_id, version, action, actor, snapshot, created_at)
    SELECT id, version, ${action}, ${actor},
      json_object('id', id, 'module', module, 'title', title, 'date', date, 'amount', amount, 'qty', qty,
        'status', status, 'party', party, 'product', product, 'data', data, 'environment', environment,
        'branch_id', branch_id, 'version', version, 'deleted_at', deleted_at),
      ${now}
    FROM records WHERE id = ${recordId} AND last_mutation_id = ${mutationId}`;
}
function conditionalAuditSql(recordId: number, mutationId: string, action: string, detail: string, actor: string, env: Env, branchId: string) {
  const now = Date.now();
  const title = `${action}: ${detail}`.slice(0, 200);
  const data = JSON.stringify({ action, detail: detail.slice(0, 500), actor, simulated: env === "simulator" ? 1 : 0 });
  return sql`INSERT INTO records
      (module, title, date, amount, qty, status, party, product, data, environment, branch_id,
       external_key, idempotency_key, version, last_mutation_id, deleted_at, created_at, updated_at)
    SELECT 'audit', ${title}, ${new Date().toISOString().slice(0, 10)}, 0, 0, 'Logged', '', '', ${data},
      ${env}, ${branchId}, NULL, NULL, 1, ${randomHex(16)}, NULL, ${now}, ${now}
    WHERE EXISTS (SELECT 1 FROM records WHERE id = ${recordId} AND last_mutation_id = ${mutationId})`;
}

async function loadSettings(ctx: Ctx): Promise<Map<string, string>> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings);
  return new Map(rows.map((r) => [r.key, r.value]));
}
async function setSetting(ctx: Ctx, key: string, value: string) {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.settings).values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}
// Notification read state is per login and per environment (demo/production
// never share it). Keys identify one notification (a live-alert condition or
// a stored notification record); opening Notifications stores the keys the
// user has seen, so the bell badge counts only unseen keys and a genuinely
// new notification (new key) raises the count again.
function notificationSeenKey(actor: Actor, env: "demo" | "production"): string {
  return `notifSeen:${env}:${actor.kind}:${actor.user.toLowerCase()}`;
}
function parseNotificationSeen(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch { return []; }
}
// ---- Temporary developer/staging access ----
interface StoredAccount {
  username?: string; name?: string; role?: string; branchId?: string; active?: boolean;
  developer?: boolean; accountType?: string; expiresAt?: string; createdAt?: string;
  createdBy?: string; revokedAt?: string; revokedBy?: string;
  salt?: string; hash?: string; recoveryHash?: string;
}
function parseAccount(raw: string | undefined): StoredAccount | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as StoredAccount; } catch { return null; }
}
function isDeveloperAccount(a: StoredAccount | null): boolean {
  return Boolean(a && (a.developer === true || a.accountType === "developer-staging"));
}
function accountExpired(a: StoredAccount | null): boolean {
  return Boolean(a?.expiresAt && new Date(a.expiresAt).getTime() <= Date.now());
}
// Client Owner/employee accounts only — a developer staging account must not
// count as "the pump already has an owner" for first-Owner provisioning.
function clientAccountCount(sets: Map<string, string>): number {
  let n = 0;
  for (const [k, v] of sets) {
    if (k.startsWith("adminAccount:") && !isDeveloperAccount(parseAccount(v))) n++;
  }
  return n;
}
function displayRole(actor: Actor): string {
  return actor.developer ? "Developer (Staging)" : actor.role;
}
function assertStagingOnly(actor: Actor, env: Env) {
  if (actor.developer && env === "production") {
    throw new Error("Developer staging access is locked to the demo/simulator environment — client production data is not accessible with this account.");
  }
}
function assertNotDeveloper(actor: Actor, what: string) {
  if (actor.developer) {
    throw new Error(`Developer staging account cannot ${what}. This stays with the client Owner/Admin so temporary access cannot weaken production security.`);
  }
}
function canAccess(role: string, module: string, mode: "read" | "write"): boolean {
  if (role === "Owner") return mode === "read" || (WRITE["Owner"] ?? []).includes(module);
  if (mode === "read") {
    const allowed = READ[role] ?? [];
    return allowed === "all" || allowed.includes(module);
  }
  return (WRITE[role] ?? []).includes(module);
}
function readableModules(role: string): string[] {
  const allowed = READ[role] ?? [];
  return allowed === "all" ? ALL_MODULES : allowed;
}
async function resolveActor(ctx: Ctx, sessionToken?: string, adminToken?: string): Promise<Actor | null> {
  const sets = await loadSettings(ctx);
  const tokens = [...new Set([sessionToken, adminToken].filter((t): t is string => Boolean(t)))];
  const adminHash = sets.get("adminTokenHash") ?? "";
  const adminExpiry = sets.get("adminTokenExpiry") ?? "";
  for (const token of tokens) {
    if (adminHash && (await sha256(token)) === adminHash && (!adminExpiry || new Date(adminExpiry).getTime() > Date.now())) {
      return { kind: "admin", user: sets.get("adminId") ?? "admin", role: "Owner", branchId: "all" };
    }
  }
  for (const token of tokens) {
    const sess = sets.get(`adminSession:${await sha256(token)}`);
    if (!sess) continue;
    const [user = "", , expiry = ""] = sess.split("|");
    if (!user || (expiry && new Date(expiry).getTime() < Date.now())) continue;
    const acct = parseAccount(sets.get(`adminAccount:${user.toLowerCase()}`));
    if (!acct) continue;
    // Revoked or expired temporary developer access dies immediately, even
    // if a session token was issued earlier.
    if (acct.active === false || !acct.role || accountExpired(acct)) continue;
    const developer = isDeveloperAccount(acct);
    return {
      kind: "account", user: acct.username ?? user, role: acct.role,
      branchId: acct.role === "Owner" ? "all" : (acct.branchId || "main"),
      developer, expiresAt: developer ? (acct.expiresAt ?? "") : "",
    };
  }
  if (ctx.viewer?.isOwner) return { kind: "space-owner", user: "Space owner", role: "Owner", branchId: "all" };
  return null;
}
async function requireActor(
  ctx: Ctx, sessionToken?: string, adminToken?: string,
  opts: { module?: string; write?: boolean; delete?: boolean; roles?: string[] } = {},
): Promise<Actor> {
  assertCanWrite(ctx);
  const actor = await resolveActor(ctx, sessionToken, adminToken);
  if (!actor) throw new Error("Login required: this pump is protected by owner/employee accounts. Log in to continue.");
  if (opts.roles && !opts.roles.includes(actor.role)) {
    throw new Error(`Role ${actor.role} is not authorized for this operation. Required: ${opts.roles.join(" / ")}.`);
  }
  if (opts.module) {
    if (!ALL_MODULES.includes(opts.module)) throw new Error(`Unknown module: ${opts.module}`);
    const mode = opts.write || opts.delete ? "write" : "read";
    if (!canAccess(actor.role, opts.module, mode)) {
      throw new Error(`Role ${actor.role} cannot ${mode} module ${opts.module}.`);
    }
  }
  if (opts.delete && !["Owner", "Branch Manager"].includes(actor.role)) {
    throw new Error("Only Owner/Branch Manager can delete records.");
  }
  return actor;
}
async function requireOwnerOrAdmin(ctx: Ctx, sessionToken?: string, adminToken?: string): Promise<Actor> {
  return requireActor(ctx, sessionToken, adminToken, { roles: ["Owner"] });
}
function assertBranch(actor: Actor, branchId: string) {
  if (actor.branchId !== "all" && actor.branchId !== branchId) {
    throw new Error(`Cross-branch access denied: your account is assigned to branch ${actor.branchId}.`);
  }
}
function visibleSettings(actor: Actor, sets: Map<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (actor.developer) {
    // Staging sees only presentation settings plus the confirmed station
    // profile defaults — never saved client Tally/integration/licence values.
    for (const key of ["theme", "lang", "period"]) {
      const v = sets.get(key);
      if (v) out[key] = v;
    }
    out["demo"] = "on";
    for (const [k, v] of Object.entries(CONFIRMED_PROFILE)) out[k] = v;
    out["pumpName"] = "Sample Petrol Pump (Developer Staging)";
    return out;
  }
  const integrationRoles = ["Owner", "Branch Manager", "Accountant", "Auditor", "Fuel Operator", "Inventory Manager"];
  const tallyRoles = ["Owner", "Branch Manager", "Accountant", "Auditor"];
  for (const [key, value] of sets) {
    if (key.startsWith("admin") || key.startsWith("authFailure:") || key.startsWith("loginFail:") || key.startsWith("notifSeen:")) continue;
    const lower = key.toLowerCase();
    if (lower.includes("secret") || lower.includes("password") || lower.includes("tokenhash")) continue;
    if ((key.startsWith("tally") || key.startsWith("license")) && !tallyRoles.includes(actor.role)) continue;
    if (/^(orpak|hw|nozzle|merchant|upiProvider|intMode|readiness|variance|gateway|atg|iocl|razorpay)/.test(key)
      && !integrationRoles.includes(actor.role)) continue;
    out[key] = value;
  }
  for (const [k, v] of Object.entries(CONFIRMED_PROFILE)) if (!out[k]) out[k] = v;
  if (!out["pumpName"]) out["pumpName"] = CONFIRMED_PROFILE["stationName"] ?? "Pump Power";
  return out;
}
async function pageRecords(
  ctx: Ctx, actor: Actor,
  args: { cursor?: number; pageSize?: number; module?: string; environment?: Env },
) {
  const db = ctx.db<typeof schema>();
  const pageSize = Math.min(1000, Math.max(1, args.pageSize ?? 500));
  const cursor = args.cursor ?? 0;
  const modules = args.module ? [args.module] : readableModules(actor.role);
  if (args.module && !canAccess(actor.role, args.module, "read")) {
    throw new Error(`Role ${actor.role} cannot read module ${args.module}.`);
  }
  const conditions = [
    isNull(schema.records.deletedAt),
    gt(schema.records.id, cursor),
    inArray(schema.records.module, modules),
  ];
  if (actor.branchId !== "all") conditions.push(eq(schema.records.branchId, actor.branchId));
  if (actor.developer) {
    // Hard staging lock: production records are never returned, even when
    // the caller asks for them or omits the environment filter.
    if (args.environment) assertStagingOnly(actor, args.environment);
    conditions.push(args.environment
      ? eq(schema.records.environment, args.environment)
      : inArray(schema.records.environment, ["demo", "simulator"]));
  } else if (args.environment) conditions.push(eq(schema.records.environment, args.environment));
  const rows = await db.select().from(schema.records)
    .where(and(...conditions)).orderBy(asc(schema.records.id)).limit(pageSize + 1);
  const page = rows.slice(0, pageSize);
  const countConditions = [
    isNull(schema.records.deletedAt),
    inArray(schema.records.module, modules),
  ];
  if (actor.branchId !== "all") countConditions.push(eq(schema.records.branchId, actor.branchId));
  if (actor.developer) {
    countConditions.push(args.environment
      ? eq(schema.records.environment, args.environment)
      : inArray(schema.records.environment, ["demo", "simulator"]));
  } else if (args.environment) countConditions.push(eq(schema.records.environment, args.environment));
  const [countRow] = await db.select({ c: sql<number>`count(*)` }).from(schema.records).where(and(...countConditions));
  return {
    records: page.map(toOut),
    total: Number(countRow?.c ?? 0),
    nextCursor: rows.length > pageSize ? (page[page.length - 1]?.id ?? null) : null,
    pageSize,
  };
}
async function findByExternalKey(ctx: Ctx, key: string): Promise<Row | undefined> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.records)
    .where(and(eq(schema.records.externalKey, key), isNull(schema.records.deletedAt))).limit(1);
  return row;
}
function isUniqueError(e: unknown): boolean {
  return e instanceof Error && /unique|constraint/i.test(e.message);
}


// ---- Fuel stock movement engine (QA fix 2026-12-28) ----
// Manual Daily Fuel Sales deduct from the exact tank and Fuel Intake adds to
// it, atomically in the same batch as the record. Records carry
// data.stockApplied=1 once their litres have moved tank stock, so edit /
// delete / reversal adjust exactly once and legacy/imported rows (never
// applied) are not double-adjusted.
function stockDelta(module: string, status: string, qty: number): number {
  const st = status.trim().toLowerCase();
  if (["cancelled", "reversed", "reversal", "void"].includes(st)) return 0;
  if (module === "sales") return -Math.abs(qty);
  if (module === "intake") return Math.abs(qty);
  if (module === "pos") return -Math.abs(qty);
  return 0;
}
const STOCK_MODULES = ["sales", "intake", "pos"];
// Exact amount this record has actually applied to stock. Legacy/imported
// rows applied 0 (their litres are already in opening stock); an edit then
// applies only the differential, and delete/reversal undo exactly that.
function appliedDeltaOf(row: Row): number {
  const d = parseData(row);
  if (d["stockAppliedDelta"] !== undefined) return Number(d["stockAppliedDelta"]) || 0;
  return Number(d["stockApplied"] ?? 0) === 1 ? stockDelta(row.module, row.status, row.qty) : 0;
}
async function resolveStockRow(ctx: Ctx, module: string, env: Env, branchId: string, data: DataMap, product: string): Promise<Row | null> {
  if (module === "pos") {
    const item = String(data["item"] ?? "").trim();
    if (!item) return null;
    const db = ctx.db<typeof schema>();
    const rows = await db.select().from(schema.records).where(and(
      inArray(schema.records.module, ["shop", "lubricants"]), eq(schema.records.environment, env),
      eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
    ));
    const found = rows.find((r) => r.title === item);
    if (!found) throw new Error(`Shop item not found: "${item}". Add it in Shop Inventory / Lubricants with the exact name so POS stock can deduct; bill NOT saved.`);
    return found;
  }
  return resolveTank(ctx, env, branchId, data, product);
}
async function resolveTank(ctx: Ctx, env: Env, branchId: string, data: DataMap, product: string): Promise<Row | null> {
  const db = ctx.db<typeof schema>();
  const tanks = await db.select().from(schema.records).where(and(
    eq(schema.records.module, "tank"), eq(schema.records.environment, env),
    eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
  ));
  const named = String(data["tank"] ?? "").trim();
  if (named) {
    const t = tanks.find((r) => r.title === named);
    if (!t) throw new Error(`Tank not found: "${named}". Select an existing tank in Fuel Tank register; stock was NOT changed.`);
    if (product && t.product && t.product !== product) {
      throw new Error(`Tank/product mismatch: ${t.title} contains ${t.product}, entry product is ${product}. Stock was NOT changed.`);
    }
    return t;
  }
  const matches = product ? tanks.filter((r) => r.product === product) : [];
  if (matches.length === 1) return matches[0] ?? null;
  if (matches.length > 1) {
    throw new Error(`Multiple tanks hold ${product} (${matches.map((t) => t.title).join(", ")}). Fill the Tank field with the exact tank name so stock moves in the right tank.`);
  }
  return null;
}
function tankAdjustStatements(ctx: Ctx, adjustments: { tank: Row; delta: number }[]): BatchItem<"sqlite">[] {
  const db = ctx.db<typeof schema>();
  const merged = new Map<number, { tank: Row; delta: number }>();
  for (const a of adjustments) {
    if (!a.delta) continue;
    const cur = merged.get(a.tank.id);
    merged.set(a.tank.id, { tank: a.tank, delta: Math.round(((cur?.delta ?? 0) + a.delta) * 100) / 100 });
  }
  const out: BatchItem<"sqlite">[] = [];
  for (const { tank, delta } of merged.values()) {
    if (!delta) continue;
    const after = Math.round((tank.qty + delta) * 100) / 100;
    const capacity = Number(parseData(tank)["capacity"] ?? 0) || 0;
    if (after < 0) {
      throw new Error(`Insufficient stock in ${tank.title}: ${tank.qty} available, this entry needs ${Math.abs(delta)}. Entry NOT saved; record the delivery/intake first or correct the quantity.`);
    }
    if (capacity > 0 && after > capacity) {
      throw new Error(`Tank capacity exceeded: ${tank.title} capacity ${capacity} L, current ${tank.qty} L, this entry would take it to ${after} L. Entry NOT saved; allocate to another tank or correct the litres.`);
    }
    out.push(db.update(schema.records).set({
      qty: sql`round(${schema.records.qty} + ${delta}, 2)`,
      qtyMilli: sql`${schema.records.qtyMilli} + ${toMilli(delta)}`,
      status: sql`CASE WHEN ${schema.records.status} IN ('OK','Low stock','') THEN CASE WHEN CAST(COALESCE(json_extract(${schema.records.data}, '$.capacity'), 0) AS REAL) > 0 AND (${schema.records.qty} + ${delta}) / CAST(json_extract(${schema.records.data}, '$.capacity') AS REAL) < 0.25 THEN 'Low stock' ELSE 'OK' END ELSE ${schema.records.status} END`,
      version: sql`${schema.records.version} + 1`, updatedAt: new Date(),
    }).where(and(eq(schema.records.id, tank.id), isNull(schema.records.deletedAt))));
  }
  return out;
}
function validateRecordValues(module: string, amount: number, qty: number, date: string, data: DataMap) {
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Date must be YYYY-MM-DD.");
  const negAmountOk = ["cashtally", "accounting", "profitloss", "stockrecon", "dip"].includes(module);
  const negQtyOk = ["stockrecon", "tanker", "cashtally", "accounting", "profitloss"].includes(module);
  if (amount < 0 && !negAmountOk) throw new Error(`Negative amount is not allowed in ${module}. Use Reverse for corrections.`);
  if (qty < 0 && !negQtyOk) throw new Error(`Negative quantity is not allowed in ${module}.`);
  if (module === "tank") {
    const capacity = Number(data["capacity"] ?? 0) || 0;
    if (capacity > 0 && qty > capacity) throw new Error(`Tank stock ${qty} L exceeds capacity ${capacity} L.`);
  }
  if ((module === "sales" || module === "intake") && qty === 0 && amount === 0) {
    throw new Error("Enter litres (qty) or amount — an empty fuel entry is not saved.");
  }
}
async function assertCreditLimit(ctx: Ctx, env: Env, branchId: string, party: string, amount: number, excludeId?: number) {
  if (amount <= 0 || !party.trim()) return;
  const db = ctx.db<typeof schema>();
  const customers = await db.select().from(schema.records).where(and(
    eq(schema.records.module, "creditcustomers"), eq(schema.records.environment, env),
    eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
  ));
  const cust = customers.find((r) => r.title === party || r.party === party);
  const limit = cust ? Number(parseData(cust)["limit"] ?? 0) || 0 : 0;
  if (!limit) return;
  const slips = await db.select().from(schema.records).where(and(
    eq(schema.records.module, "creditslips"), eq(schema.records.environment, env),
    eq(schema.records.branchId, branchId), eq(schema.records.party, party), isNull(schema.records.deletedAt),
  ));
  // Net outstanding: a reversed slip (+amount) and its reversal (-amount)
  // cancel out; excluding only the original would under-count by the amount.
  const outstanding = slips.filter((r) => r.id !== excludeId)
    .reduce((sum, r) => sum + r.amount, 0);
  if (outstanding + amount > limit) {
    throw new Error(`Credit limit exceeded for ${party}: outstanding ₹${Math.round(outstanding)} + this slip ₹${Math.round(amount)} > limit ₹${Math.round(limit)}. Slip NOT saved; collect payment or raise the limit (Owner) first.`);
  }
}

export const Actions = {
  getState: defineAction({
    description: "Loads one authorized page of Pump Power records (cursor pagination, role/branch filtered) plus settings visible to the caller's role.",
    request: z.object({
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
      cursor: z.number().int().nonnegative().default(0),
      pageSize: z.number().int().positive().max(1000).default(500),
      module: z.string().trim().max(60).optional(),
      environment: z.enum(["production", "simulator", "demo"]).optional(),
    }),
    response: z.object({
      records: z.array(recordOut), settings: z.record(z.string(), z.string()),
      adminConfigured: z.boolean(), authRequired: z.boolean(), hasAccounts: z.boolean(),
      total: z.number(), nextCursor: z.number().nullable(), pageSize: z.number(),
      role: z.string(), user: z.string(), branchId: z.string(),
      developer: z.boolean(), expiresAt: z.string(), isSpaceOwner: z.boolean(),
      readPermissions: z.array(z.string()), writePermissions: z.array(z.string()),
      notificationSeen: z.object({ demo: z.array(z.string()), production: z.array(z.string()) }),
    }),
    async handler(ctx, args) {
      const sets = await loadSettings(ctx);
      const hasAccounts = clientAccountCount(sets) > 0;
      const actor = await resolveActor(ctx, args.sessionToken, args.adminToken);
      if (!actor) {
        return {
          records: [], settings: { pumpName: sets.get("pumpName") || "Pump Power", demo: sets.get("demo") ?? "", authRequired: "1" },
          adminConfigured: sets.has("adminHash"), authRequired: true, hasAccounts,
          total: 0, nextCursor: null, pageSize: args.pageSize, role: "", user: "", branchId: "",
          developer: false, expiresAt: "", isSpaceOwner: Boolean(ctx.viewer?.isOwner),
          readPermissions: [], writePermissions: [],
          notificationSeen: { demo: [], production: [] },
        };
      }
      const page = await pageRecords(ctx, actor, args);
      return {
        ...page, settings: visibleSettings(actor, sets),
        adminConfigured: sets.has("adminHash"), authRequired: false, hasAccounts,
        role: displayRole(actor), user: actor.user, branchId: actor.branchId,
        developer: Boolean(actor.developer), expiresAt: actor.expiresAt ?? "",
        isSpaceOwner: Boolean(ctx.viewer?.isOwner),
        readPermissions: readableModules(actor.role),
        writePermissions: ALL_MODULES.filter((m) => canAccess(actor.role, m, "write")),
        notificationSeen: {
          demo: parseNotificationSeen(sets.get(notificationSeenKey(actor, "demo"))),
          production: actor.developer ? [] : parseNotificationSeen(sets.get(notificationSeenKey(actor, "production"))),
        },
      };
    },
  }),

  listRecords: defineAction({
    description: "Server-side paginated record list with role/branch filtering; use nextCursor until null for complete reports (no silent truncation).",
    request: z.object({
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
      cursor: z.number().int().nonnegative().default(0),
      pageSize: z.number().int().positive().max(1000).default(500),
      module: z.string().trim().max(60).optional(),
      environment: z.enum(["production", "simulator", "demo"]).optional(),
    }),
    response: z.object({
      records: z.array(recordOut), total: z.number(),
      nextCursor: z.number().nullable(), pageSize: z.number(),
    }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken);
      return pageRecords(ctx, actor, args);
    },
  }),

  saveRecord: defineAction({
    description: "Creates or updates one record with server-side RBAC, field preservation, optimistic version check, audit/version history and database-level duplicate prevention.",
    request: recordIn,
    response: z.object({ id: z.number(), duplicate: z.boolean(), version: z.number() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { module: args.module, write: true });
      if (["users", "audit", "synclog", "nozzlestatus"].includes(args.module)) {
        throw new Error(`Module ${args.module} is system-managed and cannot be edited directly. Use the account/integration workflow.`);
      }
      if (args.module === "devices" && actor.role !== "Owner" && actor.role !== "Branch Manager") {
        throw new Error("Only Owner/Branch Manager can register devices.");
      }
      const db = ctx.db<typeof schema>();
      const sets = await loadSettings(ctx);
      const demoMode = sets.get("demo") === "on";
      if (args.id) {
        const [existing] = await db.select().from(schema.records).where(eq(schema.records.id, args.id)).limit(1);
        if (!existing || existing.deletedAt) throw new Error("Record not found (it may have been deleted). Refresh and try again.");
        if (existing.module !== args.module) throw new Error("Record module cannot be changed during edit.");
        assertStagingOnly(actor, existing.environment);
        assertBranch(actor, existing.branchId);
        if (args.version !== undefined && args.version !== existing.version) {
          throw new Error(`Concurrent edit conflict: this record is now version ${existing.version}, you edited version ${args.version}. Refresh to see the latest values; your changes were NOT saved over them.`);
        }
        if (isFinalized(existing)) {
          const reason = String(args.data["correctionReason"] ?? "").trim();
          if (actor.role !== "Owner" || !reason) {
            throw new Error("Finalized financial record: direct edit is blocked. Owner may correct it only with a correctionReason, or use Reverse to create an offsetting reversal.");
          }
        }
        validateRecordValues(args.module, args.amount, args.qty, args.date, args.data);
        // Preserve every field the form did not send: merge data, keep
        // environment/branch/external identity unless explicitly changed.
        const mergedData: DataMap = { ...parseData(existing), ...args.data };
        const env = existing.environment;
        const branchId = actor.branchId === "all" ? (args.branchId ?? existing.branchId) : existing.branchId;
        if (args.module === "creditslips") await assertCreditLimit(ctx, env, branchId, args.party, args.amount, existing.id);
        // Tank stock: undo the old applied movement, apply the new one.
        const stockStatements: BatchItem<"sqlite">[] = [];
        if (env !== "simulator" && STOCK_MODULES.includes(args.module)) {
          const adjustments: { tank: Row; delta: number }[] = [];
          const oldAppliedDelta = appliedDeltaOf(existing);
          const oldDelta = stockDelta(existing.module, existing.status, existing.qty);
          const newDelta = stockDelta(args.module, args.status, args.qty);
          const oldRow = oldAppliedDelta ? await resolveStockRow(ctx, args.module, env, existing.branchId, parseData(existing), existing.product) : null;
          const newRow = newDelta ? await resolveStockRow(ctx, args.module, env, branchId, mergedData, args.product) : null;
          if (newDelta && !newRow && args.module !== "pos") {
            throw new Error(`No tank registered for ${args.product || "this product"} in branch ${branchId}. Add the tank in Fuel Tank (or fill the Tank field) so stock can move; entry NOT saved.`);
          }
          if (newRow && args.module !== "pos") mergedData["tank"] = newRow.title;
          if (newRow && args.module === "pos") mergedData["stockItem"] = newRow.title;
          // Target cumulative applied delta: legacy rows keep their opening-
          // stock baseline (only the edit differential moves stock now);
          // fully-applied rows target the new delta. Delete/reversal later
          // undo exactly stockAppliedDelta — never more, never less.
          const targetDelta = newRow ? oldAppliedDelta + (newDelta - oldDelta) : 0;
          if (oldRow && newRow && oldRow.id === newRow.id) {
            adjustments.push({ tank: newRow, delta: targetDelta - oldAppliedDelta });
          } else {
            if (oldRow && oldAppliedDelta) adjustments.push({ tank: oldRow, delta: -oldAppliedDelta });
            if (newRow) adjustments.push({ tank: newRow, delta: oldRow ? newDelta : targetDelta });
          }
          mergedData["stockAppliedDelta"] = oldRow && newRow && oldRow.id !== newRow.id ? newDelta : targetDelta;
          mergedData["stockApplied"] = mergedData["stockAppliedDelta"] ? 1 : 0;
          stockStatements.push(...tankAdjustStatements(ctx, adjustments));
        }
        const mutationId = randomHex(16);
        const values = {
          title: args.title, date: args.date, amount: args.amount, qty: args.qty,
          amountPaise: toPaise(args.amount), qtyMilli: toMilli(args.qty),
          status: args.status, party: args.party, product: args.product,
          data: JSON.stringify(mergedData), branchId,
          externalKey: externalKey(env, branchId, args.module, mergedData),
          version: existing.version + 1, lastMutationId: mutationId, updatedAt: new Date(),
        };
        try {
          await runBatch(ctx, [
            db.update(schema.records).set(values)
              .where(and(eq(schema.records.id, args.id), eq(schema.records.version, existing.version), isNull(schema.records.deletedAt))),
            db.run(versionInsertSql(args.id, mutationId, isFinalized(existing) ? "correction" : "update", actor.user)),
            db.run(conditionalAuditSql(args.id, mutationId, isFinalized(existing) ? "Corrected finalized" : "Updated",
              `${args.module} — ${args.title} (v${existing.version} → v${existing.version + 1})`, actor.user, env, branchId)),
            ...stockStatements,
          ]);
        } catch (e) {
          if (isUniqueError(e)) throw new Error("Duplicate prevented: another record already uses this external ID / reference. Edit that record instead.");
          throw e;
        }
        const [after] = await db.select().from(schema.records).where(eq(schema.records.id, args.id)).limit(1);
        if (!after || after.lastMutationId !== mutationId) {
          throw new Error("Concurrent edit conflict: another user saved this record first. Refresh; your changes were NOT saved over theirs.");
        }
        ctx.invalidateQueries();
        return { id: args.id, duplicate: false, version: after.version };
      }
      const env: Env = args.environment ?? (actor.developer || demoMode ? "demo" : "production");
      assertStagingOnly(actor, env);
      if (env === "simulator" && actor.role !== "Owner") throw new Error("Simulator records can be created only by the Owner/Admin.");
      if (env === "demo" && !demoMode && actor.role !== "Owner") throw new Error("Demo records can be created only in demo mode or by the Owner/Admin.");
      validateRecordValues(args.module, args.amount, args.qty, args.date, args.data);
      const branchId = actor.branchId === "all" ? (args.branchId ?? "main") : actor.branchId;
      if (args.module === "creditslips") await assertCreditLimit(ctx, env, branchId, args.party, args.amount);
      const data: DataMap = { ...args.data, ...(env === "simulator" ? { simulated: 1 } : {}) };
      const createStockStatements: BatchItem<"sqlite">[] = [];
      if (env !== "simulator" && STOCK_MODULES.includes(args.module)) {
        const delta = stockDelta(args.module, args.status, args.qty);
        if (delta) {
          const tank = await resolveStockRow(ctx, args.module, env, branchId, data, args.product);
          if (!tank && args.module !== "pos") throw new Error(`No tank registered for ${args.product || "this product"} in branch ${branchId}. Add the tank in Fuel Tank (or fill the Tank field) so stock can move; entry NOT saved.`);
          if (tank) {
            if (args.module === "pos") data["stockItem"] = tank.title; else data["tank"] = tank.title;
            data["stockApplied"] = 1;
            data["stockAppliedDelta"] = delta;
            createStockStatements.push(...tankAdjustStatements(ctx, [{ tank, delta }]));
          }
        }
      }
      const extKey = externalKey(env, branchId, args.module, data);
      if (extKey) {
        const dup = await findByExternalKey(ctx, extKey);
        if (dup) {
          await audit(ctx, "Duplicate prevented", `${args.module} — ${externalIdOf(args.module, data)} already recorded as #${dup.id}`, actor.user, env, branchId);
          ctx.invalidateQueries();
          return { id: dup.id, duplicate: true, version: dup.version };
        }
      }
      const idem = args.idempotencyKey ? `${env}|${branchId}|${args.module}|${args.idempotencyKey}` : null;
      if (idem) {
        const [dup] = await db.select().from(schema.records)
          .where(and(eq(schema.records.idempotencyKey, idem), isNull(schema.records.deletedAt))).limit(1);
        if (dup) return { id: dup.id, duplicate: true, version: dup.version };
      }
      const mutationId = randomHex(16);
      try {
        await runBatch(ctx, [
          db.insert(schema.records).values(recordValues({
            module: args.module, title: args.title, date: args.date, amount: args.amount, qty: args.qty,
            status: args.status, party: args.party, product: args.product, data,
            environment: env, branchId, idempotencyKey: idem, mutationId,
          })),
          db.run(sql`INSERT INTO record_versions (record_id, version, action, actor, snapshot, created_at)
            SELECT id, version, 'create', ${actor.user},
              json_object('id', id, 'module', module, 'title', title, 'date', date, 'amount', amount, 'qty', qty,
                'status', status, 'party', party, 'product', product, 'data', data, 'environment', environment,
                'branch_id', branch_id, 'version', version, 'deleted_at', deleted_at), ${Date.now()}
            FROM records WHERE last_mutation_id = ${mutationId}`),
          db.insert(schema.records).values(auditValues("Created", `${args.module} — ${args.title}`, actor.user, env, branchId)),
          ...createStockStatements,
        ]);
      } catch (e) {
        if (isUniqueError(e) && extKey) {
          const dup = await findByExternalKey(ctx, extKey);
          if (dup) return { id: dup.id, duplicate: true, version: dup.version };
        }
        if (isUniqueError(e)) throw new Error("Duplicate prevented by database unique constraint; second copy was NOT created.");
        throw e;
      }
      const [row] = await db.select().from(schema.records).where(eq(schema.records.lastMutationId, mutationId)).limit(1);
      ctx.invalidateQueries();
      return { id: row?.id ?? 0, duplicate: false, version: row?.version ?? 1 };
    },
  }),

  deleteRecord: defineAction({
    description: "Soft-deletes one non-finalized record (preserved in version history) with RBAC and audit; finalized financial records must be reversed.",
    request: z.object({
      id: z.number().int().positive(), version: z.number().int().positive().optional(),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.records).where(eq(schema.records.id, args.id)).limit(1);
      if (!row || row.deletedAt) throw new Error("Record not found.");
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { module: row.module, write: true, delete: true });
      assertStagingOnly(actor, row.environment);
      assertBranch(actor, row.branchId);
      if (["users", "audit"].includes(row.module)) throw new Error(`Module ${row.module} records cannot be deleted directly.`);
      if (isFinalized(row)) throw new Error("Finalized financial record cannot be deleted. Use Reverse to create an offsetting reversal entry.");
      if (args.version !== undefined && args.version !== row.version) {
        throw new Error(`Concurrent edit conflict: record is now version ${row.version}. Refresh before deleting.`);
      }
      const mutationId = randomHex(16);
      const deleteStockStatements: BatchItem<"sqlite">[] = [];
      if (row.environment !== "simulator") {
        const applied = appliedDeltaOf(row);
        if (applied) {
          const tank = await resolveStockRow(ctx, row.module, row.environment, row.branchId, parseData(row), row.product);
          if (tank) deleteStockStatements.push(...tankAdjustStatements(ctx, [{ tank, delta: -applied }]));
        }
      }
      await runBatch(ctx, [
        db.update(schema.records).set({
          deletedAt: new Date(), version: row.version + 1, lastMutationId: mutationId, updatedAt: new Date(),
        }).where(and(eq(schema.records.id, row.id), eq(schema.records.version, row.version), isNull(schema.records.deletedAt))),
        db.run(versionInsertSql(row.id, mutationId, "delete", actor.user)),
        db.run(conditionalAuditSql(row.id, mutationId, "Deleted", `${row.module} — ${row.title} (soft delete, version history preserved)`, actor.user, row.environment, row.branchId)),
        ...deleteStockStatements,
      ]);
      const [after] = await db.select().from(schema.records).where(eq(schema.records.id, row.id)).limit(1);
      if (!after || after.lastMutationId !== mutationId) throw new Error("Concurrent edit conflict: record changed before delete. Refresh and retry.");
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  reverseRecord: defineAction({
    description: "Creates an offsetting reversal for a finalized financial record and marks the original Reversed, atomically with audit/version history.",
    request: z.object({
      id: z.number().int().positive(), reason: z.string().trim().min(3).max(300),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), reversalId: z.number(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.records).where(eq(schema.records.id, args.id)).limit(1);
      if (!row || row.deletedAt) throw new Error("Record not found.");
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager", "Accountant"] });
      assertStagingOnly(actor, row.environment);
      if (!canAccess(actor.role, row.module, "read")) throw new Error(`Role ${actor.role} cannot access module ${row.module}.`);
      assertBranch(actor, row.branchId);
      if (row.status === "Reversed") throw new Error("This record is already reversed.");
      if (row.status === "Reversal") throw new Error("A reversal entry itself cannot be reversed. Reverse the original record instead.");
      const data = parseData(row);
      // QA fix: UPI keys on data.ref, bank on settlementId, Tally on guid.
      // Copying the original reference made the reversal collide with the
      // original and silently no-op; give the reversal its own reference.
      const reversalData: DataMap = {
        ...data, externalId: `REVERSAL-${row.id}-v${row.version}`, reversalOf: row.id,
        reversalReason: args.reason, reversedBy: actor.user, stockApplied: 0, stockAppliedDelta: 0,
      };
      if (row.module === "upi") reversalData["ref"] = `REVERSAL-${row.id}-v${row.version}`;
      if (row.module === "bank") reversalData["settlementId"] = `REVERSAL-${row.id}-v${row.version}`;
      if (row.module === "tallyqueue") reversalData["guid"] = `REVERSAL-${row.id}-v${row.version}`;
      if (row.module === "devices") reversalData["code"] = `REVERSAL-${row.id}-v${row.version}`;
      const extKey = externalKey(row.environment, row.branchId, row.module, reversalData);
      if (extKey) {
        const dup = await findByExternalKey(ctx, extKey);
        if (dup) return { ok: true, reversalId: dup.id, message: "Reversal already exists — duplicate not created." };
      }
      const mutationId = randomHex(16);
      const statements: BatchItem<"sqlite">[] = [
        db.insert(schema.records).values(recordValues({
          module: row.module, title: `[REVERSAL] ${row.title}`, date: new Date().toISOString().slice(0, 10),
          amount: -row.amount, qty: -row.qty, status: "Reversal", party: row.party, product: row.product,
          data: reversalData, environment: row.environment, branchId: row.branchId, mutationId,
        })),
        db.update(schema.records).set({
          status: "Reversed", version: row.version + 1, lastMutationId: mutationId, updatedAt: new Date(),
          data: JSON.stringify({ ...data, reversalReason: args.reason, reversedBy: actor.user }),
        }).where(and(eq(schema.records.id, row.id), eq(schema.records.version, row.version), isNull(schema.records.deletedAt))),
        db.run(versionInsertSql(row.id, mutationId, "reversed", actor.user)),
        db.insert(schema.records).values(auditValues("Reversed", `${row.module} #${row.id} ${row.title}: ${args.reason}`, actor.user, row.environment, row.branchId)),
      ];
      // Undo the applied tank movement (sale restores stock, intake removes
      // it) only when the original actually moved stock.
      if (row.environment !== "simulator") {
        const applied = appliedDeltaOf(row);
        if (applied) {
          const tank = await resolveStockRow(ctx, row.module, row.environment, row.branchId, data, row.product);
          if (tank) statements.push(...tankAdjustStatements(ctx, [{ tank, delta: -applied }]));
        }
      }
      try { await runBatch(ctx, statements); } catch (e) {
        if (isUniqueError(e) && extKey) {
          const dup = await findByExternalKey(ctx, extKey);
          if (dup) return { ok: true, reversalId: dup.id, message: "Reversal already exists — duplicate not created." };
        }
        throw e;
      }
      const [rev] = extKey ? [await findByExternalKey(ctx, extKey)] : [undefined];
      ctx.invalidateQueries();
      return { ok: true, reversalId: rev?.id ?? 0, message: `Reversal created for #${row.id}; original marked Reversed${appliedDeltaOf(row) ? " and stock adjusted back exactly" : ""}.` };
    },
  }),

  recordHistory: defineAction({
    description: "Returns version/audit history snapshots for one record the caller is authorized to read.",
    request: z.object({
      id: z.number().int().positive(),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({
      versions: z.array(z.object({
        version: z.number(), action: z.string(), actor: z.string(),
        snapshot: z.string(), created_at: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.records).where(eq(schema.records.id, args.id)).limit(1);
      if (!row) throw new Error("Record not found.");
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { module: row.module });
      assertStagingOnly(actor, row.environment);
      assertBranch(actor, row.branchId);
      const versions = await db.select().from(schema.recordVersions)
        .where(eq(schema.recordVersions.recordId, args.id))
        .orderBy(desc(schema.recordVersions.version)).limit(200);
      return {
        versions: versions.map((v) => ({
          version: v.version, action: v.action, actor: v.actor,
          snapshot: v.snapshot, created_at: v.createdAt.toISOString(),
        })),
      };
    },
  }),

  bulkImport: defineAction({
    description: "Imports records in one authorized batch with database unique-constraint duplicate prevention; call repeatedly with chunks for complete large imports.",
    request: z.object({
      records: z.array(recordIn).max(2000), replace: z.boolean().default(false),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ imported: z.number(), skippedDuplicates: z.number() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager"] });
      const db = ctx.db<typeof schema>();
      const sets = await loadSettings(ctx);
      const demoMode = sets.get("demo") === "on";
      const prepared = [] as ReturnType<typeof recordValues>[];
      const seen = new Set<string>();
      let skipped = 0;
      for (const r of args.records) {
        if (!ALL_MODULES.includes(r.module) || ["audit", "synclog", "nozzlestatus", "users"].includes(r.module)) { skipped++; continue; }
        const env: Env = r.environment ?? (Number(r.data["simulated"] ?? 0) === 1 ? "simulator" : actor.developer || demoMode ? "demo" : "production");
        if (actor.developer && env === "production") { skipped++; continue; }
        if (env === "simulator" && actor.role !== "Owner") { skipped++; continue; }
        const branchId = actor.branchId === "all" ? (r.branchId ?? "main") : actor.branchId;
        const fingerprintSource = r.originalId
          ? `orig:${r.originalId}`
          : `${r.title.trim().toLowerCase()}|${r.date}|${r.amount}|${r.qty}|${r.party.trim().toLowerCase()}|${r.product.trim().toLowerCase()}|${JSON.stringify(r.data)}`;
        const idem = `${env}|${branchId}|import|${r.module}|${await sha256(fingerprintSource)}`;
        const extKey = externalKey(env, branchId, r.module, r.data);
        const dedupeKey = extKey ?? idem;
        if (seen.has(dedupeKey)) { skipped++; continue; }
        seen.add(dedupeKey);
        prepared.push(recordValues({
          module: r.module, title: r.title, date: r.date, amount: r.amount, qty: r.qty,
          status: r.status, party: r.party, product: r.product,
          data: { ...r.data, stockApplied: 0, stockAppliedDelta: 0 },
          environment: env, branchId, idempotencyKey: idem,
        }));
      }
      if (args.replace) {
        if (actor.role !== "Owner") throw new Error("Replace import requires Owner/Admin authorization.");
        const envs = [...new Set(prepared.map((p) => p.environment))];
        for (const env of envs) {
          await db.update(schema.records).set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(and(eq(schema.records.environment, env), isNull(schema.records.deletedAt)));
        }
        await audit(ctx, "Import replace", `Soft-deleted existing ${envs.join(", ")} records before replace import (version history preserved)`, actor.user);
      }
      let imported = 0;
      for (let i = 0; i < prepared.length; i += 200) {
        const chunk = prepared.slice(i, i + 200);
        const inserted = await db.insert(schema.records).values(chunk)
          .onConflictDoNothing().returning({ id: schema.records.id });
        imported += inserted.length;
        skipped += chunk.length - inserted.length;
      }
      await audit(ctx, "Import", `${imported} records imported, ${skipped} duplicate/invalid row(s) skipped${args.replace ? " (replace)" : ""}`, actor.user);
      ctx.invalidateQueries();
      return { imported, skippedDuplicates: skipped };
    },
  }),

  clearAll: defineAction({
    description: "Clears demo/simulator data by default; production clear requires Owner/Admin plus explicit confirmation and soft-deletes with audit.",
    request: z.object({
      scope: z.enum(["demo-simulator", "production"]).default("demo-simulator"),
      confirm: z.string().optional(),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), removed: z.number() }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      if (actor.developer && args.scope === "production") {
        throw new Error("Developer staging account cannot clear production data. Staging clear removes demo/simulator records only.");
      }
      const db = ctx.db<typeof schema>();
      let removed = 0;
      if (args.scope === "production") {
        if (args.confirm !== "CLEAR PRODUCTION") {
          throw new Error("Production clear blocked: type CLEAR PRODUCTION to confirm. Demo/simulator clear does not need this.");
        }
        const rows = await db.update(schema.records)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(schema.records.environment, "production"), isNull(schema.records.deletedAt)))
          .returning({ id: schema.records.id });
        removed = rows.length;
        await db.delete(schema.settings).where(sql`${schema.settings.key} LIKE 'notifSeen:production:%'`);
        await audit(ctx, "Production cleared", `${removed} production records soft-deleted by ${actor.user} after explicit confirmation`, actor.user);
      } else {
        const rows = await db.delete(schema.records)
          .where(inArray(schema.records.environment, ["demo", "simulator"]))
          .returning({ id: schema.records.id });
        removed = rows.length;
        await db.delete(schema.settings).where(sql`${schema.settings.key} LIKE 'notifSeen:demo:%'`);
        // A staging clear must not flip the client's global demo/pump-name
        // settings; only Owner/Admin starting real data does that.
        if (!actor.developer) {
          await setSetting(ctx, "demo", "off");
          await setSetting(ctx, "pumpName", CONFIRMED_PROFILE["stationName"] ?? "ANANT FUEL CENTRE");
        }
        await audit(ctx, "Demo/simulator cleared", `${removed} demo/simulator records removed; production records untouched`, actor.user);
      }
      ctx.invalidateQueries();
      return { ok: true, removed };
    },
  }),

  markNotificationsRead: defineAction({
    description: "Marks the given notifications as seen for the caller's login in one environment (demo or production), so the bell badge clears to zero; keys no longer active are pruned so a recurring alert counts as new again.",
    request: z.object({
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
      environment: z.enum(["demo", "production"]),
      keys: z.array(z.string().trim().min(3).max(120).regex(/^[a-z][a-z0-9-]*:[A-Za-z0-9:._-]+$/)).max(500).default([]),
      activeKeys: z.array(z.string().trim().min(3).max(120).regex(/^[a-z][a-z0-9-]*:[A-Za-z0-9:._-]+$/)).max(1000).optional(),
    }),
    response: z.object({ ok: z.boolean(), seen: z.array(z.string()) }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { module: "notifications" });
      assertStagingOnly(actor, args.environment);
      const sets = await loadSettings(ctx);
      const settingKey = notificationSeenKey(actor, args.environment);
      const active = args.activeKeys ? new Set(args.activeKeys) : null;
      const seen = new Set(parseNotificationSeen(sets.get(settingKey))
        .filter((k) => !active || active.has(k)));
      for (const k of args.keys) if (!active || active.has(k)) seen.add(k);
      const next = [...seen].slice(-2000);
      await setSetting(ctx, settingKey, JSON.stringify(next));
      ctx.invalidateQueries();
      return { ok: true, seen: next };
    },
  }),

  saveSetting: defineAction({
    description: "Saves an authorized pump setting; sensitive/integration/Tally settings are role-restricted server-side.",
    request: z.object({
      key: z.string().trim().min(1).max(60), value: z.string().max(200000),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken);
      const key = args.key;
      if (actor.developer && !["theme", "lang", "period"].includes(key)) {
        throw new Error("Developer staging account can change only theme/language/period presentation settings — station, integration, Tally and licence settings stay with the client Owner/Admin.");
      }
      const lower = key.toLowerCase();
      if (lower.startsWith("admin") || lower.startsWith("notifseen") || lower.includes("secret") || lower.includes("password") || lower.includes("token")) {
        throw new Error("Reserved/sensitive setting cannot be saved through this action.");
      }
      const ownerKeys = /^(demo|license|orpak|hw|nozzle|merchant|upiProvider|intMode|readiness|variance|gateway|atg|iocl|razorpay|station|oilCompany|monitoringPortal|hardwareVendor)/;
      const tallyKeys = /^tally/;
      const managerKeys = /^(pumpName|logoDataUrl|branch)/;
      if (ownerKeys.test(key) && !["Owner", "Branch Manager"].includes(actor.role)) {
        throw new Error(`Role ${actor.role} cannot change integration/station setting ${key}.`);
      }
      if (tallyKeys.test(key) && !["Owner", "Branch Manager", "Accountant"].includes(actor.role)) {
        throw new Error(`Role ${actor.role} cannot change Tally setting ${key}.`);
      }
      if (managerKeys.test(key) && !["Owner", "Branch Manager"].includes(actor.role)) {
        throw new Error(`Role ${actor.role} cannot change station setting ${key}.`);
      }
      if (!ownerKeys.test(key) && !tallyKeys.test(key) && !managerKeys.test(key)
        && !["theme", "lang", "period"].includes(key) && actor.role !== "Owner") {
        throw new Error(`Setting ${key} requires Owner/Admin authorization.`);
      }
      await setSetting(ctx, key, args.value);
      await audit(ctx, "Setting saved", key, actor.user);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  seedDemo: defineAction({
    description: "Loads clearly-labelled demo data in the isolated demo environment only; refused over production records except for the staging-locked developer account, which seeds demo/simulator only and never touches production or global settings.",
    request: z.object({ force: z.boolean().default(false), adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({ seeded: z.number() }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      const db = ctx.db<typeof schema>();
      const [prod] = await db.select({ c: sql<number>`count(*)` }).from(schema.records)
        .where(and(eq(schema.records.environment, "production"), isNull(schema.records.deletedAt),
          sql`${schema.records.module} NOT IN ('audit')`));
      if (Number(prod?.c ?? 0) > 0 && !actor.developer) {
        throw new Error("Demo data cannot be loaded over production records. Demo and production environments are isolated.");
      }
      const [demoCount] = await db.select({ c: sql<number>`count(*)` }).from(schema.records)
        .where(eq(schema.records.environment, "demo"));
      if (Number(demoCount?.c ?? 0) > 0 && !args.force) return { seeded: 0 };
      if (args.force) {
        await db.delete(schema.records).where(inArray(schema.records.environment, ["demo", "simulator"]));
        // Fresh demo = fresh notifications: old seen state must not hide them.
        await db.delete(schema.settings).where(sql`${schema.settings.key} LIKE 'notifSeen:demo:%'`);
      }
      const rows = demoRows().map((r) => recordValues({
        module: r.module, title: r.title, date: r.date ?? "", amount: r.amount ?? 0, qty: r.qty ?? 0,
        status: r.status ?? "", party: r.party ?? "", product: r.product ?? "",
        data: { ...(r.data ?? {}), demo: 1 }, environment: "demo", branchId: "main",
      }));
      for (let i = 0; i < rows.length; i += 200) {
        await db.insert(schema.records).values(rows.slice(i, i + 200)).onConflictDoNothing();
      }
      if (!actor.developer) {
        await setSetting(ctx, "demo", "on");
        await setSetting(ctx, "pumpName", "Sample Petrol Pump");
      }
      await audit(ctx, "Demo loaded", `${rows.length} isolated demo records${actor.developer ? " (developer staging)" : ""}`, actor.user, "demo");
      ctx.invalidateQueries();
      return { seeded: rows.length };
    },
  }),

  adminStatus: defineAction({
    description: "Reports whether the separate admin login has been set up yet.",
    request: z.object({}),
    response: z.object({ configured: z.boolean() }),
    async handler(ctx) {
      const sets = await loadSettings(ctx);
      return { configured: sets.has("adminHash") };
    },
  }),

  setupAdmin: defineAction({
    description: "First-time admin setup by the setup-token holder (SETUP_TOKEN header) only; stores a PBKDF2 password hash and an expiring admin session.",
    request: z.object({ adminId: z.string().trim().min(3).max(60), password: z.string().min(8).max(128) }),
    response: z.object({ ok: z.boolean(), token: z.string() }),
    async handler(ctx, args) {
      if (!ctx.viewer?.isOwner) throw new Error("Setup token missing or wrong: only the setup-token holder (SETUP_TOKEN) can do first-time admin setup. Paste the exact token in the Server setup token field and try again.");
      const sets = await loadSettings(ctx);
      if (sets.has("adminHash")) throw new Error("Admin is already set up. Log in as admin to change it.");
      const salt = randomHex(16);
      const hash = await hashPassword(args.password, salt);
      const token = randomHex(32);
      await setSetting(ctx, "adminId", args.adminId);
      await setSetting(ctx, "adminSalt", salt);
      await setSetting(ctx, "adminHash", hash);
      await setSetting(ctx, "adminTokenHash", await sha256(token));
      await setSetting(ctx, "adminTokenExpiry", new Date(Date.now() + 12 * 3600e3).toISOString());
      await audit(ctx, "Admin setup", `Admin ID ${args.adminId} created by Space owner`, "Space owner");
      ctx.invalidateQueries();
      return { ok: true, token };
    },
  }),

  verifyAdmin: defineAction({
    description: "Verifies admin ID/password with lockout after repeated failures; returns an expiring admin session token.",
    request: z.object({ adminId: z.string().trim().min(1).max(60), password: z.string().min(1).max(128) }),
    response: z.object({ ok: z.boolean(), token: z.string() }),
    async handler(ctx, args) {
      const sets = await loadSettings(ctx);
      if (!sets.has("adminHash")) throw new Error("Admin not set up yet.");
      await assertNotLocked(ctx, sets, "admin");
      const ok = args.adminId === sets.get("adminId")
        && await verifyPassword(args.password, sets.get("adminSalt") ?? "", sets.get("adminHash") ?? "");
      if (!ok) {
        await recordLoginFailure(ctx, "admin");
        await audit(ctx, "Admin login failed", `ID ${args.adminId}`, "unknown");
        return { ok: false, token: "" };
      }
      await clearLoginFailures(ctx, "admin");
      const token = randomHex(32);
      await setSetting(ctx, "adminTokenHash", await sha256(token));
      await setSetting(ctx, "adminTokenExpiry", new Date(Date.now() + 12 * 3600e3).toISOString());
      await audit(ctx, "Admin login", `ID ${args.adminId}`, args.adminId);
      ctx.invalidateQueries();
      return { ok: true, token };
    },
  }),

  changeAdmin: defineAction({
    description: "Changes admin ID/password (admin session required) and rotates the admin session token.",
    request: z.object({
      token: z.string().min(1),
      newAdminId: z.string().trim().min(3).max(60).optional(),
      newPassword: z.string().min(8).max(128).optional(),
    }),
    response: z.object({ ok: z.boolean(), token: z.string() }),
    async handler(ctx, args) {
      const actor = await resolveActor(ctx, undefined, args.token);
      if (!actor || actor.kind !== "admin") throw new Error("Admin login required for this action.");
      if (args.newAdminId) await setSetting(ctx, "adminId", args.newAdminId);
      if (args.newPassword) {
        const salt = randomHex(16);
        await setSetting(ctx, "adminSalt", salt);
        await setSetting(ctx, "adminHash", await hashPassword(args.newPassword, salt));
      }
      const token = randomHex(32);
      await setSetting(ctx, "adminTokenHash", await sha256(token));
      await setSetting(ctx, "adminTokenExpiry", new Date(Date.now() + 12 * 3600e3).toISOString());
      await audit(ctx, "Admin credentials changed", args.newAdminId ?? "password", actor.user);
      ctx.invalidateQueries();
      return { ok: true, token };
    },
  }),

  // ---------- Authorized read-only hardware/payment integration ----------
  // Orpak stays in control. Pump Power accepts normalized events only through
  // the authenticated local gateway (built from official vendor docs after
  // written authorization) or explicit manual entry. No Orpak protocol,
  // endpoint or file format is invented here. Simulator events are isolated
  // in the simulator environment and never touch production stock/balances.
  ingestDispenserTransaction: defineAction({
    description: "Ingests one completed dispensing transaction with strict station/dispenser/nozzle/product/tank mapping, idempotency and atomic sale+meter+tank deduction. Simulator sales never deduct real stock.",
    request: z.object({
      externalId: z.string().trim().min(1).max(120),
      nozzle: z.string().trim().min(1).max(40),
      product: z.string().trim().min(1).max(80),
      litres: z.number().positive().max(100000),
      price: z.number().nonnegative().max(10000).optional(),
      amount: z.number().nonnegative().max(100000000).optional(),
      dispenserId: z.string().trim().max(80).default(""),
      tankTitle: z.string().trim().max(160).default(""),
      stationId: z.string().trim().max(40).default(""),
      branchId: z.string().trim().max(60).default("main"),
      meterBefore: z.number().nonnegative().max(1000000000).optional(),
      meterAfter: z.number().nonnegative().max(1000000000).optional(),
      completedAt: z.string().max(40).default(""),
      attendant: z.string().max(120).default(""),
      shift: z.string().max(60).default(""),
      paymentMode: z.enum(["Cash", "UPI", "Card", "Credit", "Wallet"]).default("Cash"),
      vehicle: z.string().max(40).default(""),
      presetMode: z.enum(["preset", "non-preset", "unknown"]).default("unknown"),
      presetAmount: z.number().nonnegative().max(100000000).optional(),
      presetLitres: z.number().nonnegative().max(100000).optional(),
      source: z.enum(["orpak", "fcc", "gateway", "manual", "simulator"]),
      simulated: z.boolean().default(false),
      gatewayToken: z.string().optional(),
      adminToken: z.string().optional(),
      sessionToken: z.string().optional(),
    }),
    response: z.object({
      ok: z.boolean(), duplicate: z.boolean(), saleId: z.number(), amount: z.number(),
      tankTitle: z.string(), tankStockAfter: z.number(), message: z.string(),
    }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const simulated = args.simulated || args.source === "simulator";
      let actor: Actor | null = null;
      if (simulated) actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      else if (args.source === "manual") {
        actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager", "Cashier", "Fuel Operator"] });
      } else {
        await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "orpak");
        actor = await resolveActor(ctx, args.sessionToken, args.adminToken);
      }
      const sets = await loadSettings(ctx);
      const demoMode = sets.get("demo") === "on";
      const branchId = actor && actor.branchId !== "all" ? actor.branchId : (args.branchId || "main");
      if (args.stationId && args.stationId !== (sets.get("stationId") || CONFIRMED_PROFILE["stationId"])) {
        throw new Error(`Station mismatch: event is for Station ID ${args.stationId}, this pump is ${sets.get("stationId") || CONFIRMED_PROFILE["stationId"]} (ANANT FUEL CENTRE). Event rejected.`);
      }
      if ((args.source === "orpak" || args.source === "fcc") && sets.get("orpakAuthorization") !== "authorized") {
        throw new Error("Orpak event rejected: vendor authorization is not recorded as authorized. Complete GVR/Orpak authorization + interface licensing first; manual entry remains available.");
      }
      const db = ctx.db<typeof schema>();
      const env: Env = simulated ? "simulator" : (demoMode || actor?.developer) && args.source === "manual" ? "demo" : "production";
      if (actor) assertStagingOnly(actor, env);
      const saleDataForKey: DataMap = { externalId: args.externalId };
      const dupKey = externalKey(env, branchId, "sales", saleDataForKey);
      if (dupKey) {
        const dup = await findByExternalKey(ctx, dupKey);
        if (dup) {
          await syncLog(ctx, "Duplicate prevented", `Dispenser txn ${args.externalId} already recorded as sale #${dup.id}; stock NOT deducted again.`, simulated, branchId, env);
          ctx.invalidateQueries();
          return { ok: true, duplicate: true, saleId: dup.id, amount: dup.amount, tankTitle: String(parseData(dup)["tank"] ?? ""), tankStockAfter: 0, message: "Duplicate transaction — already recorded, stock not deducted again." };
        }
      }
      // Strict mapping resolution. No arbitrary product-tank fallback.
      // Developer staging (incl. simulator) maps against demo tanks only, so
      // production tank titles/stock are never read or returned.
      const mappingEnv: Env = env === "demo" || actor?.developer ? "demo" : "production";
      const dispensers = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "dispenser"), eq(schema.records.environment, mappingEnv),
        eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
      ));
      const nozzleIdsOf = (r: Row) => {
        const d = parseData(r);
        return [d["orpakNozzleIds"], d["nozzles"], d["orpakNozzleId"], d["nozzle"]]
          .flatMap((v) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean));
      };
      const matches = dispensers.filter((r) => nozzleIdsOf(r).includes(args.nozzle)
        && (!args.dispenserId || [parseData(r)["code"], parseData(r)["dispenserId"], parseData(r)["du"], parseData(r)["duId"], r.title]
          .map((v) => String(v ?? "")).includes(args.dispenserId)));
      let tankTitle = args.tankTitle.trim();
      let dispenserTitle = "";
      if (matches.length > 1) {
        const tanksNamed = [...new Set(matches.map((r) => String(parseData(r)[`tank_${args.nozzle}`] ?? parseData(r)["tank"] ?? "")))];
        if (tanksNamed.length > 1) throw new Error(`Ambiguous nozzle mapping: nozzle ${args.nozzle} maps to multiple tanks (${tanksNamed.join(", ")}). Fix Dispenser & Nozzle register; event rejected, no stock deducted.`);
      }
      const dispenser = matches[0];
      if (dispenser) {
        const d = parseData(dispenser);
        dispenserTitle = dispenser.title;
        const mappedTank = String(d[`tank_${args.nozzle}`] ?? d["tank"] ?? "").trim();
        const mappedProduct = String(d[`product_${args.nozzle}`] ?? d["product"] ?? dispenser.product ?? "").trim();
        if (mappedProduct && mappedProduct !== args.product) {
          throw new Error(`Nozzle/product mismatch: nozzle ${args.nozzle} is mapped to ${mappedProduct}, event product is ${args.product}. Event rejected, no stock deducted.`);
        }
        if (tankTitle && mappedTank && tankTitle !== mappedTank) {
          throw new Error(`Tank mapping conflict: nozzle ${args.nozzle} is mapped to ${mappedTank}, event specifies ${tankTitle}. Event rejected.`);
        }
        tankTitle = mappedTank || tankTitle;
      }
      if (!simulated && args.source !== "manual" && !dispenser) {
        throw new Error(`Unmapped Orpak nozzle ${args.nozzle}: no dispenser register entry with this exact nozzle ID in branch ${branchId}. Event rejected; register the nozzle→product→tank mapping first. No fallback tank was used.`);
      }
      if (!tankTitle) {
        throw new Error(`No tank mapped for nozzle ${args.nozzle} (${args.product}). Select/map the exact tank first; no arbitrary fallback tank is used and no stock was deducted.`);
      }
      const [tank] = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "tank"), eq(schema.records.title, tankTitle),
        eq(schema.records.environment, mappingEnv), eq(schema.records.branchId, branchId),
        isNull(schema.records.deletedAt),
      )).limit(1);
      if (!tank) throw new Error(`Mapped tank not found: ${tankTitle} (${mappingEnv}, branch ${branchId}). Event rejected, no stock deducted.`);
      if (tank.product !== args.product) {
        throw new Error(`Tank/product mismatch: tank ${tank.title} contains ${tank.product || "unrecorded product"}, event product is ${args.product}. A ${args.product} transaction can deduct only from its configured ${args.product} tank. Event rejected.`);
      }
      const [productRow] = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "products"), eq(schema.records.product, args.product),
        eq(schema.records.status, "Active"), eq(schema.records.environment, mappingEnv),
        eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
      )).limit(1);
      const configuredPrice = args.price && args.price > 0 ? args.price
        : productRow ? Number(parseData(productRow)["price"] ?? productRow.amount) || productRow.amount : 0;
      const hasReportedAmount = args.amount !== undefined && args.amount > 0;
      if (!configuredPrice && !hasReportedAmount) {
        throw new Error(`No price configured for ${args.product} and no Orpak-reported amount supplied. Set the price in Fuel Products & Prices first.`);
      }
      const amount = hasReportedAmount ? Math.round((args.amount ?? 0) * 100) / 100
        : Math.round(args.litres * configuredPrice * 100) / 100;
      const price = configuredPrice || Math.round((amount / args.litres) * 10000) / 10000;
      const amountVariance = hasReportedAmount && configuredPrice
        ? Math.round((amount - args.litres * configuredPrice) * 100) / 100 : 0;
      const today = /^\d{4}-\d{2}-\d{2}/.test(args.completedAt) ? args.completedAt.slice(0, 10) : new Date().toISOString().slice(0, 10);
      const stockAfter = Math.round((tank.qty - args.litres) * 100) / 100;
      const saleData: DataMap = {
        externalId: args.externalId, nozzle: args.nozzle,
        orpakNozzleId: args.source === "orpak" ? args.nozzle : "",
        dispenserId: args.dispenserId, dispenser: dispenserTitle, tank: tank.title, tankId: tank.id,
        stationId: args.stationId || (sets.get("stationId") || CONFIRMED_PROFILE["stationId"] || ""),
        branchId, price, amountSource: hasReportedAmount ? "orpak-reported" : "litres x configured price",
        amountVariance, meterBefore: args.meterBefore ?? "", meterAfter: args.meterAfter ?? "",
        completedAt: args.completedAt, attendant: args.attendant, shift: args.shift,
        presetMode: args.presetMode, presetAmount: args.presetAmount ?? "", presetLitres: args.presetLitres ?? "",
        source: args.source, simulated: simulated ? 1 : 0, paymentMode: args.paymentMode,
        vehicle: args.vehicle, auto: args.source === "manual" ? 0 : 1, stockApplied: simulated ? 0 : 1,
        stockAppliedDelta: simulated ? 0 : -args.litres,
      };
      const statements: BatchItem<"sqlite">[] = [
        db.insert(schema.records).values(recordValues({
          module: "sales", title: `${simulated ? "[SIMULATOR] " : ""}${args.product} — Nozzle ${args.nozzle}`,
          date: today, qty: args.litres, amount, status: simulated ? "Simulator" : "Completed",
          party: args.paymentMode, product: args.product, data: saleData, environment: env, branchId,
        })),
      ];
      if (args.meterBefore !== undefined || args.meterAfter !== undefined) {
        statements.push(db.insert(schema.records).values(recordValues({
          module: "meter", title: `${simulated ? "[SIMULATOR] " : ""}${args.product} — Nozzle ${args.nozzle} (${args.source === "orpak" ? "Orpak meter" : "meter"})`,
          date: today, qty: args.litres, amount, status: simulated ? "Simulator" : "Recorded",
          party: args.shift || args.attendant, product: args.product,
          data: {
            externalId: args.externalId, nozzle: args.nozzle, dispenserId: args.dispenserId, tank: tank.title,
            opening: args.meterBefore ?? "", closing: args.meterAfter ?? "", testing: 0, price,
            source: args.source, simulated: simulated ? 1 : 0, branchId,
          },
          environment: env, branchId,
        })));
      }
      if (!simulated) {
        // Atomic conditional deduction from the exact mapped tank only.
        statements.push(db.update(schema.records).set({
          qty: sql`round(${schema.records.qty} - ${args.litres}, 2)`,
          status: sql`CASE WHEN CAST(COALESCE(json_extract(${schema.records.data}, '$.capacity'), 0) AS REAL) > 0
            AND (${schema.records.qty} - ${args.litres}) / CAST(json_extract(${schema.records.data}, '$.capacity') AS REAL) < 0.3
            THEN 'Low stock' ELSE 'OK' END`,
          version: sql`${schema.records.version} + 1`,
          lastMutationId: randomHex(16), updatedAt: new Date(),
        }).where(and(
          eq(schema.records.id, tank.id), eq(schema.records.product, args.product),
          eq(schema.records.environment, mappingEnv), eq(schema.records.branchId, branchId),
          isNull(schema.records.deletedAt),
        )));
      }
      if (args.paymentMode === "Credit") {
        statements.push(db.insert(schema.records).values(recordValues({
          module: "creditslips", title: `${simulated ? "[SIMULATOR] " : ""}Credit sale — Nozzle ${args.nozzle}`,
          date: today, qty: args.litres, amount, status: simulated ? "Simulator" : "Open",
          party: args.vehicle || "Credit customer (assign party)", product: args.product,
          data: { externalId: args.externalId, vehicle: args.vehicle, simulated: simulated ? 1 : 0, source: args.source, branchId },
          environment: env, branchId,
        })));
      }
      statements.push(db.insert(schema.records).values(recordValues({
        module: "synclog",
        title: `${simulated ? "[SIMULATOR] " : ""}${simulated ? "Simulator dispenser txn" : "Dispenser txn recorded"}`,
        date: today, status: simulated ? "Simulator" : "Logged",
        data: {
          detail: `${args.externalId}: ${args.litres} L ${args.product} via nozzle ${args.nozzle} = ₹${amount}; tank ${tank.title}${simulated ? " (production stock NOT touched)" : ` stock now approx ${stockAfter} L`}. Source: ${args.source}.`,
          at: new Date().toISOString(), simulated: simulated ? 1 : 0, branchId,
        },
        environment: env, branchId,
      })));
      statements.push(db.insert(schema.records).values(auditValues(
        simulated ? "Simulator transaction" : "Auto fuel sale",
        `${args.product} ${args.litres}L nozzle ${args.nozzle} tank ${tank.title} (${args.source})`,
        actor?.user ?? "gateway", env, branchId,
      )));
      if (Math.abs(amountVariance) > 1) {
        statements.push(db.insert(schema.records).values(recordValues({
          module: "notifications",
          title: `${simulated ? "[SIMULATOR] " : ""}Orpak amount variance on txn ${args.externalId}`.slice(0, 200),
          date: today, status: "Unread",
          data: { detail: `Reported ${amount} vs ${args.litres} L x ${configuredPrice}. Orpak amount kept.`, simulated: simulated ? 1 : 0 },
          environment: env, branchId,
        })));
      }
      if (!simulated && stockAfter < 0) {
        statements.push(db.insert(schema.records).values(recordValues({
          module: "notifications",
          title: `NEGATIVE calculated stock: ${tank.title} at ${stockAfter} L`.slice(0, 200),
          date: today, status: "Unread",
          data: { detail: "Check mapping/intake immediately.", simulated: 0 },
          environment: env, branchId,
        })));
      }
      try {
        await runBatch(ctx, statements);
      } catch (e) {
        if (isUniqueError(e) && dupKey) {
          const dup = await findByExternalKey(ctx, dupKey);
          if (dup) {
            ctx.invalidateQueries();
            return { ok: true, duplicate: true, saleId: dup.id, amount: dup.amount, tankTitle: String(parseData(dup)["tank"] ?? ""), tankStockAfter: 0, message: "Duplicate transaction — already recorded, stock not deducted again." };
          }
        }
        throw e;
      }
      if (!simulated && args.source !== "manual") await clearAuthFailure(ctx, "orpak");
      const sale = dupKey ? await findByExternalKey(ctx, dupKey) : undefined;
      const [tankAfter] = await db.select().from(schema.records).where(eq(schema.records.id, tank.id)).limit(1);
      ctx.invalidateQueries();
      return {
        ok: true, duplicate: false, saleId: sale?.id ?? 0, amount, tankTitle: tank.title,
        tankStockAfter: simulated ? tank.qty : (tankAfter?.qty ?? stockAfter),
        message: simulated
          ? `SIMULATOR transaction recorded in isolated simulator environment. Production tank ${tank.title} was NOT deducted (still ${tank.qty} L).`
          : args.source === "orpak"
            ? "Orpak completed transaction recorded read-only; sale, meter and exact mapped tank updated atomically."
            : "Sale recorded and exact mapped tank stock deducted atomically.",
      };
    },
  }),

  ingestNozzleStatus: defineAction({
    description: "Ingests live nozzle status from authorized Orpak gateway or isolated simulator; state only, never deducts stock.",
    request: z.object({
      nozzle: z.string().trim().min(1).max(40),
      product: z.string().trim().max(80).default(""),
      dispenserId: z.string().trim().max(80).default(""),
      fuelingStatus: z.enum(["idle", "fueling", "paused", "error", "unknown"]).default("unknown"),
      presetMode: z.enum(["preset", "non-preset", "unknown"]).default("unknown"),
      presetAmount: z.number().nonnegative().max(100000000).optional(),
      presetLitres: z.number().nonnegative().max(100000).optional(),
      currentLitres: z.number().nonnegative().max(100000).default(0),
      currentAmount: z.number().nonnegative().max(100000000).default(0),
      observedAt: z.string().max(40).default(""),
      branchId: z.string().trim().max(60).default("main"),
      source: z.enum(["orpak", "fcc", "gateway", "simulator"]),
      simulated: z.boolean().default(false),
      gatewayToken: z.string().optional(), adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const simulated = args.simulated || args.source === "simulator";
      if (simulated) await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      else await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "orpak");
      const db = ctx.db<typeof schema>();
      const env: Env = simulated ? "simulator" : "production";
      const branchId = args.branchId || "main";
      const observedAt = args.observedAt || new Date().toISOString();
      const data: DataMap = {
        externalId: args.nozzle, nozzle: args.nozzle,
        orpakNozzleId: args.source === "orpak" ? args.nozzle : "",
        product: args.product, dispenserId: args.dispenserId, fuelingStatus: args.fuelingStatus,
        presetMode: args.presetMode, presetAmount: args.presetAmount ?? "", presetLitres: args.presetLitres ?? "",
        currentLitres: args.currentLitres, currentAmount: args.currentAmount, observedAt,
        source: args.source, simulated: simulated ? 1 : 0, branchId,
      };
      const values = recordValues({
        module: "nozzlestatus", title: `${simulated ? "[SIMULATOR] " : ""}Nozzle ${args.nozzle} status`,
        date: observedAt.slice(0, 10), qty: args.currentLitres, amount: args.currentAmount,
        status: simulated ? "Simulator" : args.fuelingStatus === "fueling" ? "Fueling" : args.fuelingStatus === "idle" ? "Idle" : "Reported",
        product: args.product, data, environment: env, branchId,
      });
      const key = values.externalKey ?? "";
      const existing = key ? await findByExternalKey(ctx, key) : undefined;
      if (existing) {
        await db.update(schema.records).set({ ...values, version: existing.version + 1, updatedAt: new Date() })
          .where(eq(schema.records.id, existing.id));
      } else {
        try { await db.insert(schema.records).values(values); } catch (e) {
          if (!isUniqueError(e) || !key) throw e;
          const row = await findByExternalKey(ctx, key);
          if (row) await db.update(schema.records).set({ ...values, version: row.version + 1, updatedAt: new Date() }).where(eq(schema.records.id, row.id));
        }
      }
      if (!simulated) await clearAuthFailure(ctx, "orpak");
      ctx.invalidateQueries();
      return { ok: true, message: simulated
        ? `SIMULATOR nozzle status recorded for ${args.nozzle} (${args.fuelingStatus}) — isolated test state, not a real fueling event.`
        : `Nozzle ${args.nozzle} status recorded from ${args.source}: ${args.fuelingStatus}.` };
    },
  }),

  ingestAtgReading: defineAction({
    description: "Ingests ATG/Orpak/manual tank inventory with duplicate prevention and variance reconciliation; simulator readings never change production stock.",
    request: z.object({
      externalId: z.string().trim().min(1).max(120),
      tankTitle: z.string().trim().min(1).max(160),
      physicalLitres: z.number().nonnegative().max(1000000),
      dipCm: z.number().nonnegative().max(10000).default(0),
      temperatureC: z.number().min(-20).max(80).optional(),
      tankExternalId: z.string().trim().max(80).default(""),
      ullageLitres: z.number().nonnegative().max(1000000).optional(),
      waterLitres: z.number().nonnegative().max(100000).optional(),
      observedAt: z.string().max(40).default(""),
      applyPhysical: z.boolean().default(false),
      branchId: z.string().trim().max(60).default("main"),
      source: z.enum(["orpak", "atg", "gateway", "manual", "simulator"]),
      simulated: z.boolean().default(false),
      gatewayToken: z.string().optional(), adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({
      ok: z.boolean(), duplicate: z.boolean(), calculated: z.number(), physical: z.number(),
      variance: z.number(), variancePct: z.number(), alert: z.boolean(), message: z.string(),
    }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const simulated = args.simulated || args.source === "simulator";
      let actor: Actor | null = null;
      if (simulated) actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      else if (args.source === "manual") {
        actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager", "Fuel Operator", "Inventory Manager"] });
      } else await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "atg");
      if (args.applyPhysical && !simulated) {
        actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager"] });
      }
      const db = ctx.db<typeof schema>();
      const sets = await loadSettings(ctx);
      const demoMode = sets.get("demo") === "on";
      const env: Env = simulated ? "simulator" : (demoMode || actor?.developer) && args.source === "manual" ? "demo" : "production";
      if (actor) assertStagingOnly(actor, env);
      const tankEnv: Env = env === "demo" || actor?.developer ? "demo" : "production";
      const branchId = actor && actor.branchId !== "all" ? actor.branchId : (args.branchId || "main");
      const dupKey = externalKey(env, branchId, "dip", { externalId: args.externalId });
      if (dupKey && await findByExternalKey(ctx, dupKey)) {
        await syncLog(ctx, "Duplicate prevented", `ATG reading ${args.externalId} already recorded.`, simulated, branchId, env);
        ctx.invalidateQueries();
        return { ok: true, duplicate: true, calculated: 0, physical: args.physicalLitres, variance: 0, variancePct: 0, alert: false, message: "Duplicate ATG reading ignored." };
      }
      const tanks = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "tank"), eq(schema.records.environment, tankEnv),
        eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
      ));
      const tank = tanks.find((r) => r.title === args.tankTitle)
        ?? (args.tankExternalId ? tanks.find((r) => String(parseData(r)["orpakTankId"] ?? "") === args.tankExternalId
          || String(parseData(r)["externalTankId"] ?? "") === args.tankExternalId) : undefined);
      if (!tank) throw new Error(`Tank not found: ${args.tankTitle}. Register/map it in Fuel Tank first.`);
      const threshold = Number(sets.get("varianceThresholdPct") ?? "0.5") || 0.5;
      const calculated = tank.qty;
      const variance = Math.round((args.physicalLitres - calculated) * 100) / 100;
      const variancePct = calculated ? Math.round((variance / calculated) * 10000) / 100 : 0;
      const alert = Math.abs(variancePct) > threshold;
      const today = new Date().toISOString().slice(0, 10);
      const statements: BatchItem<"sqlite">[] = [
        db.insert(schema.records).values(recordValues({
          module: "dip", title: `${simulated ? "[SIMULATOR] " : ""}${tank.title} ${args.source === "manual" ? "manual dip" : args.source === "orpak" ? "Orpak inventory" : "ATG reading"}`,
          date: today, product: tank.product, qty: args.physicalLitres, status: alert ? "Variance" : "Recorded",
          data: {
            externalId: args.externalId, tank: tank.title, tankExternalId: args.tankExternalId,
            orpakTankId: args.source === "orpak" ? args.tankExternalId : "", dipCm: args.dipCm,
            bookStock: calculated, physical: args.physicalLitres, variance, variancePct,
            temperatureC: args.temperatureC ?? "", ullageLitres: args.ullageLitres ?? "",
            waterLitres: args.waterLitres ?? "", observedAt: args.observedAt || new Date().toISOString(),
            source: args.source, simulated: simulated ? 1 : 0, branchId,
          },
          environment: env, branchId,
        })),
        db.insert(schema.records).values(recordValues({
          module: "stockrecon", title: `${simulated ? "[SIMULATOR] " : ""}${tank.title} reconciliation`,
          date: today, product: tank.product, qty: variance, status: alert ? "Variance" : "OK",
          data: {
            externalId: args.externalId, tank: tank.title, opening: calculated, received: 0, dispensed: 0,
            physical: args.physicalLitres, variancePct, source: args.source, simulated: simulated ? 1 : 0, branchId,
          },
          environment: env, branchId,
        })),
      ];
      if (args.applyPhysical && !simulated) {
        statements.push(db.update(schema.records).set({
          qty: args.physicalLitres, version: sql`${schema.records.version} + 1`,
          lastMutationId: randomHex(16), updatedAt: new Date(),
        }).where(and(eq(schema.records.id, tank.id), eq(schema.records.version, tank.version), isNull(schema.records.deletedAt))));
      }
      statements.push(db.insert(schema.records).values(recordValues({
        module: "synclog", title: `${simulated ? "[SIMULATOR] " : ""}${simulated ? "Simulator ATG reading" : "ATG reading reconciled"}`,
        date: today, status: simulated ? "Simulator" : "Logged",
        data: {
          detail: `${tank.title}: physical ${args.physicalLitres} L vs calculated ${calculated} L, variance ${variance} L (${variancePct}%). Source: ${args.source}${simulated ? "; production stock NOT touched" : args.applyPhysical ? "; physical applied by authorized manager" : "; stock not overwritten"}.`,
          at: new Date().toISOString(), simulated: simulated ? 1 : 0, branchId,
        },
        environment: env, branchId,
      })));
      if (alert) {
        statements.push(db.insert(schema.records).values(recordValues({
          module: "notifications",
          title: `${simulated ? "[SIMULATOR] " : ""}Stock variance ${variance} L (${variancePct}%) on ${tank.title}`.slice(0, 200),
          date: today, status: "Unread",
          data: { detail: `Physical ${args.physicalLitres} L vs calculated ${calculated} L. Investigate before adjusting.`, simulated: simulated ? 1 : 0 },
          environment: env, branchId,
        })));
      }
      try { await runBatch(ctx, statements); } catch (e) {
        if (isUniqueError(e)) return { ok: true, duplicate: true, calculated, physical: args.physicalLitres, variance, variancePct, alert, message: "Duplicate ATG reading ignored." };
        throw e;
      }
      if (!simulated && args.source !== "manual") await clearAuthFailure(ctx, "atg");
      ctx.invalidateQueries();
      return {
        ok: true, duplicate: false, calculated, physical: args.physicalLitres, variance, variancePct, alert,
        message: simulated
          ? "SIMULATOR ATG reading recorded in isolation; production stock was NOT changed."
          : alert ? `Variance ${variance} L (${variancePct}%) exceeds ${threshold}% threshold — alert raised, stock NOT auto-adjusted.`
          : "Physical and calculated stock reconciled within threshold.",
      };
    },
  }),

  ingestUpiPayment: defineAction({
    description: "Ingests verified merchant UPI payments with duplicate prevention; simulator payments are isolated and never affect production balances.",
    request: z.object({
      txnRef: z.string().trim().min(1).max(120),
      amount: z.number().positive().max(10000000),
      provider: z.string().trim().max(80).default(""),
      payerVpa: z.string().max(120).default(""),
      paymentStatus: z.enum(["success", "failed", "pending"]).default("success"),
      verified: z.boolean().default(false),
      verification: z.enum(["webhook-signature", "gateway", "manual", "simulator", "none"]).default("none"),
      branchId: z.string().trim().max(60).default("main"),
      source: z.enum(["webhook", "gateway", "manual", "simulator"]),
      simulated: z.boolean().default(false),
      gatewayToken: z.string().optional(), adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({
      ok: z.boolean(), duplicate: z.boolean(), matched: z.boolean(),
      matchedSaleId: z.number(), status: z.string(), message: z.string(),
    }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const simulated = args.simulated || args.source === "simulator" || args.verification === "simulator";
      let actor: Actor | null = null;
      if (simulated) actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      else if (args.source === "webhook" || args.source === "gateway") {
        await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "razorpay");
      } else {
        actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager", "Accountant", "Cashier"] });
      }
      const sets = await loadSettings(ctx);
      const providerConfigured = Boolean(sets.get("upiProvider") || sets.get("razorpayConfigured") === "1");
      const trulyVerified = !simulated && args.verified && (
        (["webhook-signature", "gateway"].includes(args.verification) && providerConfigured)
        || (args.verification === "manual" && Boolean(actor))
      );
      if (!simulated && args.verified && ["webhook-signature", "gateway"].includes(args.verification) && !providerConfigured) {
        throw new Error("Verified webhook rejected: no UPI/Razorpay provider is configured. Configure the provider and signature verification at the gateway first.");
      }
      const db = ctx.db<typeof schema>();
      const demoMode = sets.get("demo") === "on";
      const env: Env = simulated ? "simulator" : (demoMode || actor?.developer) && args.source === "manual" ? "demo" : "production";
      if (actor) assertStagingOnly(actor, env);
      const branchId = actor && actor.branchId !== "all" ? actor.branchId : (args.branchId || "main");
      const dupKey = externalKey(env, branchId, "upi", { ref: args.txnRef });
      if (dupKey) {
        const dup = await findByExternalKey(ctx, dupKey);
        if (dup) {
          await syncLog(ctx, "Duplicate prevented", `UPI txn ${args.txnRef} already in ledger (#${dup.id}); not credited twice.`, simulated, branchId, env);
          ctx.invalidateQueries();
          return { ok: true, duplicate: true, matched: dup.status === "Matched", matchedSaleId: Number(parseData(dup)["matchedSaleId"] ?? 0) || 0, status: dup.status, message: "Duplicate UPI reference — already recorded, not credited again." };
        }
      }
      const today = new Date().toISOString().slice(0, 10);
      let matchedSaleId = 0;
      let candidate: Row | undefined;
      if (args.paymentStatus === "success" && (trulyVerified || simulated)) {
        const candidates = await db.select().from(schema.records).where(and(
          inArray(schema.records.module, ["sales", "pos"]),
          eq(schema.records.environment, env), eq(schema.records.branchId, branchId),
          eq(schema.records.date, today), isNull(schema.records.deletedAt),
        )).orderBy(asc(schema.records.id)).limit(200);
        candidate = candidates.find((r) => Math.abs(r.amount - args.amount) < 0.01 && !parseData(r)["paymentRef"]);
      }
      const initialStatus = args.paymentStatus === "failed" ? "Failed"
        : simulated ? "Simulator unmatched"
        : trulyVerified ? "Unmatched" : "Unmatched";
      try {
        await db.insert(schema.records).values(recordValues({
          module: "upi", title: `${simulated ? "[SIMULATOR] " : ""}UPI ${args.txnRef}`,
          date: today, amount: args.amount, status: initialStatus, party: args.provider || "UPI",
          data: {
            ref: args.txnRef, mode: "UPI", provider: args.provider, payerVpa: args.payerVpa,
            verified: trulyVerified ? 1 : 0,
            verification: simulated ? "simulator (NOT real)" : args.verification,
            source: args.source, simulated: simulated ? 1 : 0, matchedSaleId: 0, settled: 0, branchId,
            receivedAt: new Date().toISOString(),
          },
          environment: env, branchId,
        }));
      } catch (e) {
        if (isUniqueError(e) && dupKey) {
          const dup = await findByExternalKey(ctx, dupKey);
          if (dup) return { ok: true, duplicate: true, matched: dup.status === "Matched", matchedSaleId: Number(parseData(dup)["matchedSaleId"] ?? 0) || 0, status: dup.status, message: "Duplicate UPI reference — already recorded, not credited again." };
        }
        throw e;
      }
      if (candidate) {
        const updated = await db.update(schema.records).set({
          data: JSON.stringify({ ...parseData(candidate), paymentRef: args.txnRef, paymentMode: "UPI" }),
          version: sql`${schema.records.version} + 1`, updatedAt: new Date(),
        }).where(and(
          eq(schema.records.id, candidate.id),
          sql`COALESCE(json_extract(${schema.records.data}, '$.paymentRef'), '') = ''`,
          isNull(schema.records.deletedAt),
        )).returning({ id: schema.records.id });
        if (updated.length) matchedSaleId = candidate.id;
      }
      const status = args.paymentStatus === "failed" ? "Failed"
        : simulated ? (matchedSaleId ? "Simulator matched" : "Simulator unmatched")
        : trulyVerified && matchedSaleId ? "Matched" : "Unmatched";
      const upiRow = dupKey ? await findByExternalKey(ctx, dupKey) : undefined;
      if (upiRow) {
        await db.update(schema.records).set({
          status, version: upiRow.version + 1, updatedAt: new Date(),
          data: JSON.stringify({ ...parseData(upiRow), matchedSaleId }),
        }).where(eq(schema.records.id, upiRow.id));
      }
      if (!simulated && args.paymentStatus === "success" && !trulyVerified) {
        await notify(ctx, `Unverified UPI ₹${args.amount} (${args.txnRef}) held as Unmatched — verify via provider webhook/statement before treating as received.`, false, branchId, env);
      }
      await syncLog(ctx, simulated ? "Simulator UPI payment" : "UPI payment recorded",
        `${args.txnRef}: ₹${args.amount}, status ${status}, verified=${trulyVerified}, matchedSale=${matchedSaleId || "none"}.`, simulated, branchId, env);
      if (!simulated && (args.source === "webhook" || args.source === "gateway")) await clearAuthFailure(ctx, "razorpay");
      ctx.invalidateQueries();
      return {
        ok: true, duplicate: false, matched: Boolean(matchedSaleId), matchedSaleId, status,
        message: simulated ? "SIMULATOR payment recorded in isolation — NOT a real payment and production balances were not changed."
          : trulyVerified ? (matchedSaleId ? "Verified payment matched to sale and added to ledger." : "Verified payment added to ledger; no equal-amount sale found today — reconcile manually.")
          : "Payment held as Unmatched until verified by provider webhook/statement.",
      };
    },
  }),

  ingestSettlement: defineAction({
    description: "Reconciles a bank/provider settlement against same-environment UPI entries; simulator settlements never settle production payments.",
    request: z.object({
      settlementId: z.string().trim().min(1).max(120),
      provider: z.string().trim().max(80).default(""),
      totalAmount: z.number().nonnegative().max(100000000),
      txnRefs: z.array(z.string().max(120)).max(500).default([]),
      bankAccount: z.string().max(120).default(""),
      branchId: z.string().trim().max(60).default("main"),
      simulated: z.boolean().default(false),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({
      ok: z.boolean(), duplicate: z.boolean(), matchedCount: z.number(),
      matchedAmount: z.number(), variance: z.number(), message: z.string(),
    }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const actor = args.simulated
        ? await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken)
        : await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager", "Accountant"] });
      const db = ctx.db<typeof schema>();
      const env: Env = args.simulated ? "simulator" : actor.developer ? "demo" : "production";
      const branchId = actor.branchId !== "all" ? actor.branchId : (args.branchId || "main");
      const dupKey = externalKey(env, branchId, "bank", { settlementId: args.settlementId });
      if (dupKey && await findByExternalKey(ctx, dupKey)) {
        return { ok: true, duplicate: true, matchedCount: 0, matchedAmount: 0, variance: 0, message: "Settlement already recorded — duplicate prevented." };
      }
      let matchedCount = 0;
      let matchedAmount = 0;
      for (const ref of [...new Set(args.txnRefs)]) {
        const key = externalKey(env, branchId, "upi", { ref });
        if (!key) continue;
        const row = await findByExternalKey(ctx, key);
        if (!row || Number(parseData(row)["settled"] ?? 0) === 1) continue;
        const updated = await db.update(schema.records).set({
          status: args.simulated ? row.status : "Settled",
          data: JSON.stringify({ ...parseData(row), settled: 1, settlementId: args.settlementId }),
          version: sql`${schema.records.version} + 1`, updatedAt: new Date(),
        }).where(and(
          eq(schema.records.id, row.id),
          sql`CAST(COALESCE(json_extract(${schema.records.data}, '$.settled'), 0) AS INTEGER) = 0`,
        )).returning({ id: schema.records.id });
        if (updated.length) { matchedCount++; matchedAmount += row.amount; }
      }
      matchedAmount = Math.round(matchedAmount * 100) / 100;
      const variance = Math.round((args.totalAmount - matchedAmount) * 100) / 100;
      try {
        await db.insert(schema.records).values(recordValues({
          module: "bank", title: `${args.simulated ? "[SIMULATOR] " : ""}Settlement ${args.settlementId}`,
          date: new Date().toISOString().slice(0, 10), amount: args.totalAmount,
          status: args.simulated ? "Simulator" : variance === 0 ? "Settled" : "Variance",
          party: args.bankAccount || args.provider,
          data: {
            settlementId: args.settlementId, provider: args.provider, matchedCount, matchedAmount,
            variance, simulated: args.simulated ? 1 : 0, branchId,
          },
          environment: env, branchId,
        }));
      } catch (e) {
        if (isUniqueError(e)) return { ok: true, duplicate: true, matchedCount, matchedAmount, variance, message: "Settlement already recorded — duplicate prevented." };
        throw e;
      }
      if (variance !== 0 && !args.simulated) {
        await notify(ctx, `Settlement ${args.settlementId} variance ₹${variance} (bank ₹${args.totalAmount} vs ledger ₹${matchedAmount}).`, false, branchId, env);
      }
      await syncLog(ctx, args.simulated ? "Simulator settlement" : "Settlement reconciled",
        `${args.settlementId}: ${matchedCount} txns, ₹${matchedAmount} matched, variance ₹${variance}.`, args.simulated, branchId, env);
      ctx.invalidateQueries();
      return {
        ok: true, duplicate: false, matchedCount, matchedAmount, variance,
        message: args.simulated ? "SIMULATOR settlement recorded in isolation; production UPI/bank balances were not changed."
          : variance === 0 ? "Settlement fully reconciled with UPI ledger."
          : `Settlement recorded with variance ₹${variance} — investigate unmatched items.`,
      };
    },
  }),

  deviceHeartbeat: defineAction({
    description: "Records a gateway-authenticated device heartbeat; simulator heartbeats are isolated and cannot mark a real device online.",
    request: z.object({
      deviceCode: z.string().trim().min(1).max(80),
      status: z.enum(["Online", "Offline", "Error", "Simulator"]).default("Online"),
      detail: z.string().max(300).default(""),
      branchId: z.string().trim().max(60).default("main"),
      simulated: z.boolean().default(false),
      gatewayToken: z.string().optional(), adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const simulated = args.simulated || args.status === "Simulator";
      const db = ctx.db<typeof schema>();
      const branchId = args.branchId || "main";
      if (simulated) {
        await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
        const code = `SIM-${args.deviceCode.toUpperCase()}`;
        const key = externalKey("simulator", branchId, "devices", { code });
        const existing = key ? await findByExternalKey(ctx, key) : undefined;
        const values = recordValues({
          module: "devices", title: `[SIMULATOR] ${args.deviceCode}`,
          date: new Date().toISOString().slice(0, 10), status: "Simulator",
          data: {
            code, kind: "Simulator", adapter: "Built-in labelled simulator",
            endpoint: "This app (testing only)", lastSeen: new Date().toISOString(),
            lastDetail: args.detail, simulated: 1, branchId,
          },
          environment: "simulator", branchId,
        });
        if (existing) {
          await db.update(schema.records).set({ ...values, version: existing.version + 1, updatedAt: new Date() })
            .where(eq(schema.records.id, existing.id));
        } else await db.insert(schema.records).values(values);
        ctx.invalidateQueries();
        return { ok: true, message: "Simulator heartbeat recorded in isolation; no real device was marked online." };
      }
      const code = args.deviceCode.toUpperCase();
      const service = code.startsWith("ORPAK") ? "orpak" : code.startsWith("ATG") ? "atg"
        : code.startsWith("TALLY") ? "tally" : code.startsWith("GVR") || code.startsWith("DU") ? "dispenser" : "cloud";
      await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, service);
      const key = externalKey("production", branchId, "devices", { code });
      const device = key ? await findByExternalKey(ctx, key) : undefined;
      if (!device) throw new Error(`Device ${code} is not registered in production branch ${branchId}. Add it in Hardware & Integrations first.`);
      const wasOffline = device.status !== "Online";
      const data = { ...parseData(device), lastSeen: new Date().toISOString(), lastDetail: args.detail, simulated: 0, branchId };
      await db.update(schema.records).set({
        status: args.status, data: JSON.stringify(data),
        version: device.version + 1, lastMutationId: randomHex(16), updatedAt: new Date(),
      }).where(eq(schema.records.id, device.id));
      if (args.status !== "Online") await notify(ctx, `Hardware alert: ${device.title} (${code}) reported ${args.status}. ${args.detail}`, false, branchId);
      if (args.status === "Online" && wasOffline) await syncLog(ctx, "Device back online", `${device.title} (${code}) heartbeat received.`, false, branchId);
      await clearAuthFailure(ctx, service);
      ctx.invalidateQueries();
      return { ok: true, message: `Heartbeat recorded for ${code}.` };
    },
  }),

  generateGatewayToken: defineAction({
    description: "Generates/rotates the local gateway token (Owner/Admin only; shown once, stored hashed).",
    request: z.object({ adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({ token: z.string() }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      assertNotDeveloper(actor, "generate or rotate the production gateway token");
      const token = `ppgw_${randomHex(32)}`;
      await setSetting(ctx, "adminGatewayHash", await sha256(token));
      await setSetting(ctx, "gatewayTokenCreatedAt", new Date().toISOString());
      await audit(ctx, "Gateway token generated", "Local integration gateway token rotated", actor.user);
      ctx.invalidateQueries();
      return { token };
    },
  }),

  saveIntegrationConfig: defineAction({
    description: "Saves allowlisted Hardware & Integrations configuration (Owner/Branch Manager only; secrets are rejected).",
    request: z.object({
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
      values: z.record(z.string().max(60), z.string().max(200000)),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { roles: ["Owner", "Branch Manager"] });
      assertNotDeveloper(actor, "change station/integration configuration");
      const allowed = /^(oilCompany|stationName|stationId|hwDispenserMake|hwDispenserModel|hwNozzleCount|hwAutomation|orpakVersion|orpakDbId|orpakPhase|orpakProduct|orpakInterface|orpakLicense|orpakAuthorization|orpakNetwork|atgAvailable|monitoringPortal|hardwareVendor|nozzle[12](Id|Product|Tank)|merchantVpa|merchantName|upiProvider|razorpayConfigured|razorpayKeyId|intModeFuel|intModePay|varianceThresholdPct|readinessChecklist|licensePlan|licensee|licenseExpiry|licenseSeats|ioclFeedConfigured)$/;
      for (const [key, value] of Object.entries(args.values)) {
        if (!allowed.test(key)) throw new Error(`Integration setting ${key} is not allowlisted.`);
        if (/secret|password|token/i.test(key)) throw new Error("Secrets must stay in the local gateway/provider, never in Pump Power settings.");
        await setSetting(ctx, key, value);
      }
      await audit(ctx, "Integration config saved", Object.keys(args.values).join(", "), actor.user);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  purgeSimulator: defineAction({
    description: "Deletes only simulator-environment records; production stock/balances are never restored or changed because simulator never touched them.",
    request: z.object({ adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({ removed: z.number(), restoredLitres: z.number() }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db.delete(schema.records)
        .where(eq(schema.records.environment, "simulator"))
        .returning({ id: schema.records.id });
      await audit(ctx, "Simulator data purged", `${rows.length} simulator records removed; production data untouched`, actor.user);
      ctx.invalidateQueries();
      return { removed: rows.length, restoredLitres: 0 };
    },
  }),

  integrationDiagnostics: defineAction({
    description: "Reports independent Orpak/IOCL/Tally/Razorpay/ATG/dispenser/cloud states from verified evidence only; LIVE requires fresh genuine data.",
    request: z.object({ adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({
      status: z.string(), liveDevices: z.number(), simulatorRecords: z.number(),
      services: z.array(serviceOut),
      checks: z.array(z.object({ name: z.string(), ok: z.boolean(), detail: z.string() })),
    }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, {
        roles: ["Owner", "Branch Manager", "Accountant", "Auditor", "Fuel Operator", "Inventory Manager"],
      });
      const result = await computeIntegrationStatus(ctx, actor);
      return result;
    },
  }),

  integrationStatus: defineAction({
    description: "Returns independent integration service states with timestamps, source and last error.",
    request: z.object({ adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({ services: z.array(serviceOut), status: z.string() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, {
        roles: ["Owner", "Branch Manager", "Accountant", "Auditor", "Fuel Operator", "Inventory Manager", "Cashier", "HR Manager"],
      });
      const result = await computeIntegrationStatus(ctx, actor);
      return { services: result.services, status: result.status };
    },
  }),

  validateOrpakMapping: defineAction({
    description: "Validates the authorized read-only Orpak adapter readiness for ANANT FUEL CENTRE without inventing any vendor protocol.",
    request: z.object({ adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({
      ready: z.boolean(), station: z.string(), missing: z.array(z.string()),
      nozzles: z.array(z.object({
        nozzle: z.string(), product: z.string(), tank: z.string(), mapped: z.boolean(), detail: z.string(),
      })),
      adapterContract: z.string(),
    }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, {
        roles: ["Owner", "Branch Manager", "Auditor", "Fuel Operator", "Inventory Manager"],
      });
      const sets = await loadSettings(ctx);
      const get = (k: string) => actor.developer ? (CONFIRMED_PROFILE[k] || "") : (sets.get(k) || CONFIRMED_PROFILE[k] || "");
      const db = ctx.db<typeof schema>();
      const branchId = actor.branchId === "all" ? "main" : actor.branchId;
      const scopeEnv: Env = actor.developer ? "demo" : "production";
      const dispensers = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "dispenser"), eq(schema.records.environment, scopeEnv),
        eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
      ));
      const tanks = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "tank"), eq(schema.records.environment, scopeEnv),
        eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
      ));
      const missing: string[] = [];
      if (get("orpakAuthorization") !== "authorized") missing.push("Written GVR/Orpak vendor authorization");
      if (!get("orpakInterface") || get("orpakInterface") === "unknown") missing.push("Vendor-confirmed supported interface for Orpak 7.56.6.3.1001292");
      if (!get("orpakLicense")) missing.push("Interface licence/module details");
      if (actor.developer || !sets.has("adminGatewayHash")) missing.push("Local gateway token + gateway installation on site LAN");
      const nozzles = [1, 2].map((n) => {
        const nozzle = get(`nozzle${n}Id`);
        const product = get(`nozzle${n}Product`);
        const dispenser = dispensers.find((r) => {
          const d = parseData(r);
          return [d["orpakNozzleIds"], d["nozzles"], d["orpakNozzleId"], d["nozzle"]]
            .flatMap((v) => String(v ?? "").split(",").map((x) => x.trim())).includes(nozzle);
        });
        const tankTitle = dispenser
          ? String(parseData(dispenser)[`tank_${nozzle}`] ?? parseData(dispenser)["tank"] ?? "")
          : get(`nozzle${n}Tank`);
        const tank = tanks.find((t) => t.title === tankTitle);
        const mapped = Boolean(nozzle && product && dispenser && tank && tank.product === product);
        if (!nozzle) missing.push(`Exact Orpak nozzle ID for nozzle ${n}`);
        if (!product) missing.push(`Product for nozzle ${n}`);
        if (nozzle && !dispenser) missing.push(`Dispenser register mapping for nozzle ${nozzle}`);
        if (nozzle && !tank) missing.push(`Tank mapping for nozzle ${nozzle}`);
        if (tank && product && tank.product !== product) missing.push(`Tank/product correction for nozzle ${nozzle}`);
        return {
          nozzle: nozzle || `Nozzle ${n} ID pending`, product: product || "pending",
          tank: tankTitle || "unmapped", mapped,
          detail: mapped ? "Exact nozzle → product → tank mapping verified"
            : "Mapping incomplete; Orpak events for this nozzle will be rejected, never deducted from a fallback tank",
        };
      });
      return {
        ready: missing.length === 0,
        station: `${get("oilCompany")} ${get("stationName")} (Station ID ${get("stationId")}), GVR ${get("hwDispenserModel")}, Orpak ${get("orpakVersion")} DB ${get("orpakDbId")} Phase ${get("orpakPhase")}`,
        missing: [...new Set(missing)], nozzles,
        adapterContract: "Read-only normalized-event adapter only: local gateway (built from official GVR/Orpak documentation after authorization) forwards completed transactions, nozzle status, ATG inventory and ORPAK-01 heartbeat with gateway token + immutable external IDs. Pump Power has no write/control path to Orpak or the dispenser and does not scrape IOCL Vishleshan.",
      };
    },
  }),

  accountStatus: defineAction({
    description: "Reports whether client accounts exist and the verified current session identity/role/branch, including temporary developer staging state and Space-owner provisioning rights.",
    request: z.object({ token: z.string().optional(), adminToken: z.string().optional() }),
    response: z.object({
      hasAccounts: z.boolean(), user: z.string(), role: z.string(), name: z.string(), branchId: z.string(),
      developer: z.boolean(), expiresAt: z.string(), isSpaceOwner: z.boolean(), isAdmin: z.boolean(),
    }),
    async handler(ctx, args) {
      const sets = await loadSettings(ctx);
      const hasAccounts = clientAccountCount(sets) > 0;
      const actor = await resolveActor(ctx, args.token, args.adminToken);
      const isSpaceOwner = Boolean(ctx.viewer?.isOwner);
      if (!actor || actor.kind !== "account") {
        return {
          hasAccounts, user: "", role: "", name: "", branchId: "",
          developer: false, expiresAt: "", isSpaceOwner, isAdmin: actor?.kind === "admin",
        };
      }
      const name = parseAccount(sets.get(`adminAccount:${actor.user.toLowerCase()}`))?.name ?? actor.user;
      return {
        hasAccounts, user: actor.user, role: displayRole(actor), name, branchId: actor.branchId,
        developer: Boolean(actor.developer), expiresAt: actor.expiresAt ?? "",
        isSpaceOwner, isAdmin: false,
      };
    },
  }),

  registerAccount: defineAction({
    description: "Controlled account provisioning: first Owner only by Space owner/admin; employees only by Owner/Admin; second Owner only by Space owner/admin.",
    request: z.object({
      username: z.string().trim().min(3).max(60),
      name: z.string().trim().min(1).max(120),
      password: z.string().min(8).max(128),
      role: z.enum(["Owner", "Branch Manager", "Accountant", "Cashier", "Fuel Operator", "Inventory Manager", "HR Manager", "Auditor"]).default("Fuel Operator"),
      branchId: z.string().trim().min(1).max(60).default("main"),
      adminToken: z.string().optional(), sessionToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), token: z.string(), recoveryCode: z.string(), role: z.string() }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const sets = await loadSettings(ctx);
      const isFirst = clientAccountCount(sets) === 0;
      const actor = await resolveActor(ctx, args.sessionToken, args.adminToken);
      if (actor?.developer) {
        throw new Error("Developer staging account cannot create Owner/employee accounts. Client accounts stay separate from temporary developer access.");
      }
      const provisionerIsSpaceOrAdmin = Boolean(ctx.viewer?.isOwner || actor?.kind === "admin" || actor?.kind === "space-owner");
      if (isFirst) {
        if (!provisionerIsSpaceOrAdmin) {
          throw new Error("Owner provisioning blocked: the first Owner account can be created only with the server SETUP_TOKEN or the separate Admin login. Unauthorized registration is disabled.");
        }
      } else {
        if (!actor || actor.role !== "Owner") {
          throw new Error("Employee account creation requires an Owner/Admin login.");
        }
        if (args.role === "Owner" && !provisionerIsSpaceOrAdmin) {
          throw new Error("Creating another Owner requires the server SETUP_TOKEN or separate Admin login.");
        }
      }
      const key = `adminAccount:${args.username.toLowerCase()}`;
      if (sets.has(key)) throw new Error("Username already exists. Choose another or log in.");
      const role = isFirst ? "Owner" : args.role;
      const branchId = role === "Owner" ? "all" : args.branchId;
      const salt = randomHex(16);
      const recoveryCode = `PP-${randomHex(4).toUpperCase()}-${randomHex(4).toUpperCase()}`;
      const value = JSON.stringify({
        username: args.username, name: args.name, role, branchId, active: true, salt,
        hash: await hashPassword(args.password, salt),
        recoveryHash: await sha256(recoveryCode),
        createdAt: new Date().toISOString(), createdBy: actor?.user ?? "Space owner",
      });
      const db = ctx.db<typeof schema>();
      try {
        await runBatch(ctx, [
          db.insert(schema.settings).values({ key, value }),
          db.insert(schema.records).values(recordValues({
            module: "users", title: args.name, status: "Active", party: role,
            data: { username: args.username, branchId, permissions: role === "Owner" ? "All modules" : "Role based" },
            environment: "production", branchId: branchId === "all" ? "main" : branchId,
          })),
          db.insert(schema.records).values(auditValues("Account registered", `${args.username} (${role}, branch ${branchId})`, actor?.user ?? "Space owner")),
        ]);
      } catch (e) {
        if (isUniqueError(e)) throw new Error("Username already exists. Choose another or log in.");
        throw e;
      }
      const token = isFirst ? await createSession(ctx, args.username, role) : "";
      ctx.invalidateQueries();
      return { ok: true, token, recoveryCode, role };
    },
  }),

  loginAccount: defineAction({
    description: "Logs in an owner/employee account with lockout and expiring session; role/branch are re-verified from the account on every request.",
    request: z.object({
      username: z.string().trim().min(1).max(60),
      password: z.string().min(1).max(128),
      remember: z.boolean().default(false),
    }),
    response: z.object({
      ok: z.boolean(), token: z.string(), role: z.string(), name: z.string(), branchId: z.string(),
      developer: z.boolean(), expiresAt: z.string(),
    }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const sets = await loadSettings(ctx);
      await assertNotLocked(ctx, sets, `user:${args.username.toLowerCase()}`);
      const raw = sets.get(`adminAccount:${args.username.toLowerCase()}`);
      const fail = { ok: false, token: "", role: "", name: "", branchId: "", developer: false, expiresAt: "" };
      if (!raw) {
        await recordLoginFailure(ctx, `user:${args.username.toLowerCase()}`);
        await audit(ctx, "Login failed", args.username, "unknown");
        return fail;
      }
      const acct = JSON.parse(raw) as {
        username: string; name: string; role: string; branchId?: string; active?: boolean; salt: string; hash: string;
        developer?: boolean; accountType?: string; expiresAt?: string;
      };
      const developer = isDeveloperAccount(acct);
      if (acct.active === false || accountExpired(acct) || !(await verifyPassword(args.password, acct.salt, acct.hash))) {
        await recordLoginFailure(ctx, `user:${args.username.toLowerCase()}`);
        await audit(ctx, developer && accountExpired(acct) ? "Developer login blocked (expired)" : "Login failed", args.username, "unknown");
        return fail;
      }
      await clearLoginFailures(ctx, `user:${args.username.toLowerCase()}`);
      if (!acct.hash.startsWith("pbkdf2$")) {
        const salt = randomHex(16);
        const upgraded = { ...acct, salt, hash: await hashPassword(args.password, salt) };
        await setSetting(ctx, `adminAccount:${args.username.toLowerCase()}`, JSON.stringify(upgraded));
      }
      const sessionDays = developer && acct.expiresAt
        ? Math.max(0.01, Math.min(args.remember ? 30 : 1, (new Date(acct.expiresAt).getTime() - Date.now()) / 864e5))
        : (args.remember ? 30 : 1);
      const token = await createSession(ctx, acct.username, acct.role, sessionDays);
      await audit(ctx, "Login", `${acct.username} (${developer ? "Developer (Staging)" : acct.role})`, acct.username);
      ctx.invalidateQueries();
      return {
        ok: true, token, role: developer ? "Developer (Staging)" : acct.role, name: acct.name,
        branchId: acct.role === "Owner" ? "all" : (acct.branchId || "main"),
        developer, expiresAt: developer ? (acct.expiresAt ?? "") : "",
      };
    },
  }),

  logoutAccount: defineAction({
    description: "Revokes the current account session.",
    request: z.object({ token: z.string().min(1) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.settings).where(eq(schema.settings.key, `adminSession:${await sha256(args.token)}`));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  changePassword: defineAction({
    description: "Changes the logged-in account password and revokes other sessions.",
    request: z.object({
      token: z.string().min(1), currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(8).max(128),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const actor = await resolveActor(ctx, args.token, undefined);
      if (!actor || actor.kind !== "account") throw new Error("Session expired — log in again.");
      const sets = await loadSettings(ctx);
      const key = `adminAccount:${actor.user.toLowerCase()}`;
      const raw = sets.get(key);
      if (!raw) throw new Error("Account not found.");
      const acct = JSON.parse(raw) as Record<string, string>;
      if (actor.developer && args.newPassword.length < 12) {
        throw new Error("Developer staging password must be at least 12 characters.");
      }
      if (!(await verifyPassword(args.currentPassword, acct["salt"] ?? "", acct["hash"] ?? ""))) {
        throw new Error("Current password is wrong.");
      }
      const salt = randomHex(16);
      acct["salt"] = salt;
      acct["hash"] = await hashPassword(args.newPassword, salt);
      await setSetting(ctx, key, JSON.stringify(acct));
      await revokeOtherSessions(ctx, actor.user, args.token);
      await audit(ctx, "Password changed", actor.user, actor.user);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  resetPasswordWithRecovery: defineAction({
    description: "Resets a forgotten password using the one-time recovery code, revokes all sessions and issues a new recovery code.",
    request: z.object({
      username: z.string().trim().min(1).max(60),
      recoveryCode: z.string().trim().min(4).max(60),
      newPassword: z.string().min(8).max(128),
    }),
    response: z.object({ ok: z.boolean(), recoveryCode: z.string() }),
    async handler(ctx, args) {
      const sets = await loadSettings(ctx);
      await assertNotLocked(ctx, sets, `recovery:${args.username.toLowerCase()}`);
      const key = `adminAccount:${args.username.toLowerCase()}`;
      const raw = sets.get(key);
      if (!raw) throw new Error("Account not found.");
      const acct = JSON.parse(raw) as Record<string, string>;
      if (isDeveloperAccount(acct as StoredAccount) && args.newPassword.length < 12) {
        throw new Error("Developer staging password must be at least 12 characters.");
      }
      if ((await sha256(args.recoveryCode.trim().toUpperCase())) !== acct["recoveryHash"]) {
        await recordLoginFailure(ctx, `recovery:${args.username.toLowerCase()}`);
        throw new Error("Recovery code does not match. Check the code saved at registration, or ask the owner/admin to reset your account.");
      }
      await clearLoginFailures(ctx, `recovery:${args.username.toLowerCase()}`);
      const salt = randomHex(16);
      const recoveryCode = `PP-${randomHex(4).toUpperCase()}-${randomHex(4).toUpperCase()}`;
      acct["salt"] = salt;
      acct["hash"] = await hashPassword(args.newPassword, salt);
      acct["recoveryHash"] = await sha256(recoveryCode);
      await setSetting(ctx, key, JSON.stringify(acct));
      await revokeOtherSessions(ctx, args.username, "");
      await audit(ctx, "Password reset via recovery", args.username, args.username);
      ctx.invalidateQueries();
      return { ok: true, recoveryCode };
    },
  }),


  listAccounts: defineAction({
    description: "Lists owner/employee accounts (Owner/Admin only) with role, branch and active status; never returns password hashes.",
    request: z.object({ sessionToken: z.string().optional(), adminToken: z.string().optional() }),
    response: z.object({ accounts: z.array(z.object({
      username: z.string(), name: z.string(), role: z.string(), branchId: z.string(),
      active: z.boolean(), createdAt: z.string(),
    })) }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      assertNotDeveloper(actor, "list client Owner/employee accounts");
      const sets = await loadSettings(ctx);
      const accounts = [...sets.entries()]
        .filter(([k, v]) => k.startsWith("adminAccount:") && !isDeveloperAccount(parseAccount(v)))
        .map(([, v]) => {
          try {
            const a = JSON.parse(v) as { username?: string; name?: string; role?: string; branchId?: string; active?: boolean; createdAt?: string };
            return { username: a.username ?? "", name: a.name ?? "", role: a.role ?? "", branchId: a.branchId ?? "main", active: a.active !== false, createdAt: a.createdAt ?? "" };
          } catch { return null; }
        })
        .filter((a): a is NonNullable<typeof a> => Boolean(a && a.username))
        .sort((a, b) => a.username.localeCompare(b.username));
      return { accounts };
    },
  }),

  setAccountActive: defineAction({
    description: "Activates or deactivates an employee account (Owner/Admin only); deactivation revokes all its sessions immediately and blocks login. The last active Owner and your own account cannot be deactivated.",
    request: z.object({
      username: z.string().trim().min(1).max(60), active: z.boolean(),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      assertNotDeveloper(actor, "activate or deactivate client accounts");
      const sets = await loadSettings(ctx);
      const key = `adminAccount:${args.username.toLowerCase()}`;
      const raw = sets.get(key);
      if (!raw) throw new Error("Account not found.");
      const acct = JSON.parse(raw) as Record<string, unknown>;
      if (isDeveloperAccount(acct as StoredAccount)) {
        throw new Error("That is the temporary developer staging account — use Revoke developer access in QA, Licensing & Delivery instead.");
      }
      if (!args.active) {
        if (actor.kind === "account" && actor.user.toLowerCase() === args.username.toLowerCase()) {
          throw new Error("You cannot deactivate your own account while logged in.");
        }
        if (acct["role"] === "Owner") {
          const activeOwners = [...sets.entries()]
            .filter(([k]) => k.startsWith("adminAccount:"))
            .map(([, v]) => parseAccount(v))
            .filter((a): a is StoredAccount => Boolean(a) && !isDeveloperAccount(a) && a?.role === "Owner" && a?.active !== false);
          if (activeOwners.length <= 1) throw new Error("Cannot deactivate the last active Owner account.");
        }
      }
      acct["active"] = args.active;
      await setSetting(ctx, key, JSON.stringify(acct));
      if (!args.active) await revokeOtherSessions(ctx, args.username, "");
      const db = ctx.db<typeof schema>();
      await db.update(schema.records).set({ status: args.active ? "Active" : "Inactive", updatedAt: new Date() })
        .where(and(eq(schema.records.module, "users"), sql`json_extract(${schema.records.data}, '$.username') = ${String(acct["username"] ?? args.username)}`, isNull(schema.records.deletedAt)));
      await audit(ctx, args.active ? "Account activated" : "Account deactivated", args.username, actor.user);
      ctx.invalidateQueries();
      return { ok: true, message: args.active ? `${args.username} activated — login allowed.` : `${args.username} deactivated — sessions revoked, login blocked.` };
    },
  }),

  uploadDocument: defineAction({
    description: "Stores an attached file (receipt/evidence/compliance document, max 2 MB) in blob storage and registers it as a searchable document record.",
    request: z.object({
      title: z.string().trim().min(1).max(200),
      fileName: z.string().trim().min(1).max(200),
      mimeType: z.string().trim().max(120).default("application/octet-stream"),
      dataBase64: z.string().min(1).max(2900000),
      category: z.string().trim().max(60).default("General"),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ id: z.number(), message: z.string() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { module: "documents", write: true });
      const sets = await loadSettings(ctx);
      const env: Env = actor.developer || sets.get("demo") === "on" ? "demo" : "production";
      const branchId = actor.branchId === "all" ? "main" : actor.branchId;
      const binary = atob(args.dataBase64);
      if (binary.length > 2 * 1024 * 1024) throw new Error("File is larger than 2 MB. Compress it and retry.");
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blobKey = `documents/${branchId}/${Date.now()}-${randomHex(6)}-${args.fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80)}`;
      await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType || "application/octet-stream" });
      const mutationId = randomHex(16);
      const db = ctx.db<typeof schema>();
      await runBatch(ctx, [
        db.insert(schema.records).values(recordValues({
          module: "documents", title: args.title, date: new Date().toISOString().slice(0, 10),
          status: "Stored", party: args.category,
          data: { blobKey, fileName: args.fileName, mimeType: args.mimeType, sizeBytes: binary.length, category: args.category, uploadedBy: actor.user },
          environment: env, branchId, mutationId,
        })),
        db.insert(schema.records).values(auditValues("Document uploaded", `${args.title} (${args.fileName}, ${binary.length} bytes)`, actor.user, env, branchId)),
      ]);
      const [row] = await db.select().from(schema.records).where(eq(schema.records.lastMutationId, mutationId)).limit(1);
      ctx.invalidateQueries();
      return { id: row?.id ?? 0, message: `Document stored: ${args.fileName} (${Math.round(binary.length / 1024)} KB).` };
    },
  }),

  documentUrl: defineAction({
    description: "Returns a download URL for a stored document the caller is authorized to read.",
    request: z.object({
      id: z.number().int().positive(),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ url: z.string(), fileName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.records).where(eq(schema.records.id, args.id)).limit(1);
      if (!row || row.deletedAt || row.module !== "documents") throw new Error("Document not found.");
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, { module: "documents" });
      assertStagingOnly(actor, row.environment);
      assertBranch(actor, row.branchId);
      const blobKey = String(parseData(row)["blobKey"] ?? "");
      if (!blobKey) throw new Error("This is a document register entry without an attached file.");
      return { url: await ctx.blobs.getUrl(blobKey), fileName: String(parseData(row)["fileName"] ?? row.title) };
    },
  }),

  // ---------- Tally Prime export + auto-sync ----------
  // File export works immediately. Auto-sync activates only when the local
  // gateway agent reports Tally Prime reachable and pushes queued production
  // vouchers to Tally's XML interface. Demo/simulator vouchers never enter
  // the production sync queue. GUID unique constraints prevent duplicates.
  recordTallyExport: defineAction({
    description: "Records a Tally file export in history (Accountant/Owner/Branch Manager only).",
    request: z.object({
      format: z.enum(["xml-vouchers", "xml-masters", "excel", "excel-template"]),
      filename: z.string().trim().min(1).max(160),
      fromDate: z.string().max(20).default(""), toDate: z.string().max(20).default(""),
      voucherTypes: z.string().max(200).default(""),
      voucherCount: z.number().int().nonnegative().max(1000000),
      totalAmount: z.number().finite().default(0), demo: z.boolean().default(false),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), id: z.number(), message: z.string() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, {
        roles: ["Owner", "Branch Manager", "Accountant"],
      });
      const db = ctx.db<typeof schema>();
      const env: Env = args.demo || actor.developer ? "demo" : "production";
      const branchId = actor.branchId === "all" ? "main" : actor.branchId;
      const mutationId = randomHex(16);
      await runBatch(ctx, [
        db.insert(schema.records).values(recordValues({
          module: "tallyexports", title: `${args.demo ? "[DEMO] " : ""}Tally export — ${args.filename}`,
          date: new Date().toISOString().slice(0, 10), amount: Math.round(args.totalAmount * 100) / 100,
          qty: args.voucherCount, status: "Exported",
          data: {
            format: args.format, filename: args.filename, fromDate: args.fromDate, toDate: args.toDate,
            voucherTypes: args.voucherTypes, exportedAt: new Date().toISOString(), demo: args.demo ? 1 : 0, branchId,
          },
          environment: env, branchId, mutationId,
        })),
        db.insert(schema.records).values(auditValues("Tally export",
          `${args.format} ${args.filename}: ${args.voucherCount} voucher(s)${args.demo ? " (DEMO)" : ""}`, actor.user, env, branchId)),
      ]);
      const [row] = await db.select().from(schema.records).where(eq(schema.records.lastMutationId, mutationId)).limit(1);
      ctx.invalidateQueries();
      return { ok: true, id: row?.id ?? 0, message: "Export recorded in history." };
    },
  }),

  queueTallyVouchers: defineAction({
    description: "Queues production Tally vouchers with GUID unique constraints and conflict detection; demo vouchers are isolated and never auto-synced.",
    request: z.object({
      vouchers: z.array(z.object({
        guid: z.string().trim().min(4).max(160),
        voucherType: z.string().trim().min(1).max(40),
        voucherNumber: z.string().trim().min(1).max(60),
        date: z.string().max(20), amount: z.number().finite(),
        party: z.string().max(160).default(""), narration: z.string().max(500).default(""),
        sourceRef: z.string().max(200).default(""), xml: z.string().min(20).max(20000),
      })).min(1).max(500),
      demo: z.boolean().default(false),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({
      ok: z.boolean(), queued: z.number(), updated: z.number(), duplicates: z.number(),
      alreadySynced: z.number(), conflicts: z.number(), message: z.string(),
    }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, {
        roles: ["Owner", "Branch Manager", "Accountant"],
      });
      const sets = await loadSettings(ctx);
      const demoMode = sets.get("demo") === "on";
      if (demoMode && !args.demo && !actor.developer) {
        throw new Error("Demo mode is on: vouchers were not queued for production Tally sync. Clear demo and queue real vouchers, or queue explicitly as demo.");
      }
      const env: Env = args.demo || demoMode || actor.developer ? "demo" : "production";
      const branchId = actor.branchId === "all" ? "main" : actor.branchId;
      const db = ctx.db<typeof schema>();
      const keys = args.vouchers.map((v) => externalKey(env, branchId, "tallyqueue", { guid: v.guid }) ?? "");
      const existingRows = keys.length
        ? await db.select().from(schema.records).where(and(
            inArray(schema.records.externalKey, keys), isNull(schema.records.deletedAt),
          ))
        : [];
      const byGuid = new Map(existingRows.map((r) => [String(parseData(r)["guid"] ?? ""), r]));
      let queued = 0, updated = 0, duplicates = 0, alreadySynced = 0, conflicts = 0;
      const toInsert: ReturnType<typeof recordValues>[] = [];
      for (const v of args.vouchers) {
        if (/simulator/i.test(v.sourceRef) || /\[SIMULATOR\]/i.test(v.xml)) { duplicates++; continue; }
        const existing = byGuid.get(v.guid);
        const title = `${v.voucherType} ${v.voucherNumber}`.slice(0, 200);
        if (!existing) {
          toInsert.push(recordValues({
            module: "tallyqueue", title, date: v.date, amount: v.amount, qty: 1,
            status: env === "demo" ? "Demo queued" : "Queued", party: v.party,
            data: {
              guid: v.guid, voucherType: v.voucherType, voucherNumber: v.voucherNumber,
              narration: v.narration, sourceRef: v.sourceRef, xml: v.xml, attempts: 0,
              lastError: "", queuedAt: new Date().toISOString(), syncedAt: "", branchId,
            },
            environment: env, branchId,
          }));
          queued++;
          continue;
        }
        const d = parseData(existing);
        const sameXml = String(d["xml"] ?? "") === v.xml;
        if (existing.status === "Synced" && sameXml) { alreadySynced++; continue; }
        if (existing.status === "Synced" && !sameXml) {
          await db.update(schema.records).set({
            status: "Conflict", version: existing.version + 1, updatedAt: new Date(),
            data: JSON.stringify({
              ...d, conflictXml: v.xml, conflictAmount: v.amount, conflictAt: new Date().toISOString(),
              lastError: "Source data changed after sync to Tally. Choose: keep Tally version, or re-queue changed voucher as a new voucher number.",
            }),
          }).where(and(eq(schema.records.id, existing.id), eq(schema.records.version, existing.version)));
          conflicts++;
          continue;
        }
        if (existing.status === "Conflict" || (sameXml && ["Queued", "Demo queued"].includes(existing.status))) {
          duplicates++; continue;
        }
        await db.update(schema.records).set({
          title, date: v.date, amount: v.amount, party: v.party,
          status: env === "demo" ? "Demo queued" : "Queued",
          version: existing.version + 1, updatedAt: new Date(),
          data: JSON.stringify({ ...d, narration: v.narration, sourceRef: v.sourceRef, xml: v.xml, lastError: "", queuedAt: new Date().toISOString() }),
        }).where(and(eq(schema.records.id, existing.id), eq(schema.records.version, existing.version)));
        updated++;
      }
      if (toInsert.length) {
        const inserted = await db.insert(schema.records).values(toInsert)
          .onConflictDoNothing().returning({ id: schema.records.id });
        duplicates += toInsert.length - inserted.length;
        queued = inserted.length;
      }
      await audit(ctx, "Tally sync queue",
        `${queued} queued, ${updated} updated, ${duplicates} duplicate(s) blocked, ${alreadySynced} already synced, ${conflicts} conflict(s)${env === "demo" ? " (DEMO, not synced)" : ""}`,
        actor.user, env, branchId);
      ctx.invalidateQueries();
      return {
        ok: true, queued, updated, duplicates, alreadySynced, conflicts,
        message: env === "demo"
          ? `${queued} DEMO voucher(s) queued in isolation — they will NOT auto-sync to Tally.`
          : `${queued} voucher(s) queued for Tally sync${updated ? `, ${updated} corrected in queue` : ""}${duplicates ? `, ${duplicates} duplicate(s) blocked` : ""}${alreadySynced ? `, ${alreadySynced} already synced (not sent again)` : ""}${conflicts ? `, ${conflicts} CONFLICT(S) — source changed after sync, decision needed` : ""}.`,
      };
    },
  }),

  tallySyncPull: defineAction({
    description: "Gateway pulls queued production Tally vouchers only (gateway-token authenticated, paginated).",
    request: z.object({
      gatewayToken: z.string().optional(), adminToken: z.string().optional(),
      limit: z.number().int().positive().max(200).default(50),
      branchId: z.string().trim().max(60).default("main"),
    }),
    response: z.object({
      enabled: z.boolean(), company: z.string(), host: z.string(), port: z.number(), schedule: z.string(),
      vouchers: z.array(z.object({
        guid: z.string(), voucherType: z.string(), voucherNumber: z.string(),
        date: z.string(), amount: z.number(), xml: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "tally");
      const sets = await loadSettings(ctx);
      const get = (k: string, dflt = "") => sets.get(k) ?? dflt;
      const enabled = get("tallySyncEnabled") === "1";
      const base = {
        enabled, company: get("tallyCompany"),
        host: get("tallyHost", "localhost") || "localhost",
        port: Number(get("tallyPort", "9000")) || 9000,
        schedule: get("tallySchedule", "manual"),
      };
      if (!enabled) return { ...base, vouchers: [] };
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.records).where(and(
        eq(schema.records.module, "tallyqueue"), eq(schema.records.status, "Queued"),
        eq(schema.records.environment, "production"), eq(schema.records.branchId, args.branchId || "main"),
        isNull(schema.records.deletedAt),
      )).orderBy(asc(schema.records.date), asc(schema.records.id)).limit(args.limit);
      await clearAuthFailure(ctx, "tally");
      return {
        ...base,
        vouchers: rows.map((r) => {
          const d = parseData(r);
          return {
            guid: String(d["guid"] ?? ""), voucherType: String(d["voucherType"] ?? ""),
            voucherNumber: String(d["voucherNumber"] ?? ""), date: r.date, amount: r.amount,
            xml: String(d["xml"] ?? ""),
          };
        }).filter((v) => v.guid && v.xml),
      };
    },
  }),

  tallySyncAck: defineAction({
    description: "Gateway reports real per-voucher Tally results; idempotent and production-only.",
    request: z.object({
      gatewayToken: z.string().optional(), adminToken: z.string().optional(),
      branchId: z.string().trim().max(60).default("main"),
      results: z.array(z.object({
        guid: z.string().trim().min(4).max(160), ok: z.boolean(),
        message: z.string().max(500).default(""), tallyVoucherId: z.string().max(80).default(""),
      })).min(1).max(200),
    }),
    response: z.object({
      ok: z.boolean(), synced: z.number(), failed: z.number(), ignored: z.number(), message: z.string(),
    }),
    async handler(ctx, args) {
      await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "tally");
      const db = ctx.db<typeof schema>();
      const branchId = args.branchId || "main";
      const keys = args.results.map((r) => externalKey("production", branchId, "tallyqueue", { guid: r.guid }) ?? "");
      const rows = await db.select().from(schema.records).where(and(
        inArray(schema.records.externalKey, keys), isNull(schema.records.deletedAt),
      ));
      const byGuid = new Map(rows.map((r) => [String(parseData(r)["guid"] ?? ""), r]));
      let synced = 0, failed = 0, ignored = 0;
      for (const res of args.results) {
        const row = byGuid.get(res.guid);
        if (!row || row.status === "Synced" || row.status === "Conflict") { ignored++; continue; }
        const d = parseData(row);
        const attempts = (Number(d["attempts"] ?? 0) || 0) + 1;
        const updated = await db.update(schema.records).set({
          status: res.ok ? "Synced" : "Failed", version: row.version + 1, updatedAt: new Date(),
          data: JSON.stringify(res.ok
            ? { ...d, attempts, lastError: "", syncedAt: new Date().toISOString(), tallyMessage: res.message, tallyVoucherId: res.tallyVoucherId }
            : { ...d, attempts, lastError: res.message || "Tally rejected the voucher (no message from gateway)", lastAttemptAt: new Date().toISOString() }),
        }).where(and(eq(schema.records.id, row.id), eq(schema.records.version, row.version)))
          .returning({ id: schema.records.id });
        if (!updated.length) { ignored++; continue; }
        if (res.ok) synced++; else failed++;
      }
      await syncLog(ctx, "Tally sync result", `Gateway reported: ${synced} synced to Tally, ${failed} failed, ${ignored} ignored.`, false, branchId);
      if (failed) await notify(ctx, `Tally sync: ${failed} voucher(s) failed in Tally Prime — open Tally Export & Sync for the exact error and retry.`, false, branchId);
      await audit(ctx, "Tally sync ack", `${synced} synced, ${failed} failed, ${ignored} ignored`, "gateway");
      await clearAuthFailure(ctx, "tally");
      ctx.invalidateQueries();
      return { ok: true, synced, failed, ignored, message: `${synced} synced, ${failed} failed, ${ignored} ignored.` };
    },
  }),

  tallyGatewayHeartbeat: defineAction({
    description: "Gateway heartbeat reporting whether Tally Prime is actually reachable; affects Tally status only, never Orpak.",
    request: z.object({
      gatewayToken: z.string().optional(), adminToken: z.string().optional(),
      tallyReachable: z.boolean(), company: z.string().max(160).default(""),
      tallyVersion: z.string().max(80).default(""), detail: z.string().max(300).default(""),
      branchId: z.string().trim().max(60).default("main"),
    }),
    response: z.object({
      ok: z.boolean(), enabled: z.boolean(), schedule: z.string(), host: z.string(),
      port: z.number(), company: z.string(), queued: z.number(), message: z.string(),
    }),
    async handler(ctx, args) {
      await requireGatewayOrAdmin(ctx, args.gatewayToken, args.adminToken, "tally");
      const db = ctx.db<typeof schema>();
      const branchId = args.branchId || "main";
      const now = new Date().toISOString();
      await setSetting(ctx, "tallyGatewayLastSeen", now);
      await setSetting(ctx, "tallyReachable", args.tallyReachable ? "1" : "0");
      await setSetting(ctx, "tallyCompanySeen", args.company);
      await setSetting(ctx, "tallyVersionSeen", args.tallyVersion);
      await setSetting(ctx, "tallyGatewayDetail", args.detail);
      const key = externalKey("production", branchId, "devices", { code: "TALLY-GW" });
      const device = key ? await findByExternalKey(ctx, key) : undefined;
      const data: DataMap = {
        ...(device ? parseData(device) : {
          code: "TALLY-GW", kind: "Tally",
          adapter: "Pump Power Tally gateway agent -> Tally Prime XML interface (client PC)",
          endpoint: "Client computer (Tally host/port in Tally settings)",
        }),
        code: "TALLY-GW", kind: "Tally", lastSeen: now,
        tallyReachable: args.tallyReachable ? 1 : 0, lastDetail: args.detail, simulated: 0, branchId,
      };
      if (device) {
        await db.update(schema.records).set({
          title: "Tally Gateway Agent (client PC)",
          status: args.tallyReachable ? "Online" : "Error",
          data: JSON.stringify(data), version: device.version + 1, updatedAt: new Date(),
        }).where(eq(schema.records.id, device.id));
      } else {
        await db.insert(schema.records).values(recordValues({
          module: "devices", title: "Tally Gateway Agent (client PC)",
          status: args.tallyReachable ? "Online" : "Error", data,
          environment: "production", branchId,
        })).onConflictDoNothing();
      }
      const sets = await loadSettings(ctx);
      const get = (k: string, dflt = "") => sets.get(k) ?? dflt;
      const [queuedRow] = await db.select({ c: sql<number>`count(*)` }).from(schema.records).where(and(
        eq(schema.records.module, "tallyqueue"), eq(schema.records.status, "Queued"),
        eq(schema.records.environment, "production"), eq(schema.records.branchId, branchId),
        isNull(schema.records.deletedAt),
      ));
      await clearAuthFailure(ctx, "tally");
      ctx.invalidateQueries();
      return {
        ok: true, enabled: get("tallySyncEnabled") === "1",
        schedule: get("tallySchedule", "manual"),
        host: get("tallyHost", "localhost") || "localhost",
        port: Number(get("tallyPort", "9000")) || 9000,
        company: get("tallyCompany"), queued: Number(queuedRow?.c ?? 0),
        message: args.tallyReachable
          ? "Heartbeat recorded: Tally Prime reachable from gateway. This affects Tally status only."
          : "Heartbeat recorded: gateway online but Tally Prime NOT reachable — start Tally and enable its XML server.",
      };
    },
  }),

  retryTallyQueue: defineAction({
    description: "Retries failed Tally vouchers or resolves conflicts without creating duplicates (Accountant/Owner/Branch Manager).",
    request: z.object({
      ids: z.array(z.number().int().positive()).min(1).max(500),
      asNew: z.boolean().default(false),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), retried: z.number(), message: z.string() }),
    async handler(ctx, args) {
      const actor = await requireActor(ctx, args.sessionToken, args.adminToken, {
        roles: ["Owner", "Branch Manager", "Accountant"],
      });
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.records).where(and(
        inArray(schema.records.id, args.ids), eq(schema.records.module, "tallyqueue"),
        isNull(schema.records.deletedAt),
      ));
      let retried = 0;
      for (const row of rows) {
        if (actor.developer && row.environment === "production") continue;
        if (actor.branchId !== "all" && row.branchId !== actor.branchId) continue;
        const d = parseData(row);
        if (row.status === "Conflict" && args.asNew) {
          const oldGuid = String(d["guid"] ?? "");
          const oldNumber = String(d["voucherNumber"] ?? "");
          const suffix = `-R${(Number(d["attempts"] ?? 0) || 0) + 1}`;
          const newGuid = `${oldGuid}${suffix}`;
          const newNumber = `${oldNumber}${suffix}`;
          const xml = String(d["conflictXml"] ?? "")
            .replaceAll(oldGuid, newGuid)
            .replaceAll(`<VOUCHERNUMBER>${oldNumber}</VOUCHERNUMBER>`, `<VOUCHERNUMBER>${newNumber}</VOUCHERNUMBER>`);
          if (!xml) continue;
          const inserted = await db.insert(schema.records).values(recordValues({
            module: "tallyqueue", title: `${String(d["voucherType"] ?? "Voucher")} ${newNumber}`,
            date: row.date, amount: Number(d["conflictAmount"] ?? row.amount) || row.amount, qty: 1,
            status: row.environment === "demo" ? "Demo queued" : "Queued", party: row.party,
            data: {
              ...d, guid: newGuid, voucherNumber: newNumber, xml, conflictXml: "", conflictAmount: "",
              attempts: 0, lastError: "", queuedAt: new Date().toISOString(), syncedAt: "", revisionOf: oldGuid,
            },
            environment: row.environment, branchId: row.branchId,
          })).onConflictDoNothing().returning({ id: schema.records.id });
          if (!inserted.length) continue;
          const { conflictXml: _cx, conflictAmount: _ca, ...rest } = d;
          await db.update(schema.records).set({
            status: "Synced", version: row.version + 1, updatedAt: new Date(),
            data: JSON.stringify({ ...rest, lastError: "", conflictResolved: `Changed version re-queued as ${newNumber} at ${new Date().toISOString()}` }),
          }).where(and(eq(schema.records.id, row.id), eq(schema.records.version, row.version)));
          retried++;
        } else if (row.status === "Conflict" && !args.asNew) {
          const { conflictXml: _cx, conflictAmount: _ca, ...rest } = d;
          const updated = await db.update(schema.records).set({
            status: "Synced", version: row.version + 1, updatedAt: new Date(),
            data: JSON.stringify({ ...rest, lastError: "", conflictResolved: `Kept Tally version; changed copy discarded at ${new Date().toISOString()}` }),
          }).where(and(eq(schema.records.id, row.id), eq(schema.records.version, row.version)))
            .returning({ id: schema.records.id });
          if (updated.length) retried++;
        } else if (row.status === "Failed") {
          const updated = await db.update(schema.records).set({
            status: row.environment === "demo" ? "Demo queued" : "Queued",
            version: row.version + 1, updatedAt: new Date(),
            data: JSON.stringify({ ...d, lastError: "", queuedAt: new Date().toISOString() }),
          }).where(and(eq(schema.records.id, row.id), eq(schema.records.version, row.version)))
            .returning({ id: schema.records.id });
          if (updated.length) retried++;
        }
      }
      await audit(ctx, "Tally queue retry", `${retried} voucher(s) updated`, actor.user);
      ctx.invalidateQueries();
      return {
        ok: true, retried,
        message: retried ? `${retried} voucher(s) updated in the Tally queue.` : "Nothing to retry (already queued/synced).",
      };
    },
  }),
  // ---------- Temporary developer/staging access ----------
  // Separate from the client's permanent Owner account. Provisioning is a
  // developer-side action (Space owner or separate Admin login only — the
  // client Owner account cannot create it, and it cannot create client
  // accounts). The account is Owner-level inside the demo/simulator staging
  // environments only, expires automatically (max 90 days), and can be
  // revoked at any time by the Space owner/Admin or the client Owner.
  developerAccessStatus: defineAction({
    description: "Reports temporary developer staging accounts and whether the caller may provision or revoke them; account list is shown only to Space owner/Admin/client Owner, or the developer account itself.",
    request: z.object({ sessionToken: z.string().optional(), adminToken: z.string().optional() }),
    response: z.object({
      canProvision: z.boolean(), canRevoke: z.boolean(), isDeveloper: z.boolean(),
      accounts: z.array(z.object({
        username: z.string(), name: z.string(), active: z.boolean(), expired: z.boolean(),
        expiresAt: z.string(), createdAt: z.string(), createdBy: z.string(), revokedAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const actor = await resolveActor(ctx, args.sessionToken, args.adminToken);
      const canProvision = Boolean(ctx.viewer?.isOwner || actor?.kind === "admin" || actor?.kind === "space-owner");
      const canRevoke = canProvision || Boolean(actor && actor.role === "Owner" && !actor.developer);
      const isDeveloper = Boolean(actor?.developer);
      if (!canRevoke && !isDeveloper) {
        return { canProvision: false, canRevoke: false, isDeveloper: false, accounts: [] };
      }
      const sets = await loadSettings(ctx);
      const accounts = [...sets.entries()]
        .filter(([k]) => k.startsWith("adminAccount:"))
        .map(([, v]) => parseAccount(v))
        .filter((a): a is StoredAccount => isDeveloperAccount(a))
        .filter((a) => !isDeveloper || (a.username ?? "").toLowerCase() === (actor?.user ?? "").toLowerCase())
        .map((a) => ({
          username: a.username ?? "", name: a.name ?? "",
          active: a.active !== false && !accountExpired(a), expired: accountExpired(a),
          expiresAt: a.expiresAt ?? "", createdAt: a.createdAt ?? "",
          createdBy: a.createdBy ?? "", revokedAt: a.revokedAt ?? "",
        }))
        .sort((x, y) => x.username.localeCompare(y.username));
      return { canProvision, canRevoke, isDeveloper, accounts };
    },
  }),

  provisionDeveloperAccount: defineAction({
    description: "Creates a temporary developer staging account (Space owner/Admin only, never the client Owner account): Owner-level access to all modules in demo/simulator only, source download allowed, production data locked out, auto-expires within 90 days. The developer sets the password here; it is stored only as a PBKDF2 hash.",
    request: z.object({
      username: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9._-]+$/, "Use letters, numbers, dot, underscore or hyphen only."),
      name: z.string().trim().min(1).max(120),
      password: z.string().min(12).max(128),
      expiresInDays: z.number().int().min(1).max(90).default(30),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({
      ok: z.boolean(), username: z.string(), expiresAt: z.string(), recoveryCode: z.string(),
    }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const actor = await resolveActor(ctx, args.sessionToken, args.adminToken);
      const provisionerIsSpaceOrAdmin = Boolean(
        ctx.viewer?.isOwner || actor?.kind === "admin" || actor?.kind === "space-owner",
      );
      if (!provisionerIsSpaceOrAdmin) {
        throw new Error("Developer staging provisioning is developer-side only: open Pump Power as the Space owner, or log in with the separate Admin login. The client Owner account cannot create developer access.");
      }
      const sets = await loadSettings(ctx);
      const key = `adminAccount:${args.username.toLowerCase()}`;
      if (sets.has(key)) throw new Error("Username already exists. Choose another username, or revoke the existing developer account first.");
      const activeDevelopers = [...sets.values()]
        .map((v) => parseAccount(v))
        .filter((a) => isDeveloperAccount(a) && a?.active !== false && !accountExpired(a));
      if (activeDevelopers.length >= 3) {
        throw new Error("Maximum 3 active developer staging accounts. Revoke an existing one before creating another.");
      }
      const salt = randomHex(16);
      const recoveryCode = `PP-${randomHex(4).toUpperCase()}-${randomHex(4).toUpperCase()}`;
      const expiresAt = new Date(Date.now() + args.expiresInDays * 864e5).toISOString();
      const value = JSON.stringify({
        username: args.username, name: args.name, role: "Owner", branchId: "all",
        active: true, developer: true, accountType: "developer-staging",
        expiresAt, salt, hash: await hashPassword(args.password, salt),
        recoveryHash: await sha256(recoveryCode),
        createdAt: new Date().toISOString(),
        createdBy: actor?.kind === "admin" ? `Admin (${actor.user})` : "Space owner",
      });
      const db = ctx.db<typeof schema>();
      try {
        await runBatch(ctx, [
          db.insert(schema.settings).values({ key, value }),
          db.insert(schema.records).values(auditValues(
            "Developer staging account created",
            `${args.username} — demo/simulator only, production locked, expires ${expiresAt.slice(0, 10)}`,
            actor?.user ?? "Space owner",
          )),
        ]);
      } catch (e) {
        if (isUniqueError(e)) throw new Error("Username already exists. Choose another username.");
        throw e;
      }
      ctx.invalidateQueries();
      return { ok: true, username: args.username, expiresAt, recoveryCode };
    },
  }),

  revokeDeveloperAccess: defineAction({
    description: "Revokes a temporary developer staging account immediately (Space owner/Admin/client Owner, or the developer account itself): login blocked and all its sessions revoked. Client Owner/employee accounts are unaffected.",
    request: z.object({
      username: z.string().trim().min(1).max(60),
      sessionToken: z.string().optional(), adminToken: z.string().optional(),
    }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      assertCanWrite(ctx);
      const actor = await resolveActor(ctx, args.sessionToken, args.adminToken);
      const isSelf = Boolean(actor?.developer
        && actor.user.toLowerCase() === args.username.toLowerCase());
      const authorized = Boolean(ctx.viewer?.isOwner || actor?.kind === "admin"
        || actor?.kind === "space-owner"
        || (actor && actor.role === "Owner" && !actor.developer) || isSelf);
      if (!authorized) {
        throw new Error("Revoking developer access requires the Space owner, Admin login, client Owner login, or the developer account itself.");
      }
      const sets = await loadSettings(ctx);
      const key = `adminAccount:${args.username.toLowerCase()}`;
      const acct = parseAccount(sets.get(key));
      if (!acct || !isDeveloperAccount(acct)) {
        throw new Error("Developer staging account not found. Client Owner/employee accounts are managed in the Account panel, not here.");
      }
      const revokedBy = isSelf ? args.username
        : actor?.kind === "admin" ? `Admin (${actor.user})`
        : actor?.kind === "account" ? `Client Owner (${actor.user})` : "Space owner";
      const updated: StoredAccount = {
        ...acct, active: false,
        revokedAt: acct.revokedAt || new Date().toISOString(), revokedBy,
      };
      await setSetting(ctx, key, JSON.stringify(updated));
      await revokeOtherSessions(ctx, args.username, "");
      await audit(ctx, "Developer staging access revoked",
        `${args.username} revoked by ${revokedBy}; sessions revoked, login blocked`, revokedBy);
      ctx.invalidateQueries();
      return {
        ok: true,
        message: `Developer staging access for ${args.username} revoked — login blocked and sessions revoked. Client Owner account is unaffected.`,
      };
    },
  }),

  downloadSourcePackage: defineAction({
    description: "Returns the complete Pump Power source ZIP (web, backend, DB migrations, native) to a verified Owner/Admin, the Space owner directly (no client Owner account needed), or the temporary developer staging account.",
    request: z.object({ adminToken: z.string().optional(), sessionToken: z.string().optional() }),
    response: z.object({
      name: z.string(), fileCount: z.number(), bytes: z.number(),
      sha256: z.string(), base64: z.string(),
    }),
    async handler(ctx, args) {
      const actor = await requireOwnerOrAdmin(ctx, args.sessionToken, args.adminToken);
      if (!SOURCE_ZIP_BASE64.length) {
        throw new Error("Source package is not embedded in this build — run node scripts/package-source.mjs and rebuild.");
      }
      await audit(ctx, "Source package downloaded", `${SOURCE_FILE_COUNT} files, ${SOURCE_ZIP_BYTES} bytes, SHA-256 ${SOURCE_ZIP_SHA256} by ${actor.kind}${actor.developer ? " (developer staging)" : ""}`, actor.user);
      return {
        name: SOURCE_ZIP_NAME, fileCount: SOURCE_FILE_COUNT, bytes: SOURCE_ZIP_BYTES,
        sha256: SOURCE_ZIP_SHA256, base64: SOURCE_ZIP_BASE64.join(""),
      };
    },
  }),
} satisfies ActionsModule;

function assertCanWrite(ctx: Ctx) {
  const v = ctx.viewer;
  if (v && v.source === "peer" && v.role === "view") throw new Error("View-only access — changes are not allowed.");
}
async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 150000, hash: "SHA-256" },
    key, 256,
  );
  const hex = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `pbkdf2$150000$${hex}`;
}
async function verifyPassword(password: string, salt: string, stored: string): Promise<boolean> {
  if (!salt || !stored) return false;
  if (stored.startsWith("pbkdf2$")) return (await hashPassword(password, salt)) === stored;
  return (await sha256(`${salt}:${password}`)) === stored;
}
async function assertNotLocked(ctx: Ctx, sets: Map<string, string>, identity: string) {
  const raw = sets.get(`loginFail:${identity}`);
  if (!raw) return;
  try {
    const state = JSON.parse(raw) as { count?: number; lockedUntil?: string };
    if (state.lockedUntil && new Date(state.lockedUntil).getTime() > Date.now()) {
      throw new Error(`Too many failed attempts. Try again after ${state.lockedUntil.slice(11, 16)} UTC or ask the owner/admin to reset access.`);
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("Too many")) throw e;
  }
  void ctx;
}
async function recordLoginFailure(ctx: Ctx, identity: string) {
  const sets = await loadSettings(ctx);
  let count = 0;
  try { count = (JSON.parse(sets.get(`loginFail:${identity}`) ?? "{}") as { count?: number }).count ?? 0; } catch { count = 0; }
  count += 1;
  const lockedUntil = count >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : "";
  await setSetting(ctx, `loginFail:${identity}`, JSON.stringify({ count, lockedUntil, at: new Date().toISOString() }));
}
async function clearLoginFailures(ctx: Ctx, identity: string) {
  const db = ctx.db<typeof schema>();
  await db.delete(schema.settings).where(eq(schema.settings.key, `loginFail:${identity}`));
}
async function createSession(ctx: Ctx, username: string, role: string, days = 7): Promise<string> {
  const token = randomHex(32);
  const expiry = new Date(Date.now() + days * 864e5).toISOString();
  await setSetting(ctx, `adminSession:${await sha256(token)}`, `${username}|${role}|${expiry}`);
  return token;
}
async function revokeOtherSessions(ctx: Ctx, username: string, keepToken: string) {
  const db = ctx.db<typeof schema>();
  const sets = await loadSettings(ctx);
  const keepKey = keepToken ? `adminSession:${await sha256(keepToken)}` : "";
  for (const [key, value] of sets) {
    if (key.startsWith("adminSession:") && key !== keepKey
      && value.split("|")[0]?.toLowerCase() === username.toLowerCase()) {
      await db.delete(schema.settings).where(eq(schema.settings.key, key));
    }
  }
}
async function syncLog(ctx: Ctx, title: string, detail: string, simulated: boolean, branchId = "main", envOverride?: Env) {
  const db = ctx.db<typeof schema>();
  const env: Env = envOverride ?? (simulated ? "simulator" : "production");
  await db.insert(schema.records).values(recordValues({
    module: "synclog", title: `${simulated ? "[SIMULATOR] " : ""}${title}`,
    date: new Date().toISOString().slice(0, 10), status: simulated ? "Simulator" : "Logged",
    data: { detail, at: new Date().toISOString(), simulated: simulated ? 1 : 0, branchId },
    environment: env, branchId,
  }));
}
async function notify(ctx: Ctx, text: string, simulated: boolean, branchId = "main", envOverride?: Env) {
  const db = ctx.db<typeof schema>();
  const env: Env = envOverride ?? (simulated ? "simulator" : "production");
  await db.insert(schema.records).values(recordValues({
    module: "notifications", title: `${simulated ? "[SIMULATOR] " : ""}${text}`,
    date: new Date().toISOString().slice(0, 10), status: "Unread",
    data: { simulated: simulated ? 1 : 0, branchId }, environment: env, branchId,
  }));
}
async function recordAuthFailure(ctx: Ctx, service: string, detail: string) {
  await setSetting(ctx, `authFailure:${service}`, JSON.stringify({ at: new Date().toISOString(), detail }));
}
async function clearAuthFailure(ctx: Ctx, service: string) {
  const db = ctx.db<typeof schema>();
  await db.delete(schema.settings).where(eq(schema.settings.key, `authFailure:${service}`));
}
async function requireGatewayOrAdmin(ctx: Ctx, gatewayToken?: string, adminToken?: string, service = "cloud") {
  const sets = await loadSettings(ctx);
  const gwHash = sets.get("adminGatewayHash") ?? "";
  if (gatewayToken && gwHash && (await sha256(gatewayToken)) === gwHash) return;
  const actor = await resolveActor(ctx, undefined, adminToken);
  if (actor && actor.role === "Owner" && !actor.developer) return;
  await recordAuthFailure(ctx, service, "Gateway/admin authentication failed for a live integration event.");
  throw new Error("Gateway/admin authentication required: live hardware and webhook events must come through the secure local gateway with its token, or an Owner/Admin session. Manual and isolated simulator entry remain available to authorized users.");
}

type ServiceState = z.infer<typeof serviceOut>;
async function computeIntegrationStatus(ctx: Ctx, actor: Actor): Promise<{
  status: string; liveDevices: number; simulatorRecords: number;
  services: ServiceState[];
  checks: { name: string; ok: boolean; detail: string }[];
}> {
  const db = ctx.db<typeof schema>();
  const sets = await loadSettings(ctx);
  const get = (k: string) => actor.developer ? (CONFIRMED_PROFILE[k] || "") : (sets.get(k) || CONFIRMED_PROFILE[k] || "");
  const scopeEnv: Env = actor.developer ? "demo" : "production";
  const branchId = actor.branchId === "all" ? "main" : actor.branchId;
  const now = Date.now();
  const ageMin = (iso: string) => iso ? (now - new Date(iso).getTime()) / 60000 : Infinity;
  const fresh = (iso: string, minutes = 5) => ageMin(iso) <= minutes;
  const authFailure = (service: string): { at: string; detail: string } | null => {
    if (actor.developer) return null;
    try {
      const parsed = JSON.parse(sets.get(`authFailure:${service}`) ?? "null") as { at?: string; detail?: string } | null;
      return parsed?.at ? { at: parsed.at, detail: parsed.detail ?? "Authentication failed" } : null;
    } catch { return null; }
  };
  const devices = await db.select().from(schema.records).where(and(
    eq(schema.records.module, "devices"), eq(schema.records.environment, scopeEnv),
    eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
  ));
  const deviceByCode = (code: string) => devices.find((r) => String(parseData(r)["code"] ?? "").toUpperCase() === code);
  const deviceSeen = (code: string) => String(parseData(deviceByCode(code) ?? ({} as Row))["lastSeen"] ?? "");
  const latestEvent = async (modules: string[], sources: string[]): Promise<Row | undefined> => {
    const rows = await db.select().from(schema.records).where(and(
      inArray(schema.records.module, modules), eq(schema.records.environment, scopeEnv),
      eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
      sql`COALESCE(json_extract(${schema.records.data}, '$.source'), '') IN (${sql.join(sources.map((s) => sql`${s}`), sql`, `)})`,
    )).orderBy(desc(schema.records.id)).limit(1);
    return rows[0];
  };
  const eventTime = (r?: Row) => r
    ? String(parseData(r)["completedAt"] ?? parseData(r)["observedAt"] ?? parseData(r)["receivedAt"] ?? r.updatedAt.toISOString())
    : "";
  const countWhere = async (conditions: ReturnType<typeof eq>[]) => {
    const [row] = await db.select({ c: sql<number>`count(*)` }).from(schema.records)
      .where(and(...conditions, isNull(schema.records.deletedAt)));
    return Number(row?.c ?? 0);
  };

  const orpakDevice = deviceByCode("ORPAK-01");
  const orpakSeen = deviceSeen("ORPAK-01");
  const gatewaySeen = deviceSeen("GW-01");
  const orpakEvent = await latestEvent(["sales", "dip", "nozzlestatus"], ["orpak", "fcc"]);
  const orpakEventAt = eventTime(orpakEvent);
  const orpakConfigured = get("orpakAuthorization") === "authorized"
    && Boolean(get("orpakInterface")) && get("orpakInterface") !== "unknown"
    && Boolean(get("nozzle1Id")) && Boolean(get("nozzle2Id"))
    && sets.has("adminGatewayHash");
  const orpakFail = authFailure("orpak");
  const orpakState: ServiceState["state"] = orpakFail && (!orpakSeen || orpakFail.at > orpakSeen)
    ? "AUTHENTICATION FAILED"
    : !orpakConfigured ? "NOT CONFIGURED"
    : orpakDevice?.status === "Error" && fresh(orpakSeen, 30) ? "DEGRADED"
    : fresh(orpakSeen) ? "CONNECTED"
    : fresh(gatewaySeen) ? "CONNECTING"
    : orpakSeen ? "OFFLINE" : "NOT CONNECTED";
  const orpakLive = orpakState === "CONNECTED" && fresh(orpakEventAt, 15);

  const ioclFail = authFailure("iocl");
  const ioclState: ServiceState["state"] = ioclFail ? "AUTHENTICATION FAILED"
    : get("ioclFeedConfigured") === "1" ? "NOT CONNECTED" : "NOT CONFIGURED";

  const tallySeen = actor.developer ? "" : (sets.get("tallyGatewayLastSeen") ?? "");
  const tallyReachable = !actor.developer && sets.get("tallyReachable") === "1";
  const tallyConfigured = !actor.developer && sets.get("tallySyncEnabled") === "1" && Boolean(sets.get("tallyCompany"));
  const [latestSynced] = await db.select().from(schema.records).where(and(
    eq(schema.records.module, "tallyqueue"), eq(schema.records.status, "Synced"),
    eq(schema.records.environment, scopeEnv), eq(schema.records.branchId, branchId),
    isNull(schema.records.deletedAt),
  )).orderBy(desc(schema.records.id)).limit(1);
  const tallySyncedAt = latestSynced ? String(parseData(latestSynced)["syncedAt"] ?? "") : "";
  const tallyFail = authFailure("tally");
  const tallyState: ServiceState["state"] = tallyFail && (!tallySeen || tallyFail.at > tallySeen)
    ? "AUTHENTICATION FAILED"
    : !tallyConfigured ? "NOT CONFIGURED"
    : fresh(tallySeen) && tallyReachable ? "CONNECTED"
    : fresh(tallySeen) ? "DEGRADED"
    : tallySeen ? "OFFLINE" : "NOT CONNECTED";

  const razorpayConfigured = !actor.developer && Boolean(sets.get("upiProvider") || sets.get("razorpayConfigured") === "1");
  const [latestVerifiedUpi] = await db.select().from(schema.records).where(and(
    eq(schema.records.module, "upi"), eq(schema.records.environment, scopeEnv),
    eq(schema.records.branchId, branchId), isNull(schema.records.deletedAt),
    sql`CAST(COALESCE(json_extract(${schema.records.data}, '$.verified'), 0) AS INTEGER) = 1`,
    sql`COALESCE(json_extract(${schema.records.data}, '$.source'), '') IN ('webhook', 'gateway')`,
  )).orderBy(desc(schema.records.id)).limit(1);
  const razorpayAt = latestVerifiedUpi ? eventTime(latestVerifiedUpi) : "";
  const razorpayFail = authFailure("razorpay");
  const razorpayState: ServiceState["state"] = razorpayFail && (!razorpayAt || razorpayFail.at > razorpayAt)
    ? "AUTHENTICATION FAILED"
    : !razorpayConfigured ? "NOT CONFIGURED"
    : fresh(razorpayAt, 30) ? "CONNECTED"
    : razorpayAt ? "OFFLINE" : "NOT CONNECTED";

  const atgDevice = deviceByCode("ATG-01");
  const atgSeen = deviceSeen("ATG-01");
  const atgEvent = await latestEvent(["dip"], ["atg", "orpak", "gateway"]);
  const atgEventAt = eventTime(atgEvent);
  const atgFail = authFailure("atg");
  const atgState: ServiceState["state"] = atgFail && (!atgSeen || atgFail.at > atgSeen)
    ? "AUTHENTICATION FAILED"
    : !atgDevice && !orpakConfigured ? "NOT CONFIGURED"
    : atgDevice?.status === "Error" && fresh(atgSeen, 30) ? "DEGRADED"
    : fresh(atgSeen) || (orpakState === "CONNECTED" && fresh(atgEventAt, 30)) ? "CONNECTED"
    : atgSeen || atgEventAt ? "OFFLINE" : "NOT CONNECTED";

  const duDevice = deviceByCode("GVR-01") ?? deviceByCode("DU-01");
  const duSeen = duDevice ? String(parseData(duDevice)["lastSeen"] ?? "") : "";
  const nozzleEvent = await latestEvent(["nozzlestatus", "sales"], ["orpak", "fcc"]);
  const nozzleAt = eventTime(nozzleEvent);
  const dispenserFail = authFailure("dispenser");
  const dispenserState: ServiceState["state"] = dispenserFail ? "AUTHENTICATION FAILED"
    : !orpakConfigured && !duDevice ? "NOT CONFIGURED"
    : duDevice?.status === "Error" && fresh(duSeen, 30) ? "DEGRADED"
    : fresh(duSeen) || (orpakState === "CONNECTED" && fresh(nozzleAt, 15)) ? "CONNECTED"
    : duSeen || nozzleAt ? "OFFLINE" : "NOT CONNECTED";

  const services: ServiceState[] = [
    {
      id: "orpak", name: "Orpak automation", state: orpakState, live: orpakLive,
      source: "Authorized read-only vendor interface via local gateway",
      detail: orpakLive ? "Verified Orpak heartbeat and genuine event received."
        : orpakState === "CONNECTED" ? "Gateway heartbeat verified; waiting for a fresh genuine Orpak event before LIVE."
        : orpakState === "NOT CONFIGURED" ? "Profile confirmed; vendor authorization/interface/nozzle IDs/gateway setup incomplete."
        : "No verified Orpak connection. Tally/gateway activity does not change this state.",
      lastHeartbeatAt: orpakSeen, lastSyncAt: orpakEventAt, lastError: orpakFail?.detail ?? "",
    },
    {
      id: "iocl", name: "IOCL data interface / Vishleshan", state: ioclState, live: false,
      source: "IOCL-approved feed only (portal is reference/cross-check)",
      detail: "No public dealer API is used and Vishleshan is never scraped. A feed requires IOCL approval.",
      lastHeartbeatAt: "", lastSyncAt: "", lastError: ioclFail?.detail ?? "",
    },
    {
      id: "tally", name: "Tally Prime", state: tallyState,
      live: tallyState === "CONNECTED" && fresh(tallySyncedAt, 24 * 60),
      source: "Local gateway agent → Tally Prime XML interface",
      detail: tallyState === "CONNECTED" ? "Gateway heartbeat confirms Tally Prime reachable."
        : tallyState === "DEGRADED" ? "Gateway online but Tally Prime not reachable."
        : tallyState === "NOT CONFIGURED" ? "Enable auto-sync and set Tally company, then run the gateway agent."
        : "No fresh Tally gateway heartbeat. File export remains available.",
      lastHeartbeatAt: tallySeen, lastSyncAt: tallySyncedAt,
      lastError: actor.developer ? "" : (sets.get("tallyGatewayDetail") ?? tallyFail?.detail ?? ""),
    },
    {
      id: "razorpay", name: "Razorpay / UPI provider", state: razorpayState,
      live: razorpayState === "CONNECTED" && fresh(razorpayAt, 30),
      source: "Provider signature-verified webhook via gateway",
      detail: razorpayConfigured ? "Provider configured; CONNECTED only after a fresh verified webhook event."
        : "No merchant provider/webhook configured. Dynamic QR alone is not payment confirmation.",
      lastHeartbeatAt: "", lastSyncAt: razorpayAt, lastError: razorpayFail?.detail ?? "",
    },
    {
      id: "atg", name: "Automatic Tank Gauge", state: atgState,
      live: atgState === "CONNECTED" && fresh(atgEventAt, 30),
      source: "Vendor-approved ATG/Orpak inventory interface via gateway",
      detail: atgState === "CONNECTED" ? "Verified ATG heartbeat/inventory evidence received."
        : "ATG is available at site but not connected to Pump Power yet.",
      lastHeartbeatAt: atgSeen, lastSyncAt: atgEventAt, lastError: atgFail?.detail ?? "",
    },
    {
      id: "dispenser", name: "GVR fuel dispenser", state: dispenserState,
      live: dispenserState === "CONNECTED" && fresh(nozzleAt, 15),
      source: "Through Orpak only; no direct dispenser control",
      detail: "GVR SIDSMU2T11C2M00 (2 nozzles) is monitored read-only through Orpak events.",
      lastHeartbeatAt: duSeen, lastSyncAt: nozzleAt, lastError: dispenserFail?.detail ?? "",
    },
    {
      id: "cloud", name: "Pump Power cloud database", state: "CONNECTED", live: true,
      source: "Pump Power server database",
      detail: "This status response was served from the Pump Power database. Offline device queues sync separately.",
      lastHeartbeatAt: new Date().toISOString(), lastSyncAt: new Date().toISOString(), lastError: "",
    },
  ];

  const simCount = await countWhere([eq(schema.records.environment, "simulator")]);
  const tankCount = await countWhere([
    eq(schema.records.module, "tank"), eq(schema.records.environment, scopeEnv),
    eq(schema.records.branchId, branchId),
  ]);
  const dispenserCount = await countWhere([
    eq(schema.records.module, "dispenser"), eq(schema.records.environment, scopeEnv),
    eq(schema.records.branchId, branchId),
  ]);
  const unmatched = await countWhere([
    eq(schema.records.module, "upi"), eq(schema.records.status, "Unmatched"),
    eq(schema.records.environment, scopeEnv), eq(schema.records.branchId, branchId),
  ]);
  const nozzleIds = [get("nozzle1Id"), get("nozzle2Id")].filter(Boolean);
  const checks = [
    { name: "Confirmed station profile", ok: true, detail: `${get("oilCompany")} - ${get("stationName")} (Station ID ${get("stationId")}), ${get("hwDispenserMake")} model ${get("hwDispenserModel")}, 2 nozzles, ATG available, portal ${get("monitoringPortal")}` },
    { name: "Orpak version (confirmed)", ok: Boolean(get("orpakVersion")), detail: `Orpak ${get("orpakVersion")} - DB ${get("orpakDbId")}, Phase ${get("orpakPhase")}. Read-only; Orpak stays in place.` },
    { name: "Orpak interface route", ok: Boolean(get("orpakInterface")) && get("orpakInterface") !== "unknown", detail: get("orpakInterface") && get("orpakInterface") !== "unknown" ? get("orpakInterface") : "Not selected — vendor must confirm the supported interface for this exact build." },
    { name: "Vendor authorization & licence", ok: get("orpakAuthorization") === "authorized", detail: get("orpakAuthorization") === "authorized" ? "Authorized in writing." : "Written GVR/Orpak authorization + interface licence still required." },
    { name: "Orpak nozzle IDs (2 nozzles)", ok: nozzleIds.length >= 2, detail: `${Math.min(2, nozzleIds.length)}/2 exact Orpak nozzle IDs recorded.` },
    { name: "Independent service states", ok: true, detail: services.map((s) => `${s.name}: ${s.state}${s.live ? " · LIVE" : ""}`).join(" | ") },
    { name: "Tally does not imply Orpak", ok: true, detail: `Tally is ${tallyState}; Orpak is independently ${orpakState}.` },
    { name: "Local gateway token", ok: !actor.developer && sets.has("adminGatewayHash"), detail: actor.developer ? "Staging view: production gateway state is not shown to developer access." : sets.has("adminGatewayHash") ? "Configured (hash only stored)." : "Not generated — gateway cannot forward vendor events yet." },
    { name: "Dispensers / tanks registered", ok: dispenserCount > 0 && tankCount > 0, detail: `${dispenserCount} dispenser mapping record(s), ${tankCount} ${scopeEnv} tank(s) in branch ${branchId}.` },
    { name: "Merchant UPI provider", ok: razorpayConfigured, detail: razorpayConfigured ? "Provider configured; verified webhook still required for CONNECTED." : "No provider configured; payments stay Unmatched until verified." },
    { name: "Unmatched real UPI", ok: unmatched === 0, detail: `${unmatched} unmatched ${scopeEnv} payment(s).` },
    { name: "Simulator isolation", ok: true, detail: simCount ? `${simCount} isolated simulator record(s); production stock/balances untouched. Purge before go-live.` : "Clean — no simulator records." },
  ];
  const liveDevices = [orpakDevice, atgDevice, duDevice]
    .filter((d) => d && d.status === "Online" && fresh(String(parseData(d)["lastSeen"] ?? ""))).length;
  const status = orpakLive
    ? "LIVE - Orpak read-only feed receiving verified data"
    : `ORPAK ${orpakState} · TALLY ${tallyState} · RAZORPAY/UPI ${razorpayState} · ATG ${atgState} — ANANT FUEL CENTRE (IOCL 232702), manual mode available`;
  return { status, liveDevices, simulatorRecords: simCount, services, checks };
}
type Seed = { module: string; title: string; date?: string; amount?: number; qty?: number; status?: string; party?: string; product?: string; data?: Record<string, string | number> };

function demoRows(): Seed[] {
  const rows: Seed[] = [];
  const today = new Date();
  const dstr = (offset: number) => {
    const d = new Date(today); d.setDate(d.getDate() - offset);
    return d.toISOString().slice(0, 10);
  };
  const R = (module: string, title: string, extra: Partial<Seed> = {}) => rows.push({ module, title, ...extra });

  R("branch", "Sample Petrol Pump — Main Branch", { status: "Active", party: "NH-44, Sample Nagar", data: { code: "BR-01", manager: "Demo Manager", phone: "98XXXXXXXX", gstin: "DEMO-GSTIN" } });
  R("branch", "Sample Petrol Pump — Highway Branch", { status: "Active", party: "Ring Road, Sample Nagar", data: { code: "BR-02", manager: "Demo Manager 2", phone: "97XXXXXXXX" } });

  const products = [
    { name: "Petrol (MS)", price: 104.5, cost: 100.9, daily: 1180 },
    { name: "Diesel (HSD)", price: 92.3, cost: 88.9, daily: 1520 },
    { name: "Power Petrol", price: 112.4, cost: 108.1, daily: 210 },
  ];
  for (const p of products) {
    R("products", p.name, { product: p.name, amount: p.price, status: "Active", data: { price: p.price, cost: p.cost, unit: "Litre", tax: "VAT (state)" } });
    R("products", `${p.name} price history`, { product: p.name, amount: p.price - 0.6, date: dstr(20), status: "Old price", data: { price: p.price - 0.6 } });
  }

  // 30 days of meter readings -> dashboard litres / sale value / charts
  const meter: Record<string, number> = { "Petrol (MS)": 482310, "Diesel (HSD)": 915640, "Power Petrol": 120450 };
  for (let day = 29; day >= 0; day--) {
    const wave = 1 + 0.16 * Math.sin(day / 3.1) + (day % 7 === 0 ? 0.12 : 0);
    for (const p of products) {
      const litres = Math.round(p.daily * wave);
      const opening = meter[p.name] ?? 0;
      const closing = opening + litres + 5;
      meter[p.name] = closing;
      R("meter", `${p.name} — Nozzle ${p.name.startsWith("Diesel") ? "D1" : p.name.startsWith("Power") ? "P2" : "P1"}`, {
        date: dstr(day), product: p.name, qty: litres, amount: Math.round(litres * p.price),
        status: "Verified", party: day % 2 ? "Shift B" : "Shift A",
        data: { opening, closing, testing: 5, price: p.price, cost: p.cost, nozzle: p.name.startsWith("Diesel") ? "D1" : p.name.startsWith("Power") ? "P2" : "P1" },
      });
    }
    // daily sales summary, expenses, cash tally
    const dayLitres = products.reduce((s, p) => s + Math.round(p.daily * wave), 0);
    const dayValue = products.reduce((s, p) => s + Math.round(p.daily * wave) * p.price, 0);
    R("sales", `Daily sales ${dstr(day)}`, { date: dstr(day), qty: dayLitres, amount: Math.round(dayValue), status: "Closed" });
    R("expenses", day % 3 === 0 ? "Generator diesel" : day % 3 === 1 ? "Tea & refreshments" : "Cleaning material", {
      date: dstr(day), amount: 450 + (day % 5) * 220, status: "Approved", party: "Petty cash",
      data: { category: day % 3 === 0 ? "Power" : "Operations" },
    });
    const variance = [0, -120, 50, -718, 0, 200, -60][day % 7] ?? 0;
    R("cashtally", `Cash tally ${dstr(day)}`, {
      date: dstr(day), amount: variance, status: variance < 0 ? "Short" : variance > 0 ? "Excess" : "Tallied",
      data: { expected: Math.round(dayValue * 0.42), actual: Math.round(dayValue * 0.42) + variance, n500: 120, n200: 80, n100: 150, n50: 60, coins: 240 },
    });
    R("cash", `Cash received ${dstr(day)}`, { date: dstr(day), amount: Math.round(dayValue * 0.42), status: "Received", data: { mode: "Cash" } });
    R("upi", `UPI settlement ${dstr(day)}`, { date: dstr(day), amount: Math.round(dayValue * 0.33), status: day % 6 === 0 ? "Unmatched" : "Matched", data: { ref: `UPI${100000 + day * 137}`, mode: "UPI" } });
    R("digital", `Card settlement ${dstr(day)}`, { date: dstr(day), amount: Math.round(dayValue * 0.18), status: "Settled", data: { mode: "Card" } });
    R("closing", `Day closing ${dstr(day)}`, { date: dstr(day), amount: Math.round(dayValue), qty: dayLitres, status: "Approved" });
    R("dailyreport", `Day report ${dstr(day)}`, { date: dstr(day), amount: Math.round(dayValue), qty: dayLitres, status: "Generated" });
    R("attendance", `Attendance ${dstr(day)}`, { date: dstr(day), qty: 11 + (day % 3), status: "Present", data: { total: 14 } });
  }

  // Tanks / dip / intake / tanker
  const tanks = [
    { name: "Tank 1 — Petrol", product: "Petrol (MS)", cap: 20000, stock: 8420 },
    { name: "Tank 2 — Diesel", product: "Diesel (HSD)", cap: 30000, stock: 13980 },
    { name: "Tank 3 — Power Petrol", product: "Power Petrol", cap: 10000, stock: 2001 },
  ];
  for (const t of tanks) {
    R("tank", t.name, { product: t.product, qty: t.stock, status: t.stock / t.cap < 0.25 ? "Low stock" : "OK", data: { capacity: t.cap, reorder: Math.round(t.cap * 0.25) } });
    R("dip", `${t.name} dip reading`, { date: dstr(0), product: t.product, qty: t.stock - 35, status: "Recorded", data: { dipCm: Math.round(t.stock / 95), bookStock: t.stock, physical: t.stock - 35 } });
    R("stockrecon", `${t.name} reconciliation`, { date: dstr(0), product: t.product, qty: -35, status: "Variance", data: { opening: t.stock + 1100, received: 0, dispensed: 1100, physical: t.stock - 35 } });
    R("ordering", `Order ${t.product}`, { product: t.product, qty: Math.round(t.cap * 0.5), status: t.stock / t.cap < 0.25 ? "Pending" : "Planned", data: { supplier: "Demo Oil Supplier" } });
  }
  for (let i = 0; i < 6; i++) {
    const ordered = i % 2 ? 12000 : 9000;
    const received = ordered - [55, 0, 120, 30, 0, 85][i]!;
    R("intake", `Tanker delivery ${i + 1}`, { date: dstr(i * 5), product: i % 2 ? "Diesel (HSD)" : "Petrol (MS)", qty: received, amount: received * (i % 2 ? 88.9 : 100.9), status: "Received", party: "Demo Oil Supplier", data: { invoice: `INV-${2400 + i}`, tanker: `HR-38-DEMO-${i + 1}`, ordered, received } });
    R("tanker", `Tanker shortage check ${i + 1}`, { date: dstr(i * 5), product: i % 2 ? "Diesel (HSD)" : "Petrol (MS)", qty: ordered - received, status: ordered - received > 0 ? "Shortage" : "OK", party: "Demo Oil Supplier", data: { ordered, received } });
  }
  R("supplier", "Demo Oil Supplier", { status: "Active", amount: 485000, party: "Depot Road", data: { contact: "98XXXXXXXX", balance: 485000 } });
  R("supplier", "Demo Lubricants Distributor", { status: "Active", amount: 62000, data: { balance: 62000 } });
  R("dispenser", "Gilbarco Veeder-Root dispenser (2 nozzles)", { status: "Working", data: { nozzles: "P1, D1", nozzle: "P1", du: "DU-1 (demo)", tank: "Tank 1 — Petrol", tank_P1: "Tank 1 — Petrol", tank_D1: "Tank 2 — Diesel", adapter: "Orpak read-only via gateway (not connected; demo nozzle IDs)", make: "Gilbarco Veeder-Root (GVR)", nozzleCount: 2, preset_P1: "non-preset", preset_D1: "preset" } });
  R("dispenser", "Demo Power Petrol dispenser", { status: "Working", data: { nozzles: "P2", nozzle: "P2", du: "DU-2 (demo)", tank: "Tank 3 — Power Petrol", tank_P2: "Tank 3 — Power Petrol", adapter: "Demo sample only — client site has 1 GVR DU with 2 nozzles", make: "Demo Make", nozzleCount: 1, preset_P2: "non-preset" } });
  R("devices", "Orpak automation (existing system)", { status: "Not connected", data: { code: "ORPAK-01", kind: "FCC", adapter: "Authorized read-only SiteOmat/ForeSite third-party interface (version + licence TBC)", endpoint: "Site LAN via secure local gateway", lastSeen: "" } });
  R("devices", "Automatic Tank Gauge (ATG)", { status: "Not connected", data: { code: "ATG-01", kind: "ATG", adapter: "Vendor-approved ATG interface (not configured)", endpoint: "Local network via gateway", lastSeen: "" } });
  R("devices", "Local Integration Gateway", { status: "Not connected", data: { code: "GW-01", kind: "Gateway", adapter: "Pump Power gateway token", endpoint: "Pump LAN PC / mini-PC", lastSeen: "" } });
  R("devices", "Dispenser Simulator", { status: "Simulator", data: { code: "SIM-01", kind: "Simulator", adapter: "Built-in labelled simulator", endpoint: "This app (testing only)", lastSeen: "", simulated: 1 } });
  // Demo nozzle transactions (sample only) so Live Forecourt last-sale/last-txn populate in demo.
  const demoTxns: [string, string, number, string, string][] = [
    ["P1", "Petrol (MS)", 18.42, "non-preset", "09:17"],
    ["P1", "Petrol (MS)", 9.57, "preset", "10:42"],
    ["D1", "Diesel (HSD)", 42.18, "preset", "08:14"],
    ["D1", "Diesel (HSD)", 25.0, "non-preset", "11:05"],
    ["P2", "Power Petrol", 12.5, "non-preset", "09:48"],
  ];
  demoTxns.forEach(([nozzle, product, litres, presetMode, time], i) => {
    const price = products.find((x) => x.name === product)?.price ?? 0;
    R("sales", `${product} — Nozzle ${nozzle}`, {
      date: dstr(0), product, qty: litres, amount: Math.round(litres * price * 100) / 100,
      status: "Completed", party: i % 2 ? "UPI" : "Cash",
      data: { externalId: `DEMO-TXN-${i + 1}`, nozzle, price, presetMode, completedAt: `${dstr(0)}T${time}:00+05:30`, source: "demo", paymentMode: i % 2 ? "UPI" : "Cash", vehicle: `HR-38-DEMO-${i + 1}` },
    });
  });
  R("shift", "Shift A (6 AM – 2 PM)", { status: "Open", party: "Demo Operator 1", data: { staff: "4" } });
  R("shift", "Shift B (2 PM – 10 PM)", { status: "Scheduled", party: "Demo Operator 2", data: { staff: "4" } });
  R("shift", "Shift C (10 PM – 6 AM)", { status: "Scheduled", party: "Demo Operator 3", data: { staff: "2" } });

  // Credit
  const parties = [
    { name: "Demo Transport Co.", limit: 200000, slips: [42000, 38500, 51000], paid: 60000 },
    { name: "Demo Constructions", limit: 150000, slips: [28000, 33500], paid: 20000 },
    { name: "Demo Fleet Services", limit: 100000, slips: [19500, 22100, 17800], paid: 40000 },
    { name: "Demo Farmer Group", limit: 50000, slips: [9400, 11200], paid: 5000 },
  ];
  for (const p of parties) {
    const outstanding = p.slips.reduce((a, b) => a + b, 0) - p.paid;
    R("creditcustomers", p.name, { status: outstanding > p.limit ? "Over limit" : "Active", amount: outstanding, party: p.name, data: { limit: p.limit, phone: "98XXXXXXXX" } });
    R("creditlimit", `${p.name} limit`, { party: p.name, amount: p.limit, status: outstanding > p.limit ? "Over limit" : "Within limit", data: { limit: p.limit, outstanding } });
    R("outstanding", `${p.name} outstanding`, { party: p.name, amount: outstanding, status: outstanding > p.limit ? "Overdue" : "Due", date: dstr(2) });
    R("statement", `${p.name} statement`, { party: p.name, amount: outstanding, status: "Ready", date: dstr(0) });
    p.slips.forEach((amt, i) => R("creditslips", `Credit slip CS-${100 + i} — ${p.name}`, {
      party: p.name, amount: amt, date: dstr(3 + i * 4), status: "Open", product: "Diesel (HSD)",
      qty: Math.round(amt / 92.3), data: { vehicle: `HR-38-DEMO-${i + 1}`, driver: "Demo Driver" },
    }));
    R("creditslips", `Payment received — ${p.name}`, { party: p.name, amount: -p.paid, date: dstr(1), status: "Paid", data: { mode: "Bank transfer" } });
  }

  // Money / accounts
  R("bank", "Demo Current Account", { amount: 1285400, status: "Active", party: "Demo Bank", data: { account: "XXXXXX4821" } });
  R("bank", "Cash deposit", { date: dstr(1), amount: 250000, status: "Deposited" });
  R("pettycash", "Petty cash float", { amount: 10000, status: "Active", data: { balance: 6420 } });
  R("purchase", "Fuel purchase invoice INV-2405", { amount: 1068000, status: "Payable", party: "Demo Oil Supplier", date: dstr(2), data: { due: dstr(-5) } });
  R("accounting", "Sales journal", { amount: 8128922, status: "Posted", date: dstr(0), data: { account: "Fuel Sales" } });
  R("accounting", "Purchase journal", { amount: 7850000, status: "Posted", date: dstr(0), data: { account: "Fuel Purchase" } });
  R("tax", "GST on lubricants & shop", { amount: 18450, status: "Filed", date: dstr(8), data: { rate: "18%", note: "Petrol/diesel VAT is state-wise; GST applies to shop/lubes" } });
  R("profitloss", "Monthly P&L (demo)", { amount: 214600, status: "Estimated", date: dstr(0) });
  R("analytics", "Sales trend snapshot", { status: "Ready", date: dstr(0) });
  R("advancedanalytics", "Forecast snapshot", { status: "Ready", date: dstr(0) });

  // Shop
  const shop = [["Engine Oil 3.5L", 42, 1450], ["Coolant 1L", 65, 320], ["Brake Oil 500ml", 8, 210], ["Wiper Blade", 26, 450], ["Car Shampoo", 18, 280]] as const;
  for (const [name, qty, price] of shop) {
    R("shop", name, { qty, amount: price, status: qty < 10 ? "Reorder" : "In stock", data: { reorder: 10, barcode: `890DEMO${qty}` } });
    R("lubricants", name, { qty, amount: price, status: "In stock" });
    R("barcode", `${name} label`, { status: "Printed", data: { code: `890DEMO${qty}` } });
  }
  R("pos", "POS sale — Engine Oil", { amount: 1450, qty: 1, status: "Paid", date: dstr(0), data: { mode: "UPI" } });
  R("retailpurchase", "Lubricant purchase order", { amount: 86000, status: "Ordered", party: "Demo Lubricants Distributor", date: dstr(3) });

  // Staff / ops
  const staff = ["Demo Operator 1", "Demo Operator 2", "Demo Cashier", "Demo Manager", "Demo Helper"];
  staff.forEach((name, i) => {
    R("staff", name, { status: "Active", party: i === 3 ? "Manager" : i === 2 ? "Cashier" : "Operator", data: { phone: "98XXXXXXXX", joined: "2024-04-01" } });
    R("payroll", `${name} salary`, { party: name, amount: 16000 + i * 2500, status: "Paid", date: dstr(5), data: { deductions: 800 } });
    R("scheduling", `${name} roster`, { party: name, status: i % 2 ? "Shift B" : "Shift A", date: dstr(0) });
  });
  R("machines", "Generator 25 kVA", { status: "Working", data: { serviceDue: dstr(-18) } });
  R("machines", "Air compressor", { status: "Working", data: { serviceDue: dstr(-40) } });
  R("power", "Electricity bill", { amount: 28400, status: "Paid", date: dstr(6), qty: 3420, data: { unit: "kWh" } });
  R("power", "Generator run hours", { qty: 46, status: "Recorded", date: dstr(0), data: { fuelUsed: 138 } });
  R("safety", "Daily safety checklist", { status: "Done", date: dstr(0) });
  R("safety", "Fire extinguisher check", { status: "Due soon", date: dstr(-9) });
  R("cleanliness", "Forecourt cleaning", { status: "Done", date: dstr(0), party: "Demo Helper" });
  R("incidents", "Minor fuel spill cleaned", { status: "Resolved", date: dstr(12) });
  R("licenses", "Petroleum storage licence", { status: "Expiring", date: dstr(-24), data: { authority: "PESO (demo)" } });
  R("licenses", "Trade licence", { status: "Valid", date: dstr(-180) });
  R("licenses", "Pollution NOC", { status: "Expiring", date: dstr(-41) });
  R("inspections", "Weights & measures inspection", { status: "Scheduled", date: dstr(-12) });
  R("documents", "Demo licence scan.pdf", { status: "Stored", date: dstr(20), data: { type: "PDF" } });
  R("documents", "Demo price chart.xlsx", { status: "Stored", date: dstr(4), data: { type: "Excel" } });
  R("import", "Sample CSV import", { status: "Completed", date: dstr(7), qty: 120 });
  R("export", "Day report export", { status: "Completed", date: dstr(0) });
  R("printing", "Day report print", { status: "Printed", date: dstr(0), data: { size: "A4" } });
  R("backup", "Demo backup", { status: "Completed", date: dstr(0) });
  R("sync", "Offline sync status", { status: "Synced", date: dstr(0), qty: 0 });
  const roles = ["Super Administrator", "Petrol Pump Owner", "Branch Manager", "Accountant", "Cashier", "Fuel Operator", "Inventory Manager", "HR Manager", "Auditor"];
  roles.forEach((role, i) => R("users", `Demo ${role}`, { status: "Active", party: role, data: { permissions: i < 2 ? "All modules" : "Role based" } }));
  R("notifications", "Low stock: Power Petrol tank", { status: "Unread", date: dstr(0) });
  R("notifications", "Licence expiring in 24 days", { status: "Unread", date: dstr(0) });
  R("search", "Universal search (Ctrl+K)", { status: "Ready" });
  R("dashboard", "Executive dashboard", { status: "Live", date: dstr(0) });
  return rows;
}
