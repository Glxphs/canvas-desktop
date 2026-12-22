import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDraftKey,
  clearAccountDrafts,
  clearDraftIfRevisionMatches,
  discardDraft,
  readDraft,
  resetAllDraftsForTests,
  writeDraft,
} from "@/lib/drafts";

describe("drafts store lifecycle and isolation", () => {
  beforeEach(() => {
    resetAllDraftsForTests();
  });

  it("isolates drafts by account and record even with matching numeric IDs", () => {
    const kA = buildDraftKey("reply", "acc-a", 501);
    const kB = buildDraftKey("reply", "acc-b", 501);
    expect(kA).not.toBe(kB);
    expect(buildDraftKey("reply", "", 501)).toBeNull();

    writeDraft(kA, "Hello from A");
    writeDraft(kB, "Hello from B");

    expect(readDraft(kA)?.value).toBe("Hello from A");
    expect(readDraft(kB)?.value).toBe("Hello from B");

    clearAccountDrafts("acc-a");
    expect(readDraft(kA)).toBeNull();
    expect(readDraft(kB)?.value).toBe("Hello from B");
  });

  it("separates text and URL assignment drafts and clears only matching revision", () => {
    const textKey = buildDraftKey("asg-text", "acc-a", 101, 1001);
    const urlKey = buildDraftKey("asg-url", "acc-a", 101, 1001);

    const rev1 = writeDraft(textKey, "<p>First draft</p>")!;
    writeDraft(urlKey, "https://example.com");

    // Simulate newer edit while submit is in flight
    const rev2 = writeDraft(textKey, "<p>Newer edit</p>")!;
    expect(clearDraftIfRevisionMatches(textKey, rev1.revision)).toBe(false);
    expect(readDraft(textKey)?.value).toBe("<p>Newer edit</p>");

    // Matching revision clears text draft without touching URL draft
    expect(clearDraftIfRevisionMatches(textKey, rev2.revision)).toBe(true);
    expect(readDraft(textKey)).toBeNull();
    expect(readDraft(urlKey)?.value).toBe("https://example.com");

    discardDraft(urlKey);
    expect(readDraft(urlKey)).toBeNull();
  });

  it("flags storageFailed without losing in-memory draft if sessionStorage throws", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const key = buildDraftKey("reply", "acc-a", 999);
    const entry = writeDraft(key, "Safe in memory");
    expect(entry?.storageFailed).toBe(true);
    expect(readDraft(key)?.value).toBe("Safe in memory");
    spy.mockRestore();
  });
});
