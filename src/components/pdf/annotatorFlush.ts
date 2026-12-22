/**
 * The open PDF annotator registers how to save its pending edits, so the file
 * panel can wait for that before it closes or shows another file.
 */
type Flush = () => Promise<unknown>;
let activeFlush: Flush | null = null;

export function registerAnnotatorFlush(flush: Flush): () => void {
  activeFlush = flush;
  return () => {
    if (activeFlush === flush) activeFlush = null;
  };
}

/** Saves the open annotator's pending edits; gives up waiting after `timeoutMs`. */
export async function flushActiveAnnotator(timeoutMs = 5000): Promise<void> {
  if (!activeFlush) return;
  await Promise.race([
    activeFlush().catch(() => {}),
    new Promise((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}
