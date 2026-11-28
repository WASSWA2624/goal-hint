"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { isOwnerPage } from "@/domain/private-paths";
import { reconcileBestSlipsMetadata } from "./best-slips-metadata";
import { watchNavigationMetadata } from "./watch-navigation-metadata";

/** Recover Next's initial head-hydration race without changing normal navigation. */
export function MetadataRecovery() {
  const pathname = usePathname(), search = useSearchParams().toString();
  const previous = useRef<string | null>(null);
  const navigated = useRef(false);
  useEffect(() => {
    // Development responses are noindex. Keep the active shell mounted while
    // Fast Refresh and streamed route metadata update the document head.
    if (process.env.NODE_ENV === "development") return;
    const href = pathname + (search ? `?${search}` : "");
    // This effect can first hydrate after a link has already navigated. The
    // browser's document request still identifies the original page in that case.
    const request = performance.getEntriesByType("navigation")[0];
    const initial = request ? new URL(request.name) : null;
    const initialSearch = initial?.searchParams.toString();
    const from = previous.current ?? (initial ? initial.pathname + (initialSearch ? `?${initialSearch}` : "") : href);
    previous.current = href;
    navigated.current ||= from !== href;
    // Owner screens are never indexed; recovering their metadata must not discard in-progress admin work.
    if (!navigated.current || isOwnerPage(pathname)) return;
    // The fallback reload replaces this history entry with server-owned metadata.
    return watchNavigationMetadata(document.head, () => window.location.reload(), () => window.location.pathname,
      () => reconcileBestSlipsMetadata(document.head));
  }, [pathname, search]);
  return null;
}
