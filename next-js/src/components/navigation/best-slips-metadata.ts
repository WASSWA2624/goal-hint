import { bestSlipsHref, matchesHref } from "../../domain/navigation-paths.ts";

const matches = matchesHref("en");
const bestSlips = bestSlipsHref("en");
const canonical = 'link[rel="canonical"]';
const pageMetadata = [
  canonical, "title", 'meta[name="description"]', 'meta[name="robots"]',
  ...["url", "title", "description", "type", "site_name", "locale", "image", "image:width", "image:height", "image:alt"]
    .map(property => `meta[property="og:${property}"]`),
  ...["card", "title", "description", "image", "image:alt"].map(name => `meta[name="twitter:${name}"]`),
];

let matchesMetadata: ReadonlyMap<string, Element> | undefined;

function reactOwns(node: Element): boolean {
  // Check ownership in the pinned React runtime. A replacement without a
  // recognized marker leaves the existing full-document recovery available.
  return Object.getOwnPropertyNames(node).some(key => /^__react(?:Fiber|Marker|Props)\$/u.test(key));
}

function hasPath(node: Element, path: string): boolean {
  if (!(node instanceof HTMLLinkElement) || !node.hasAttribute("href")) return false;
  try { return new URL(node.href, node.baseURI).pathname === path; }
  catch { return false; }
}

export function trackBestSlipsMetadata(href: string): void {
  matchesMetadata = undefined;
  if (href !== bestSlips || location.pathname !== matches || location.search) return;
  const previous = new Map<string, Element>();
  for (const selector of pageMetadata) {
    const unclaimed = Array.from(document.head.querySelectorAll(selector)).filter(node => !reactOwns(node));
    if (unclaimed.length === 1) previous.set(selector, unclaimed[0]!);
  }
  const origin = previous.get(canonical);
  if (origin && hasPath(origin, matches)) matchesMetadata = previous;
}

/** The initial stream can leave unclaimed Matches tags behind. Remove only
 * recorded nodes after the new React-owned Best Slips metadata is present. */
export function reconcileBestSlipsMetadata(head: HTMLHeadElement): boolean {
  if (location.pathname !== bestSlips || location.search || !matchesMetadata) return false;
  const destinations = Array.from(head.querySelectorAll(canonical)).filter(node => reactOwns(node) && hasPath(node, bestSlips));
  if (destinations.length !== 1) return false;
  const stale: Element[] = [];
  for (const selector of pageMetadata) {
    const nodes = Array.from(head.querySelectorAll(selector));
    if (nodes.length < 2) continue;
    const original = matchesMetadata.get(selector);
    const replacement = nodes.find(node => node !== original);
    if (nodes.length !== 2 || !original || !nodes.includes(original) || reactOwns(original) || !replacement || !reactOwns(replacement)) {
      return false;
    }
    stale.push(original);
  }
  if (!stale.length) return false;
  stale.forEach(node => node.remove());
  return true;
}
