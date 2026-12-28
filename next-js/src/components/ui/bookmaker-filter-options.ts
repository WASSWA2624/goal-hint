"use client";

import { useEffect, useState } from "react";
import type { BookmakerOption } from "@/domain/bookmaker-codes";

export type FilterBookmaker = BookmakerOption & { countries: string[]; defaultCountries: string[] };

export function useBookmakerFilterOptions(active: boolean) {
  const [result, setResult] = useState<{ items: FilterBookmaker[]; country: string | null; error: string | null; loading: boolean }>({ items: [], country: null, error: null, loading: true });
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void fetch("/api/bookmakers/filter-options", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(response.status === 403 ? "Sign in to browse bookmakers." : "Bookmakers are temporarily unavailable.");
      const data = await response.json() as { items: FilterBookmaker[]; country: string | null };
      if (!controller.signal.aborted) setResult({ ...data, error: null, loading: false });
    }).catch(error => { if (!controller.signal.aborted) setResult({ items: [], country: null, error: error instanceof Error ? error.message : "Bookmakers are unavailable.", loading: false }); });
    return () => controller.abort();
  }, [active]);
  return result;
}
