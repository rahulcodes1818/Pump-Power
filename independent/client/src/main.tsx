import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { isNative, restoreNativeConfig, serverBase, setServerBase } from "./native";
import "./theme.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
});

// Native first launch: the app must know which Pump Power server to talk to.
// The URL is stored in the app-private secure store, never baked into code.
function Root() {
  const [ready, setReady] = useState(!isNative());
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    void restoreNativeConfig().then(() => setReady(Boolean(serverBase())));
  }, []);
  if (ready) return <App />;
  return (
    <main style={{ maxWidth: 480, margin: "10vh auto", padding: 24, fontFamily: "system-ui" }}>
      <h1>Pump Power server</h1>
      <p>Enter your Pump Power server address (for example https://pump.example.com or http://192.168.1.10:8787).</p>
      <label>
        Server URL
        <input aria-label="Server URL" value={url} onChange={(e) => setUrl(e.target.value)}
          placeholder="https://…" style={{ display: "block", width: "100%", padding: 12, margin: "8px 0" }} />
      </label>
      {error && <p role="alert" style={{ color: "#b91c1c" }}>{error}</p>}
      <button
        style={{ padding: "12px 20px", fontWeight: 700 }}
        onClick={() => {
          if (!/^https?:\/\/.+/.test(url.trim())) { setError("Enter a full http:// or https:// server URL."); return; }
          void setServerBase(url).then(() => setReady(true));
        }}
      >
        Connect
      </button>
    </main>
  );
}

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("missing root element");
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
