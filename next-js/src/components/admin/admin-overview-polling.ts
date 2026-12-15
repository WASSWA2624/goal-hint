import { adminOverviewApi, parseAdminOverviewSnapshot, type AdminOverviewSnapshot } from "../../domain/admin-overview.ts";
import { startRequestDeadline } from "../../domain/request-deadline.ts";

const visible = () => document.visibilityState === "visible";
const online = () => navigator.onLine;

export function startAdminOverviewPolling(onSnapshot: (snapshot: AdminOverviewSnapshot) => void): () => void {
  let active = true, controller: AbortController | null = null;
  const refresh = async () => {
    if (!active || controller || !visible() || !online()) return;
    const requestController = new AbortController();
    const clearDeadline = startRequestDeadline(requestController);
    controller = requestController;
    try {
      const response = await fetch(adminOverviewApi, {
        cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" }, signal: requestController.signal,
      });
      if (!active || response.status === 401 || response.status === 403 || !response.ok) return;
      const snapshot = parseAdminOverviewSnapshot(await response.json());
      if (active && snapshot) onSnapshot(snapshot);
    } catch { /* Retain the last successful report through a temporary network failure. */ }
    finally {
      clearDeadline();
      if (controller === requestController) controller = null;
    }
  };
  const recheck = () => { if (visible() && online()) void refresh(); };
  const onRestore = (event: PageTransitionEvent) => { if (event.persisted) recheck(); };
  window.addEventListener("focus", recheck);
  window.addEventListener("online", recheck);
  window.addEventListener("pageshow", onRestore);
  document.addEventListener("visibilitychange", recheck);
  const timer = setInterval(recheck, 15_000);
  recheck();
  return () => {
    active = false;
    controller?.abort();
    controller = null;
    clearInterval(timer);
    window.removeEventListener("focus", recheck);
    window.removeEventListener("online", recheck);
    window.removeEventListener("pageshow", onRestore);
    document.removeEventListener("visibilitychange", recheck);
  };
}
