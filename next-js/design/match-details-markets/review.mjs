import { markets } from "./markets.mjs";

const root = document.documentElement;
const marketGrid = document.querySelector("#market-grid");
const marketTemplate = document.querySelector("#market-template");
const marketJump = document.querySelector("#market-jump");
const themeControl = document.querySelector("#theme-control");
const layoutLinks = [...document.querySelectorAll("[data-layout-link]")];
const reviewBar = document.querySelector(".review-bar");
const matchLinks = document.querySelector("#match-links");
const desktopSections = [...matchLinks.children];
const sectionsById = new Map(desktopSections.map(item => [item.dataset.section, item]));
const mobileSections = ["markets", "stats", "lineups", "form", "analysis", "events", "standings", "players", "news", "venue", "referee", "history", "details"]
  .map(id => sectionsById.get(id));
const compactViewport = matchMedia("(max-width: 64rem)");
const oddsFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function renderOutcome({ outcome, probability, confidence, confidenceScore, odds }) {
  const row = document.createElement("tr");
  const name = document.createElement("th");
  name.scope = "row";
  name.textContent = outcome;
  row.append(name);

  const probabilityCell = row.insertCell();
  const probabilityValue = document.createElement("span");
  probabilityValue.className = "probability-value";
  probabilityValue.textContent = `${probability}%`;
  const probabilityTrack = document.createElement("span");
  probabilityTrack.className = "probability-track";
  probabilityTrack.setAttribute("aria-hidden", "true");
  probabilityTrack.style.setProperty("--probability", `${probability}%`);
  probabilityTrack.append(document.createElement("span"));
  probabilityCell.append(probabilityValue, probabilityTrack);

  const confidenceValue = document.createElement("span");
  confidenceValue.className = "confidence-value";
  const confidenceGrade = document.createElement("span");
  confidenceGrade.textContent = confidence;
  const score = document.createElement("span");
  score.className = "confidence-score";
  score.textContent = `${confidenceScore}/100`;
  confidenceValue.append(confidenceGrade, score);
  row.insertCell().append(confidenceValue);

  const oddsValue = document.createElement("span");
  oddsValue.className = "odds-value";
  oddsValue.textContent = oddsFormat.format(odds);
  row.insertCell().append(oddsValue);
  return row;
}

for (const { id, label, groups } of markets) {
  const fragment = marketTemplate.content.cloneNode(true);
  const title = fragment.querySelector("h3");
  title.id = id;
  title.textContent = label;
  const table = fragment.querySelector("table");
  table.setAttribute("aria-labelledby", id);
  for (const group of groups) {
    const body = table.createTBody();
    if (group.label) {
      const line = body.insertRow();
      line.className = "line-heading";
      const heading = document.createElement("th");
      heading.scope = "rowgroup";
      heading.colSpan = 4;
      heading.textContent = group.label;
      line.append(heading);
    }
    body.append(...group.rows.map(renderOutcome));
  }
  marketGrid.append(fragment);
  marketJump.add(new Option(label, id));
}

function orderSections() {
  const compact = root.dataset.layout === "mobile" || compactViewport.matches;
  const order = compact ? mobileSections : desktopSections;
  if (order[0] !== matchLinks.firstElementChild) matchLinks.append(...order);
}

function applyPreviewState() {
  const url = new URL(location.href);
  const layout = url.searchParams.get("view") === "mobile" ? "mobile" : "desktop";
  const dark = url.searchParams.get("theme") === "dark";
  root.dataset.layout = layout;
  root.dataset.theme = dark ? "dark" : "light";
  themeControl.setAttribute("aria-pressed", String(dark));
  for (const link of layoutLinks) {
    const view = link.dataset.layoutLink;
    const target = new URL(url);
    target.searchParams.set("view", view);
    link.href = target.pathname + target.search + target.hash;
    if (view === layout) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  orderSections();
}

for (const link of layoutLinks) {
  link.addEventListener("click", event => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (link.matches("[aria-current]")) return;
    const url = new URL(location.href);
    url.searchParams.set("view", link.dataset.layoutLink);
    history.pushState(null, "", url);
    applyPreviewState();
    if (url.hash) document.getElementById(url.hash.slice(1))?.scrollIntoView();
  });
}

themeControl.addEventListener("click", () => {
  const url = new URL(location.href);
  url.searchParams.set("theme", root.dataset.theme === "dark" ? "light" : "dark");
  history.pushState(null, "", url);
  applyPreviewState();
});

marketJump.addEventListener("change", () => {
  if (!marketJump.value) return;
  const target = document.getElementById(marketJump.value);
  location.hash = target.id;
  target.focus({ preventScroll: true });
  target.scrollIntoView();
  marketJump.value = "";
});

new ResizeObserver(() => {
  root.style.setProperty("--review-height", `${reviewBar.offsetHeight}px`);
}).observe(reviewBar);

compactViewport.addEventListener("change", orderSections);
window.addEventListener("popstate", applyPreviewState);
window.addEventListener("hashchange", applyPreviewState);
applyPreviewState();
if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
