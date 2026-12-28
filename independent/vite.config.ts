import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Frontend build for the independent deployment. In development the API is
// proxied to the Express backend on :8787; in production the backend serves
// client/dist itself, so no proxy is needed.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "client/dist", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8787" },
  },
});
