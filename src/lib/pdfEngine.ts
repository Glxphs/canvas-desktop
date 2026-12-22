import { localEngine } from "@embedpdf/engine";

// One PDFium engine (in a worker) for the app; it starts on first use.
// Import this module lazily: the engine is large.
export const engine = localEngine();

/** The text of every page, in order. */
export async function extractPdfPages(bytes: Uint8Array): Promise<string[]> {
  const doc = await engine.open({
    kind: "bytes",
    id: `file-search:${crypto.randomUUID()}`,
    bytes,
  });
  try {
    const { pages } = await doc.pages.list();
    const texts: string[] = [];
    for (const p of pages) {
      texts[p.index] = (await doc.page(p.ref).text.get()).text ?? "";
    }
    return texts;
  } finally {
    await doc.close().catch(() => {});
  }
}
