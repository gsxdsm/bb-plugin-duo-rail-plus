// The thread list in More and in the long-press switcher: threads that need you, then unread ones,
// then the rest, each with the latest activity first. Pure, over the SDK's sidebar view (`experimental_useSidebarThreads`).

/** The fields of the SDK's `PluginSidebarThread` this list reads. */
export interface RecentThreadSource {
  id: string;
  displayTitle: string;
  isHidden: boolean;
  isArchived: boolean;
  isUnread: boolean;
  hasPendingInteraction: boolean;
  status?: string;
  indicator?: string;
  latestAttentionAt: number;
  /** When the thread last started or stopped working. Older versions of bb leave it out. */
  experimental_statusChangedAt?: number;
}

export interface RecentThread {
  id: string;
  title: string;
  status: ReturnType<typeof threadStatus>;
}

export function threadStatus(thread: RecentThreadSource) {
  if (thread.hasPendingInteraction || thread.indicator === "waiting-for-input") return "Needs you";
  if (thread.status === "active" || thread.status === "starting" || thread.status === "stopping") return "Working";
  if (thread.isUnread) return "Unread";
  return null;
}

function rank(thread: RecentThreadSource) {
  // An unread thread that is working again is labelled Working, but is still unread.
  return threadStatus(thread) === "Needs you" ? 0 : thread.isUnread ? 1 : 2;
}

// bb leaves latestAttentionAt alone when a thread starts working. Its updatedAt also moves when a
// thread is only opened or renamed, so that isn't activity.
function lastActivity(thread: RecentThreadSource) {
  return Math.max(thread.latestAttentionAt, thread.experimental_statusChangedAt ?? 0);
}

export const RECENT_THREAD_LIMIT = 5;

export function recentThreads(threads: readonly RecentThreadSource[], currentThreadId: string | null, limit = RECENT_THREAD_LIMIT): RecentThread[] {
  return threads
    .filter((thread) => !thread.isHidden && !thread.isArchived && thread.id !== currentThreadId)
    .sort((a, b) => rank(a) - rank(b) || lastActivity(b) - lastActivity(a))
    .slice(0, limit)
    .map((thread) => ({ id: thread.id, title: thread.displayTitle, status: threadStatus(thread) }));
}
