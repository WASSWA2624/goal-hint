"use client";

import { useEffect, useState } from "react";

export async function adminRecordRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const result = await response.json() as { message?: string };
  if (!response.ok) throw new Error(result.message ?? "This record is temporarily unavailable.");
  return result as T;
}

export function adminRecordAction<T>(url: string, data: unknown): Promise<T> {
  return adminRecordRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
}

export function useAdminRecords<T>(url: string, revision = 0, delay = 0) {
  const [record, setRecord] = useState<{ url: string; data: T } | null>(null);
  const [pending, setPending] = useState(!!url), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      setPending(true); setError(null);
      try {
        const data = await adminRecordRequest<T>(url, { signal: request.signal });
        if (!request.signal.aborted) setRecord({ url, data });
      } catch (issue) {
        if (!request.signal.aborted) setError(issue instanceof Error ? issue.message : "This record is temporarily unavailable.");
      } finally { if (!request.signal.aborted) setPending(false); }
    }, delay);
    return () => { clearTimeout(timer); request.abort(); };
  }, [url, revision, delay]);
  return { data: record?.url === url ? record.data : null, previous: record?.data ?? null, pending: !!url && (pending || record?.url !== url && !error), error };
}
