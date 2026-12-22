import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

import { isTransferStopped, useAppStore, watchStopAll } from "@/store/useAppStore";

const find = (id: string) => useAppStore.getState().transfers.find((t) => t.id === id)!;

describe("stopping transfers", () => {
  beforeEach(() => {
    invoke.mockClear();
    useAppStore.setState({ transfers: [] });
  });

  it("stops a transfer and ignores late progress or failure updates", () => {
    const { upsertTransfer, stopTransfer } = useAppStore.getState();
    upsertTransfer({ id: "a", name: "lecture.mp4", status: "active" });
    stopTransfer("a");
    expect(invoke).toHaveBeenCalledWith("cancel_transfer", { id: "a" });
    expect(find("a").status).toBe("stopped");

    upsertTransfer({ id: "a", bytes: 10, status: "active" });
    upsertTransfer({ id: "a", status: "error", error: "Transfer stopped" });
    expect(find("a").status).toBe("stopped");
    expect(find("a").error).toBeUndefined();
  });

  it("treats the backend's stop error as stopped, not failed", () => {
    const { upsertTransfer } = useAppStore.getState();
    upsertTransfer({ id: "b", status: "active" });
    upsertTransfer({ id: "b", status: "error", error: "Transfer stopped" });
    expect(find("b").status).toBe("stopped");
    expect(isTransferStopped("Transfer stopped")).toBe(true);
    expect(isTransferStopped(new Error("HTTP 500"))).toBe(false);
  });

  it("Stop all stops active transfers and signals bulk loops", () => {
    const { upsertTransfer, stopAllTransfers } = useAppStore.getState();
    upsertTransfer({ id: "c", status: "active" });
    upsertTransfer({ id: "d", status: "done" });
    const stopped = watchStopAll();
    expect(stopped()).toBe(false);
    stopAllTransfers();
    expect(stopped()).toBe(true);
    expect(find("c").status).toBe("stopped");
    expect(find("d").status).toBe("done");
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
