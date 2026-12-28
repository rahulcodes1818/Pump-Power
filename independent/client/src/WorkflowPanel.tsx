// Dedicated workflow runner shown inside every tool workspace.
// Fields come from shared/workflows.ts (same registry the server executes),
// so each of the 240 tools runs its own business logic — payroll, credit
// limit, stock reconciliation, bank matching, GST, ageing, … — and the
// result is saved as an audited record by the backend.
import { useMemo, useState } from "react";
import { findWorkflow } from "../../shared/workflows";
import { notifyNative, saveFileNative, serverBase } from "./native";

export async function serverExport(
  format: "xlsx" | "docx" | "pptx" | "pdf" | "csv",
  accountToken: string, adminToken: string,
): Promise<void> {
  const response = await fetch(`${serverBase()}/api/export/${format}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionToken: accountToken || undefined,
      adminToken: adminToken || undefined,
    }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `Export failed (${response.status})`);
  }
  const blob = await response.blob();
  const filename = `pumppower-report-${new Date().toISOString().slice(0, 10)}.${format}`;
  if (await saveFileNative(filename, await blob.text())) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function WorkflowPanel(props: {
  moduleId: string; tool: string; accountToken: string; adminToken: string;
  canWrite: boolean; flash: (m: string) => void; onDone: () => void;
}) {
  const workflow = useMemo(() => findWorkflow(props.moduleId, props.tool), [props.moduleId, props.tool]);
  const [input, setInput] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>("");
  const [error, setError] = useState<string>("");
  if (!workflow) return null;

  const run = async () => {
    setBusy(true); setError(""); setResult("");
    try {
      const response = await fetch(`${serverBase()}/api/workflows/${workflow.module}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: workflow.tool, input,
          sessionToken: props.accountToken || undefined,
          adminToken: props.adminToken || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; summary?: string; savedId?: number };
      if (!response.ok) throw new Error(data.error ?? `Workflow failed (${response.status})`);
      setResult(data.summary ?? "Done.");
      props.flash(`${workflow.tool}: ${data.summary ?? "done"}`);
      if (data.savedId) void notifyNative("Pump Power", `${workflow.tool} saved.`);
      props.onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Workflow failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={`${workflow.tool} dedicated workflow`} className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3">
      <h3 className="text-sm font-bold">{workflow.tool} — dedicated workflow</h3>
      {workflow.fields.length > 0 ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {workflow.fields.map((field) => (
            <label key={field.key} className="text-sm font-semibold">
              {field.label}{field.required ? " *" : ""}
              {field.type === "select" ? (
                <select aria-label={field.label} value={input[field.key] ?? field.options?.[0] ?? ""}
                  onChange={(e) => setInput({ ...input, [field.key]: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                  {(field.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input aria-label={field.label} type={field.type === "number" ? "number" : field.type}
                  inputMode={field.type === "number" ? "decimal" : undefined}
                  value={input[field.key] ?? ""}
                  onChange={(e) => setInput({ ...input, [field.key]: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
              )}
            </label>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-sm text-[var(--dim)]">Runs directly on your saved records — no input needed.</p>
      )}
      <button onClick={() => void run()} disabled={busy || !props.canWrite}
        className="mt-3 rounded-full bg-orange-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {busy ? "Running…" : props.canWrite ? `Run ${workflow.tool}` : `Read-only (${"role"})`}
      </button>
      {result && <p role="status" className="mt-2 rounded-lg bg-green-50 px-3 py-2 text-sm font-semibold text-green-800">{result}</p>}
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
    </section>
  );
}
