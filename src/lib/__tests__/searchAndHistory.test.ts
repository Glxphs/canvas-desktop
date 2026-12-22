import { beforeEach, describe, expect, it } from "vitest";
import {
  clearRecentHistory,
  loadRecentHistory,
  recordRecentHistory,
} from "@/lib/localData";
import {
  loadSearchIndex,
  searchPersistedIndex,
  upsertSearchIndexEntries,
} from "@/lib/searchIndex";

describe("persistent global search index", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("persists, deduplicates, and ranks multi-term search queries", () => {
    upsertSearchIndexEntries("acc1", [
      {
        id: "web-sp:10:lab1",
        kind: "website-subpage",
        courseId: 10,
        courseLabel: "COMP2211",
        title: "Lab 1 - NumPy",
        subtitle: "COMP2211 · Labs",
        badge: "Subpage",
      },
      {
        id: "deep-a-10-101",
        kind: "assignment",
        courseId: 10,
        courseLabel: "COMP2211",
        title: "Programming Assignment 1",
        subtitle: "COMP2211",
        badge: "Assignment",
        route: "/courses/10/assignments/101",
      },
    ]);

    expect(loadSearchIndex("acc1")).toHaveLength(2);
    const hits = searchPersistedIndex("acc1", "comp2211 numpy");
    expect(hits).toHaveLength(1);
    expect(hits[0].title).toBe("Lab 1 - NumPy");
  });
});

describe("recent study history", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("keeps most recent unique items and clears cleanly", () => {
    recordRecentHistory("acc1", {
      id: "file:1",
      kind: "file",
      title: "Ch1.pdf",
      subtitle: "Course File",
    });
    recordRecentHistory("acc1", {
      id: "webpage:lab1",
      kind: "webpage",
      title: "Lab 1 - NumPy",
      subtitle: "Course Website Subpage",
    });
    recordRecentHistory("acc1", {
      id: "file:1",
      kind: "file",
      title: "Ch1.pdf",
      subtitle: "Course File",
    });

    const list = loadRecentHistory("acc1");
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe("file:1");
    expect(list[1].id).toBe("webpage:lab1");

    clearRecentHistory("acc1");
    expect(loadRecentHistory("acc1")).toHaveLength(0);
  });
});
