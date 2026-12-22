import { describe, expect, it } from "vitest";
import { describeCourseSync } from "@/lib/courseSyncStatus";
import type { CourseSyncLastRun } from "@/lib/localData";

const run = (over: Partial<CourseSyncLastRun> = {}): CourseSyncLastRun => ({
  finishedAt: new Date().toISOString(),
  downloaded: 4,
  skipped: 2,
  filtered: 0,
  failed: 0,
  processed: 6,
  total: 6,
  cancelled: false,
  ...over,
});

describe("describeCourseSync", () => {
  it("prompts to link a folder when none is set", () => {
    expect(describeCourseSync({ folderPath: null }).kind).toBe("unlinked");
  });

  it("reports scanning, syncing and stopping while a run is active", () => {
    expect(
      describeCourseSync({ folderPath: "/x", active: { status: "Scanning", done: 0, total: 0 } }).kind
    ).toBe("scanning");
    const syncing = describeCourseSync({
      folderPath: "/x",
      active: { status: "Syncing 3 / 10: a.pdf…", done: 2, total: 10 },
    });
    expect(syncing.label).toBe("Syncing 3/10");
    expect(
      describeCourseSync({
        folderPath: "/x",
        active: { status: "", done: 2, total: 10, stopping: true },
      }).kind
    ).toBe("stopping");
  });

  it("shows an active run even when offline or unlinked", () => {
    expect(
      describeCourseSync({
        folderPath: null,
        isOffline: true,
        active: { status: "", done: 0, total: 5 },
      }).kind
    ).toBe("syncing");
  });

  it("distinguishes never-synced, offline, stopped, failed and synced", () => {
    expect(describeCourseSync({ folderPath: "/x" }).kind).toBe("never");
    expect(describeCourseSync({ folderPath: "/x", lastRun: run(), isOffline: true }).kind).toBe(
      "offline"
    );
    const stopped = describeCourseSync({
      folderPath: "/x",
      lastRun: run({ cancelled: true, processed: 3, total: 9 }),
    });
    expect(stopped.kind).toBe("stopped");
    expect(stopped.label).toBe("Stopped 3/9");
    expect(describeCourseSync({ folderPath: "/x", lastRun: run({ failed: 2 }) }).label).toBe(
      "2 failed"
    );
    expect(
      describeCourseSync({ folderPath: "/x", lastRun: run({ error: "Network down" }) }).tone
    ).toBe("urgent");
    const synced = describeCourseSync({ folderPath: "/x", lastRun: run() });
    expect(synced.kind).toBe("synced");
    expect(synced.label).toBe("Synced just now");
  });
});
