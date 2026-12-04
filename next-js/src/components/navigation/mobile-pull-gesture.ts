const pullDistance = 96;
const pullSlop = 12;

const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const controls = `${editable}, button, a:not([data-match-open], [data-match-analysis-link]), label, summary,
  [role="button"], [role="tab"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"],
  [role="combobox"], [role="switch"], [role="slider"], [role="checkbox"], [role="radio"], details[open] nav`;
const screenPanes = "[data-record-list-scroll], [data-record-detail-scroll], [data-payment-queue-scroll]";
const blockers = `dialog[open], [role="dialog"][aria-modal="true"], form[aria-busy="true"],
  main[aria-busy="true"]:not([data-navigation-passive]), main [aria-busy="true"]:not([data-navigation-passive]),
  [data-navigation-pending], [data-app-loading], [data-mobile-refresh-blocked]`;

export function canPullToRefresh(target?: Element) {
  return !target?.closest(controls) && !document.activeElement?.matches(editable) && !document.querySelector(blockers);
}

function scrollSurface(path: EventTarget[]): Element {
  for (const target of path) {
    if (!(target instanceof Element) || target === document.body || target === document.documentElement) continue;
    const { overflowY } = getComputedStyle(target);
    if ((overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      (target.scrollHeight > target.clientHeight || target.matches(screenPanes))) return target;
  }
  return document.scrollingElement ?? document.documentElement;
}

type Pull = { origin: Touch; target: Element; scroll: Element; href: string };

/** Start at the active pane's top. A gesture cannot become eligible midway through scrolling. */
export function listenForMobilePull(refresh: () => void, allowed: () => boolean) {
  let pull: Pull | null = null;
  const stillAtTop = ({ href, scroll, target }: Pull) => allowed() && href === location.href &&
    scroll.isConnected && target.isConnected && scroll.scrollTop <= 0;
  const displacement = (touch: Touch, { origin }: Pull) => ({
    x: Math.abs(touch.clientX - origin.clientX), y: touch.clientY - origin.clientY,
  });

  function cancel() {
    pull = null;
    document.removeEventListener("touchmove", move, true);
  }

  function start(event: TouchEvent) {
    cancel();
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !touch || !(event.target instanceof Element) || !allowed() || !canPullToRefresh(event.target)) return;
    const candidate = { origin: touch, target: event.target, scroll: scrollSurface(event.composedPath()), href: location.href };
    if (!stillAtTop(candidate)) return;
    pull = candidate;
    document.addEventListener("touchmove", move, { capture: true, passive: false });
  }

  function move(event: TouchEvent) {
    if (!pull) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch?.identifier !== pull.origin.identifier || !stillAtTop(pull)) { cancel(); return; }
    const { x, y } = displacement(touch, pull);
    if (y < -pullSlop || x > pullSlop && x > y) { cancel(); return; }
    if (event.cancelable && y > pullSlop && y > x) event.preventDefault();
  }

  function end(event: TouchEvent) {
    if (!pull) return;
    const candidate = pull;
    cancel();
    const touch = Array.from(event.changedTouches).find(({ identifier }) => identifier === candidate.origin.identifier);
    if (!touch || event.touches.length !== 0 || !stillAtTop(candidate) || !canPullToRefresh(candidate.target)) return;
    const { x, y } = displacement(touch, candidate);
    if (y >= pullDistance && y > x * 1.5) refresh();
  }

  document.addEventListener("touchstart", start, { capture: true, passive: true });
  document.addEventListener("touchend", end, { capture: true, passive: true });
  document.addEventListener("touchcancel", cancel, { capture: true, passive: true });
  return () => {
    cancel();
    document.removeEventListener("touchstart", start, true);
    document.removeEventListener("touchend", end, true);
    document.removeEventListener("touchcancel", cancel, true);
  };
}
