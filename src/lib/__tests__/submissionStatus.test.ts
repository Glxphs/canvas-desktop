import { describe, expect, it } from "vitest";
import { submissionClosedReason } from "@/lib/submissionStatus";
import type { CanvasAssignment } from "@/types/canvas";

const NOW = Date.parse("2026-12-22T10:00:00Z");
const make = (extra: Partial<CanvasAssignment>) =>
  ({ id: 1, name: "Homework", allowed_attempts: -1, ...extra }) as CanvasAssignment;

describe("submissionClosedReason", () => {
  it("keeps open and past-due assignments available", () => {
    expect(submissionClosedReason(make({}), NOW)).toBeNull();
    expect(submissionClosedReason(make({ due_at: "2026-12-01T10:00:00Z" }), NOW)).toBeNull();
    expect(submissionClosedReason(make({ lock_at: "2026-12-23T10:00:00Z" }), NOW)).toBeNull();
  });

  it("closes locked, unopened, expired and used-up assignments", () => {
    expect(submissionClosedReason(make({ locked_for_user: true }), NOW)).toMatch(/Locked/);
    expect(submissionClosedReason(make({ unlock_at: "2026-12-23T10:00:00Z" }), NOW)).toMatch(/^Opens/);
    expect(submissionClosedReason(make({ lock_at: "2026-12-21T10:00:00Z" }), NOW)).toMatch(/^Closed/);
    const used = make({ allowed_attempts: 2, submission: { attempt: 2 } as CanvasAssignment["submission"] });
    expect(submissionClosedReason(used, NOW)).toMatch(/No attempts left/);
  });
});
