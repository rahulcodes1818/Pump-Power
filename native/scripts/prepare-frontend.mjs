// Copies the independent client build (independent/client/dist, built with
// Vite — no Muse runtime) into native/dist for Tauri bundling
// and injects the native runtime config (server URL placeholder the user
// sets on first launch; session token is entered at login, never baked in).
// Run after building the web client:  node scripts/prepare-frontend.mjs
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const webDist = join(root, "..", "independent", "client", "dist");
const out = join(root, "dist");

if (!existsSync(join(webDist, "index.html"))) {
  console.error("Independent client build not found at", webDist, "- run: cd independent && npm install && npm run build:client");
  process.exit(1);
}
cpSync(webDist, out, { recursive: true });

const indexPath = join(out, "index.html");
let html = readFileSync(indexPath, "utf8");
const config = `<script>window.__PP_NATIVE_CONFIG__={native:true,serverUrl:"",actionsPath:"/api/actions"};</script>`;
if (!html.includes("__PP_NATIVE_CONFIG__")) {
  html = html.replace("</head>", `${config}</head>`);
  writeFileSync(indexPath, html);
}
console.log("Native frontend prepared in", out);
