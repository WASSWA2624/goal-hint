"use server";

import { refresh } from "next/cache";

/** Refresh the current dynamic projection and let transport errors keep the existing document. */
export async function refreshCurrentScreen(): Promise<void> {
  refresh();
}
