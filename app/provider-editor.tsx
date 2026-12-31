import { useState } from "react";
import { experimental_useProviders } from "@get-bb/plugin-sdk/app";
import { Button } from "../components/ui/button";
import { Icon } from "../components/ui/icon";
import type { RingPreferences } from "../shared/contract";
import { orderedProviders } from "../shared/plus";
import { ProviderMark, ringVisible, useUsage } from "../usage-rings";
import { moveAt } from "./editor-model";

export function ProviderEditor() {
  const source = useUsage(true);
  const { providers } = experimental_useProviders();
  const [draft, setDraft] = useState<RingPreferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const prefs = draft ?? source.prefs;
  if (!prefs || !source.items.length) {
    return <p className="text-sm text-muted-foreground">{source.error ?? (source.loading || !prefs
      ? "Loading providers…" : "No providers reported usage. Enable Weekly Usage or Usage Tracker to show rings.")}</p>;
  }
  const { order } = prefs;
  const rows = orderedProviders(source.items, order);
  const ids = rows.map(item => item.providerId);
  const hidden = new Set(prefs.hidden);
  for (const item of rows) if (!ringVisible(item, prefs)) hidden.add(item.providerId);

  function edit(next: string[]) {
    // Keep preferences for providers that are temporarily unavailable.
    setDraft({order: [...next, ...order.filter(id => !ids.includes(id))], hidden: [...hidden]});
    setFailed(false);
  }
  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    try {
      await source.save(draft);
      setDraft(null);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return <div className="flex flex-col gap-3">
    <ul className="divide-y divide-border rounded-lg border border-border">
      {rows.map((item, i) => {
        const id = item.providerId;
        const entry = providers.find(p => p.id === id);
        const name = entry?.displayName ?? item.name ?? id;
        return <li key={id} className="flex items-center gap-1 px-2 py-1">
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" className="size-4 shrink-0" checked={!hidden.has(id)} disabled={saving}
              onChange={event => {
                if (event.target.checked) hidden.delete(id);
                else hidden.add(id);
                edit(ids);
              }} />
            <span className="flex size-5 shrink-0 items-center justify-center [&>*]:size-full" aria-hidden>
              <ProviderMark item={item} entry={entry} />
            </span>
            <span className="truncate">{name}</span>
          </label>
          {([-1,1] as const).map(delta => <Button key={delta} type="button" variant="ghost" size="icon"
            className="size-10" aria-label={`Move ${name} ${delta < 0 ? "up" : "down"}`}
            disabled={saving || !rows[i + delta]} onClick={() => edit(moveAt(ids,i,delta))}>
            <Icon name={delta < 0 ? "ArrowUp" : "ArrowDown"} />
          </Button>)}
        </li>;
      })}
    </ul>
    {failed && <p role="alert">Could not save the provider list. Try again.</p>}
    <div className="flex items-center gap-2">
      <span className="mr-auto text-xs text-muted-foreground">{ids.filter(id => !hidden.has(id)).length} of {ids.length} shown</span>
      <Button type="button" variant="ghost" disabled={!draft || saving} onClick={() => { setDraft(null); setFailed(false); }}>Cancel</Button>
      <Button type="button" disabled={!draft || saving} onClick={save}>{saving ? "Saving…" : "Save"}</Button>
    </div>
  </div>;
}
