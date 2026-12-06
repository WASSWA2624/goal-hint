const name = "goal-hint-communications";

export function invalidatePublicCommunications() {
  window.dispatchEvent(new Event(name));
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(name);
  channel.postMessage(null);
  channel.close();
}

export function watchCommunicationInvalidation(refresh: () => void) {
  window.addEventListener(name, refresh);
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(name) : null;
  channel?.addEventListener("message", refresh);
  return () => { window.removeEventListener(name, refresh); channel?.close(); };
}
