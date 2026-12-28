// Pump Power independent backend entry point.
// Configuration comes from environment variables (see .env.example).
// Node 24 runs this TypeScript directly:  node server/src/index.ts
// Production: npm run build && npm start
// (compiled entry: server/dist/server/src/index.js)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "./app.ts";

// Minimal .env loader (KEY=VALUE lines) so no extra dependency is needed.
const envFile = join(process.cwd(), ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (match && match[1] && process.env[match[1]] === undefined) {
      process.env[match[1]] = (match[2] ?? "").replace(/^["']|["']$/g, "");
    }
  }
}

const port = Number(process.env["PORT"] ?? 8787);
const host = process.env["HOST"] ?? "0.0.0.0";
const dataDir = process.env["DATA_DIR"] ?? join(process.cwd(), "data");
const dbPath = process.env["DATABASE_PATH"] ?? join(dataDir, "pump-power.db");

const { app } = createApp({
  dbPath,
  dataDir,
  setupToken: process.env["SETUP_TOKEN"] || undefined,
  blobSecret: process.env["BLOB_SECRET"] || undefined,
  corsOrigin: process.env["CORS_ORIGIN"] || undefined,
});

app.listen(port, host, () => {
  console.log(`Pump Power backend listening on http://${host}:${port}`);
  console.log(`Database: ${dbPath}`);
  console.log(`Health:   http://localhost:${port}/api/health`);
  if (!process.env["SETUP_TOKEN"]) {
    console.log("SETUP_TOKEN is not set: first Owner/Admin provisioning is disabled until you set it in .env and restart.");
  }
  console.log("Integrations: Orpak / Razorpay / Tally / ATG = NOT CONNECTED (vendor access required).");
});
