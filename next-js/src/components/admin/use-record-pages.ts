"use client";

import { useEffect, useRef, useState } from "react";
import { adminRecordRequest } from "./admin-record-requests";

type Row = { id: string } | { code: string };
type Page = { hasMore: boolean; items?: Row[]; applications?: Row[] };
export function mergeRecordPage<T extends Page>(previous: T | undefined, next: T): T {
  const field = next.applications ? "applications" : "items";
  const rows = new Map<string, Row>();
  for (const row of [...(previous?.[field] ?? []), ...(next[field] ?? [])]) rows.set("id" in row ? row.id : row.code,row);
  return { ...next, [field]: [...rows.values()] };
}

/** Keep one append in flight per search. A saved edit refreshes already loaded pages in place. */
export function useRecordPages<T extends Page>(scope: string, revision: number, delay = 160) {
  type Loaded = { scope: string; revision: number; page: number; data: T };
  const [loaded,setLoaded] = useState<Loaded>();
  const cache = useRef<Loaded | undefined>(undefined);
  const [step,advance] = useState(0);
  const [loading,setLoading] = useState(true);
  const [failure,setFailure] = useState<{ scope: string; message: string }>();
  const current = loaded?.scope === scope ? loaded : undefined;
  const pending = loading || !current && failure?.scope !== scope;
  const error = failure?.scope === scope ? failure.message : null;

  useEffect(() => {
    const controller = new AbortController();
    if (cache.current?.scope !== scope) cache.current = undefined;
    const prior = cache.current;
    const append = prior && prior.revision === revision;
    const timer = setTimeout(async () => {
      setLoading(true);
      setFailure(undefined);
      let page = append ? prior.page : 0;
      const through = append ? page+1 : prior?.page ?? 1;
      let data = append ? prior.data : undefined;
      try {
        do {
          const batch = await adminRecordRequest<T>(scope + "&page=" + ++page,{ signal: controller.signal });
          if (controller.signal.aborted) return;
          data = mergeRecordPage(data,batch);
        } while (page < through && data.hasMore);
        cache.current = { scope,revision,page,data };
        setLoaded(cache.current);
      } catch (issue) {
        if (!controller.signal.aborted) setFailure({ scope,message: issue instanceof Error ? issue.message : "Could not load records." });
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, prior ? 0 : delay);
    return () => { clearTimeout(timer); controller.abort(); };
  },[scope,revision,step,delay]);

  const more = () => {
    if (pending || !error && !current?.data.hasMore) return;
    setLoading(true);
    advance(step+1);
  };
  return { data: current?.data, pending, error, paging: { scope, failed: !!error, more, page: current?.page ?? 0 } };
}
