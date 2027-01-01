import { describe, expect, it } from "vitest";

import { recentThreads, type RecentThreadSource } from "./recent";

const thread = (id: string, latestAttentionAt: number, change: Partial<RecentThreadSource> = {}): RecentThreadSource => ({
  id,
  displayTitle: `Thread ${id}`,
  isHidden: false,
  isArchived: false,
  isUnread: false,
  hasPendingInteraction: false,
  latestAttentionAt,
  ...change,
});

describe("recentThreads", () => {
  it("lists the latest activity first, without the one on screen", () => {
    const threads = [thread("a", 1), thread("b", 3), thread("c", 2)];
    expect(recentThreads(threads, "b").map((t) => t.id)).toEqual(["c", "a"]);
  });

  it("leaves out hidden helper threads and archived ones", () => {
    const threads = [thread("a", 1), thread("hidden", 5, { isHidden: true }), thread("old", 4, { isArchived: true })];
    expect(recentThreads(threads, null).map((t) => t.id)).toEqual(["a"]);
  });

  it("keeps to the limit", () => {
    const threads = Array.from({ length: 9 }, (_, i) => thread(String(i), i));
    expect(recentThreads(threads, null, 5).map((t) => t.id)).toEqual(["8", "7", "6", "5", "4"]);
  });

  it("marks a thread that waits for an answer or has an unread reply", () => {
    const threads = [thread("asks", 3, { hasPendingInteraction: true }), thread("unread", 2, { isUnread: true }), thread("quiet", 1)];
    expect(recentThreads(threads, null).map((t) => t.status)).toEqual(["Needs you", "Unread", null]);
  });

  it("prioritizes requests for input over ongoing work and unread messages", () => {
    const threads = [
      thread("ask", 3, {status:"active", hasPendingInteraction:true, isUnread:true}),
      thread("busy", 2, {status:"active", isUnread:true}),
      thread("starting", 1, {status:"starting"}),
    ];
    expect(recentThreads(threads, null).map(t => t.status)).toEqual(["Needs you", "Working", "Working"]);
  });

  it("puts threads that need you first, then unread ones, then the rest, each by latest activity", () => {
    const threads = [
      thread("quiet", 90),
      thread("busy", 80, { status: "active", isUnread: true }),
      thread("unread-old", 10, { isUnread: true }),
      thread("unread-new", 20, { isUnread: true }),
      thread("ask-old", 1, { hasPendingInteraction: true }),
      thread("ask-new", 2, { indicator: "waiting-for-input" }),
    ];
    expect(recentThreads(threads, null).map((t) => t.id)).toEqual(["ask-new", "ask-old", "busy", "unread-new", "unread-old"]);
    expect(recentThreads(threads, null, 6).at(-1)?.id).toBe("quiet");
  });

  it("counts a thread that just started working as recent activity", () => {
    const threads = [thread("finished", 5), thread("restarted", 1, { status: "active", experimental_statusChangedAt: 9 })];
    expect(recentThreads(threads, null).map((t) => t.id)).toEqual(["restarted", "finished"]);
  });

  it("does not reorder the list it was given", () => {
    const threads = [thread("a", 1), thread("b", 2)];
    recentThreads(threads, null);
    expect(threads.map((t) => t.id)).toEqual(["a", "b"]);
  });
});
