// Independent document/file storage on the local filesystem (DATA_DIR/blobs).
// Download URLs are HMAC-signed and expire; the raw path is never exposed.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { BlobStore } from "./runtime.ts";

export class FileBlobStore implements BlobStore {
  private root: string;
  private secret: string;

  constructor(dataDir: string, secret?: string) {
    this.root = resolve(join(dataDir, "blobs"));
    mkdirSync(this.root, { recursive: true });
    if (secret) {
      this.secret = secret;
    } else {
      const secretFile = join(dataDir, ".blob-secret");
      if (existsSync(secretFile)) this.secret = readFileSync(secretFile, "utf8").trim();
      else {
        this.secret = randomBytes(32).toString("hex");
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(secretFile, this.secret, { mode: 0o600 });
      }
    }
  }

  private pathFor(key: string): string {
    const clean = key.replace(/\\/g, "/").replace(/^\/+/, "");
    const path = resolve(join(this.root, clean));
    if (path !== this.root && !path.startsWith(this.root + sep)) {
      throw new Error("Invalid document key.");
    }
    return path;
  }

  async put(key: string, bytes: Uint8Array, opts?: { contentType?: string }): Promise<void> {
    const path = this.pathFor(key);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    writeFileSync(path + ".meta.json", JSON.stringify({ contentType: opts?.contentType ?? "application/octet-stream" }));
  }

  private sign(key: string, exp: number): string {
    return createHmac("sha256", this.secret).update(`${key}|${exp}`).digest("hex");
  }

  async getUrl(key: string): Promise<string> {
    const exp = Date.now() + 15 * 60 * 1000;
    return `/api/blobs/${encodeURIComponent(key)}?exp=${exp}&sig=${this.sign(key, exp)}`;
  }

  verify(key: string, exp: number, sig: string): boolean {
    if (!exp || exp < Date.now() || !sig) return false;
    const expected = Buffer.from(this.sign(key, exp));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  async head(key: string): Promise<{ contentType: string; size: number } | null> {
    const path = this.pathFor(key);
    if (!existsSync(path)) return null;
    let contentType = "application/octet-stream";
    try {
      contentType = JSON.parse(readFileSync(path + ".meta.json", "utf8")).contentType ?? contentType;
    } catch { /* sidecar optional */ }
    return { contentType, size: statSync(path).size };
  }

  read(key: string): Buffer {
    return readFileSync(this.pathFor(key));
  }

  async delete(key: string): Promise<void> {
    const path = this.pathFor(key);
    rmSync(path, { force: true });
    rmSync(path + ".meta.json", { force: true });
  }
}
