// PDFKit ships without bundled types in some versions; @types/pdfkit is a
// devDependency, this fallback keeps typecheck green on a fresh clone.
declare module "pdfkit" {
  interface PdfDoc {
    on(event: string, cb: (chunk: Buffer) => void): void;
    fontSize(n: number): PdfDoc;
    fillColor(c: string): PdfDoc;
    font(name: string): PdfDoc;
    text(t: string, x?: number, y?: number, opts?: Record<string, unknown>): PdfDoc;
    moveDown(): PdfDoc;
    addPage(): PdfDoc;
    end(): void;
    y: number;
    page: { margins: { left: number }; height: number };
  }
  const PDFDocument: new (opts?: Record<string, unknown>) => PdfDoc;
  export default PDFDocument;
}
