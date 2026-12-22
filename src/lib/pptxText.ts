/**
 * Reads the text of each slide in a .pptx file (a zip of XML parts).
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  // Corrupt data also rejects the read below, which is where it gets reported
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** Lists a zip's entries; each is only decompressed when read. */
function openZip(bytes: Uint8Array): Map<string, () => Promise<string>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== EOCD_SIGNATURE) end--;
  if (end < 0) throw new Error("Not a readable PowerPoint file");

  const entries = new Map<string, () => Promise<string>>();
  const utf8 = new TextDecoder();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== CENTRAL_SIGNATURE) {
      throw new Error("Not a readable PowerPoint file");
    }
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, async () => {
      const start =
        local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + size);
      return utf8.decode(method === 0 ? data : await inflate(data));
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function parseXml(xml: string): Document {
  return new DOMParser().parseFromString(xml, "application/xml");
}

/** Path of the part a relationship points to, resolved against the part that owns it. */
function resolvePart(owner: string, target: string): string {
  return decodeURIComponent(new URL(target, `http://pptx/${owner}`).pathname.slice(1));
}

function relsPathFor(part: string): string {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash)}/_rels${part.slice(slash)}.rels`;
}

function isInsideFallback(el: Element): boolean {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.localName === "Fallback") return true;
  }
  return false;
}

/** One line per paragraph; text split over several formatting runs is joined back together. */
function paragraphText(xml: string): string {
  return Array.from(parseXml(xml).getElementsByTagNameNS("*", "p"))
    // The same shape again, for older PowerPoint versions
    .filter((p) => !isInsideFallback(p))
    .map((p) =>
      Array.from(p.getElementsByTagNameNS("*", "*"))
        .map((el) => (el.localName === "t" ? el.textContent : el.localName === "br" ? " " : ""))
        .join("")
        .trim()
    )
    .filter(Boolean)
    .join("\n");
}

/** The text of every slide, in the order PowerPoint shows and numbers them. */
export async function extractPptxPages(bytes: Uint8Array): Promise<string[]> {
  const zip = openZip(bytes);
  const read = async (part: string) => (await zip.get(part)?.()) ?? "";
  const relsOf = async (part: string) => {
    const xml = await read(relsPathFor(part));
    if (!xml) return [];
    return Array.from(parseXml(xml).getElementsByTagNameNS("*", "Relationship"))
      .filter((r) => r.getAttribute("TargetMode") !== "External")
      .map((r) => ({
        id: r.getAttribute("Id"),
        type: r.getAttribute("Type") ?? "",
        part: resolvePart(part, r.getAttribute("Target") ?? ""),
      }));
  };

  const presentation = "ppt/presentation.xml";
  if (!zip.has(presentation)) throw new Error("Not a readable PowerPoint file");
  const slideParts = new Map((await relsOf(presentation)).map((r) => [r.id, r.part]));
  // Slide file names say nothing about their order; this list does
  const slides = Array.from(
    parseXml(await read(presentation)).getElementsByTagNameNS("*", "sldId")
  ).flatMap((el) => {
    // Sections list the slides a second time, without this relationship id
    const relId = Array.from(el.attributes).find((a) => a.localName === "id" && a.prefix)?.value;
    return relId ? [slideParts.get(relId) ?? ""] : [];
  });

  const texts: string[] = [];
  for (const slide of slides) {
    const parts = [slide];
    for (const rel of await relsOf(slide)) {
      // SmartArt keeps its text in a separate part
      if (rel.type.endsWith("/diagramData")) parts.push(rel.part);
    }
    const found = await Promise.all(parts.map(async (p) => paragraphText(await read(p))));
    texts.push(found.filter(Boolean).join("\n"));
  }
  return texts;
}
