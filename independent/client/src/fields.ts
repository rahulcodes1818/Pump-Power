// Replacement for the Muse actionFields build macro: returns a deep proxy
// of empty attribute objects, so `{...FIELDS.saveRecord.title}` spreads
// nothing and inputs keep their explicit aria-labels/placeholders. Server
// zod schemas remain the single source of validation truth.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function actionFields<T = unknown>(): any {
  const proxy: unknown = new Proxy(function () { /* noop */ }, {
    get: () => proxy,
    apply: () => proxy,
  });
  return proxy;
}
