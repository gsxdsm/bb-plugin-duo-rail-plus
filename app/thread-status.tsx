import type { RecentThread } from "./recent";

export const colors = {
  "Needs you": "light-dark(#a34b00, #ffb454)",
  Working: "light-dark(#1760ad, #83bfff)",
  Unread: "light-dark(#017453, #63d7aa)",
};

export function ThreadStatus({ status, selected }: { status: RecentThread["status"]; selected?: boolean }) {
  if (!status) return null;
  return <span className="ml-auto shrink-0 whitespace-nowrap text-xs font-semibold"
    style={{color: selected ? "inherit" : colors[status]}}>{status}</span>;
}
