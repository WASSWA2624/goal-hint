"use client";

import { unstable_rethrow, usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { refreshAdminData } from "@/app/(owner)/actions";
import { refreshCurrentScreen } from "@/app/_components/refresh-current-screen";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { nativeAppIdentity } from "@/domain/app-download-presentation";
import { isOwnerPage } from "@/domain/private-paths";
import { en } from "@/i18n/messages/en";
import { media } from "@/styles/theme";
import { canPullToRefresh, listenForMobilePull } from "./mobile-pull-gesture";
import { AppLoading } from "./navigation-progress";

type ScreenRefresh = { refresh?: (() => unknown) | undefined; blocked?: boolean | (() => boolean) };
type RefreshRef = RefObject<ScreenRefresh>;
const MobileRefreshContext = createContext<((handler: RefreshRef) => () => void) | null>(null);
const legacyMatchesRefresh = "goalhint:matches-refresh";
const compactQuery = media.belowDesktop.replace("@media ", "");
const nativeCapability = /\bGoalHintWebRefresh\/1\b/u;

/** Read-only document routes already reload correctly with Android Chrome's browser gesture. */
function browserRefreshAvailable(pathname: string, agent: string) {
  return /^\/[^/]+\/(?:privacy|terms|how-it-works|download)\/?$/u.test(pathname) &&
    /\bAndroid\b.*\bChrome\/\d+/u.test(agent) && !/\b(?:wv|SamsungBrowser|EdgA|OPR|YaBrowser)\b/u.test(agent) &&
    window.matchMedia("(display-mode: browser)").matches;
}

/** Screens may retain an existing in-place read or protect a local edit from a route refresh. */
export function useMobileScreenRefresh(options: ScreenRefresh) {
  const register = useContext(MobileRefreshContext), latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; }, [options]);
  useLayoutEffect(() => register?.(latest), [register]);
}

export function MobileRefreshProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const handlers = useRef<RefreshRef[]>([]), locked = useRef(false);
  const updateOwnership = useRef<(() => void) | null>(null);
  const [pending, startRefresh] = useTransition();
  const [failed, setFailed] = useState<string | null>(null);
  const register = useCallback((handler: RefreshRef) => {
    handlers.current.push(handler);
    return () => { handlers.current = handlers.current.filter(current => current !== handler); };
  }, []);
  useLayoutEffect(() => { if (!pending) locked.current = false; }, [pending]);

  const allowed = useEffectEvent(() => {
    const blocked = handlers.current.at(-1)?.current.blocked;
    return !locked.current && document.visibilityState === "visible" && !(typeof blocked === "function" ? blocked() : blocked);
  });
  const refresh = useEffectEvent(() => {
    if (!allowed()) return;
    locked.current = true;
    setFailed(null);
    startRefresh(async () => {
      try {
        const read = handlers.current.at(-1)?.current.refresh;
        if (read) await read();
        else if (isOwnerPage(pathname)) await refreshAdminData();
        else await refreshCurrentScreen();
      } catch (error) {
        unstable_rethrow(error);
        setFailed(pathname);
      }
    });
  });

  useEffect(() => {
    const agent = navigator.userAgent;
    const host = nativeAppIdentity(agent)?.platform;
    const mobileHost = host === "android" || host === "ios";
    const mobileBrowser = /\b(?:Android|iPhone|iPad|iPod)\b/u.test(agent) ||
      /\bMacintosh\b/u.test(agent) && navigator.maxTouchPoints > 1;
    const ownsWebGesture = mobileHost && nativeCapability.test(agent);
    if (host === "android" && !ownsWebGesture) {
      // Released Android hosts still listen to native touches. Only Matches is delegated to the web.
      const legacyRefresh = () => {
        if (document.querySelector("[data-matches-feed]") && window.scrollY <= 0 && canPullToRefresh()) refresh();
      };
      document.addEventListener(legacyMatchesRefresh, legacyRefresh);
      return () => document.removeEventListener(legacyMatchesRefresh, legacyRefresh);
    }

    const compact = window.matchMedia(compactQuery), touchDevice = window.matchMedia("(pointer: coarse)");
    const mobile = () => mobileHost || mobileBrowser || touchDevice.matches && compact.matches;
    const active = () => mobile() && (mobileHost || !browserRefreshAvailable(location.pathname, agent));
    const root = document.documentElement;
    const update = () => root.toggleAttribute("data-goal-hint-custom-refresh", active());
    const unbind = listenForMobilePull(() => refresh(), () => active() && allowed());
    updateOwnership.current = update;
    update();
    compact.addEventListener("change", update);
    touchDevice.addEventListener("change", update);
    if (ownsWebGesture) {
      root.dataset.goalHintWebRefresh = "true";
      (window as Window & { GoalHintWebRefresh?: { postMessage(message: string): void } }).GoalHintWebRefresh?.postMessage("ready");
    }
    return () => {
      unbind();
      updateOwnership.current = null;
      root.removeAttribute("data-goal-hint-custom-refresh");
      delete root.dataset.goalHintWebRefresh;
      compact.removeEventListener("change", update);
      touchDevice.removeEventListener("change", update);
    };
  }, []);
  useEffect(() => { updateOwnership.current?.(); }, [pathname]);

  return <MobileRefreshContext.Provider value={register}>
    {/* Start with the persistent status span so hydration skips any unclaimed Next metadata div before the shell div. */}
    <VisuallyHidden role="status">{failed === pathname ? en["navigation.refreshFailed"] : ""}</VisuallyHidden>
    {children}
    <AppLoading active={pending} />
  </MobileRefreshContext.Provider>;
}
