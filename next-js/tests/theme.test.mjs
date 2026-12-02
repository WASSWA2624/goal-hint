import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { sourceFiles } from "../scripts/lib/theme-audit.mjs";
import { themeCssVariables } from "../src/styles/theme-css.ts";
import {
  getServerThemeSnapshot, getThemeSnapshot, resolveThemeMode, setThemePreference,
  storedThemeMode, subscribeThemePreference, themePreferenceAttribute, themeStorageKey,
} from "../src/styles/theme-preference.ts";

registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".json")) {
      return nextLoad(url, { ...context, importAttributes: { ...context.importAttributes, type: "json" } });
    }
    return nextLoad(url, context);
  },
});
const { darkTheme, lightTheme } = await import("../src/styles/theme.ts");
const { porcelainBlueDirection, cobaltNightDirection } = await import("../src/styles/theme-presets.ts");

test("every component geometry variable is published by both active themes", () => {
  for (const theme of [lightTheme, darkTheme]) {
    const defined = new Set([...themeCssVariables(theme).matchAll(/(--gh-[\w-]+):/gu)].map(match => match[1]));
    const missing = [];
    for (const file of ["app", "components", "styles"].flatMap(directory => sourceFiles(path.resolve("src", directory)))) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/var\((--gh-[\w-]+)/gu)) {
        // Component extension points may supply an optional, already-themed fallback.
        if (source[match.index + match[0].length] !== "," && !defined.has(match[1])) missing.push(`${file}: ${match[1]}`);
      }
    }
    assert.deepEqual(missing, []);
  }
});

test("custom geometry, typography and feedback reach CSS variables without component overrides", () => {
  for (const theme of [lightTheme, darkTheme]) {
    const custom = { ...theme, spacing: { ...theme.spacing, 2: "13px" }, size: { ...theme.size, 8: "3rem" },
      typography: { ...theme.typography, scale: { ...theme.typography.scale, body: "1.25rem" } },
      motion: { ...theme.motion, feedback: "500ms" } };
    const variables = themeCssVariables(custom);
    for (const expected of ["--gh-spacing-2: 13px;", "--gh-size-8: 3rem;", "--gh-font-body: 1.25rem;", "--gh-duration-feedback: 500ms;"]) {
      assert.ok(variables.includes(expected), expected);
    }
  }
});

const channels = (color, backdrop = "#FFFFFF") => {
  const mix = /^color-mix\(in srgb, (#[0-9a-f]{6}) ([\d.]+)%, (#[0-9a-f]{6})\)$/iu.exec(color);
  if (mix) {
    const amount = Number(mix[2]) / 100, first = channels(mix[1]), second = channels(mix[3]);
    return first.map((value, index) => value * amount + second[index] * (1 - amount));
  }
  const alpha = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)$/u.exec(color);
  if (alpha) {
    const amount = Number(alpha[4]) / 100, background = channels(backdrop);
    return alpha.slice(1, 4).map((value, index) => Number(value) * amount + background[index] * (1 - amount));
  }
  assert.match(color, /^#[0-9a-f]{6}$/iu);
  return [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16));
};
const composite = (color, backdrop) => "#" + channels(color, backdrop).map(value => Math.round(value).toString(16).padStart(2, "0")).join("");
const luminance = color => {
  const values = channels(color).map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
};
const contrast = (foreground, background) => {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};
const readable = (foreground, background, label, minimum = 4.5) => {
  const ratio = contrast(foreground, background);
  assert.ok(ratio >= minimum, `${label}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1`);
};

test("both themes keep body, controls, captions and outcome text readable", () => {
  for (const theme of [lightTheme, darkTheme]) {
    for (const background of [theme.textField.background, theme.textField.hoverBackground]) {
      readable(theme.color.text, background, `${theme.mode} text input`);
      readable(theme.color.mutedText, background, `${theme.mode} input placeholder`);
    }
    for (const background of [theme.color.field, theme.color.fieldHover]) {
      readable(theme.color.text, background, `${theme.mode} filled field`);
      readable(theme.color.mutedText, background, `${theme.mode} field label`);
    }
    for (const background of [theme.color.surface, theme.color.surfaceMuted, theme.color.page, theme.phoneCardFrame.inset,
      theme.phoneCardFrame.header, theme.phoneCardFrame.mobileHeader, theme.phoneCardFrame.selection]) {
      readable(theme.color.text, background, `${theme.mode} body`);
      readable(theme.color.mutedText, background, `${theme.mode} captions`);
      readable(theme.color.link, background, `${theme.mode} links`);
      readable(theme.color.controlBorder, background, `${theme.mode} control boundaries`, 3);
    }
    readable(theme.color.onBrand, theme.color.brand, `${theme.mode} primary actions`);
    readable(theme.color.disabledText, theme.color.disabledSurface, `${theme.mode} disabled labels`);
    for (const background of [theme.gradient.action, theme.gradient.actionHover]) {
      readable(theme.color.onAction, background, `${theme.mode} blue primary actions`);
    }
    for (const background of theme.gradient.tableHeader.match(/#[0-9a-f]{6}/gi)) {
      readable(theme.header.text, background, `${theme.mode} desktop table headings`);
    }
    for (const background of [theme.header.background, theme.header.controlFill, theme.header.controlHover]) {
      readable(theme.header.text, composite(background, theme.header.background), `${theme.mode} title bar`);
      readable(theme.header.accent, composite(background, theme.header.background), `${theme.mode} current navigation`);
    }
    readable(theme.header.onAccent, theme.header.accent, `${theme.mode} selected header controls`);
    readable(theme.action.headerPrimaryText, theme.action.headerPrimaryBackground, `${theme.mode} primary header action`);
    const hoveredHeader = "#" + channels(theme.action.headerPrimaryBackground).map(channel =>
      Math.min(255, Math.round(channel * theme.interaction.headerHoverBrightness)).toString(16).padStart(2, "0")).join("");
    readable(theme.action.headerPrimaryText, hoveredHeader, `${theme.mode} hovered primary header action`);
    for (const background of [theme.header.fieldFill, theme.header.fieldFillActive]) {
      readable(theme.header.text, background, `${theme.mode} header input`);
      readable(theme.header.placeholder, background, `${theme.mode} header placeholder`);
    }
    for (const background of theme.header.navigationBackground.match(/#[0-9a-f]{6}/gi)) {
      readable(theme.header.mutedText, background, `${theme.mode} navigation`);
      readable(theme.header.accent, background, `${theme.mode} active navigation`);
    }
    for (const [outcome, colors] of Object.entries(theme.color.outcome)) {
      readable(colors.text, colors.background, `${theme.mode} ${outcome}`);
      readable(colors.text, theme.color.surface, `${theme.mode} inline ${outcome}`);
      readable(colors.text, theme.phoneCardFrame.header, `${theme.mode} slip header ${outcome}`);
      readable(colors.text, theme.phoneCardFrame.mobileHeader, `${theme.mode} mobile slip header ${outcome}`);
      readable(colors.text, theme.phoneCardFrame.selection, `${theme.mode} slip selection ${outcome}`);
    }
    for (const [verdict, colors] of Object.entries(theme.color.verdict)) {
      readable(colors.text, colors.fill, `${theme.mode} ${verdict} verdict`);
    }
    for (const [accent, colors] of Object.entries(theme.color.accent)) {
      readable(colors.text, colors.soft, `${theme.mode} ${accent} caption`);
    }
  }
});

test("page, cards, navigation and table chrome share the selected theme", () => {
  for (const theme of [lightTheme, darkTheme]) {
    for (const color of [theme.color.page, theme.color.surface, theme.color.surfaceMuted,
      theme.color.cardHeader, theme.gradient.page, theme.gradient.tableHeader,
      theme.header.background, theme.header.gradient, theme.header.navigationBackground]) {
      const brightness = luminance(color);
      assert.ok(theme.mode === "light" ? brightness >= 0.8 : brightness <= 0.08,
        `${theme.mode} neutral surface ${color} belongs to the selected palette`);
    }
    assert.ok(Number.parseFloat(theme.phoneCardFrame.radius) <= Number.parseFloat(theme.radius.surface), "Phone frames use a restrained corner within the shared surface scale");
    assert.equal(theme.phoneCardFrame.shadow, "none");
  }
  for (const colors of Object.values(darkTheme.color.verdict)) {
    assert.ok(luminance(colors.fill) <= 0.08, "Dark result badges must not inherit light fills");
  }
});

test("active themes use the approved Porcelain Blue and Cobalt Night palettes", () => {
  for (const [theme, direction] of [[lightTheme, porcelainBlueDirection], [darkTheme, cobaltNightDirection]]) {
    const p = direction.palette;
    for (const [name, expected] of Object.entries({ page: p.page, surface: p.surface, surfaceMuted: p.muted,
      text: p.text, controlBorder: p.control, brandSoft: p.soft, rowHover: p.soft })) {
      assert.equal(theme.color[name], expected, `${direction.name}: ${name}`);
    }
    const link = theme.mode === "dark" ? p.headerAccent : p.accent;
    assert.equal(theme.color.link, link);
    assert.equal(theme.color.focus, link);
    assert.equal(theme.gradient.action, p.accent);
    assert.equal(theme.gradient.actionHover, p.hover);
    assert.equal(theme.color.cardHeader, p.chrome ?? p.cardHeader ?? p.muted);
    assert.equal(theme.gradient.tableHeader, p.chrome ?? p.cardHeader ?? p.muted);
    for (const [name, expected] of Object.entries({ background: p.header, gradient: p.header,
      navigationBackground: p.header, desktopBackground: p.header, text: p.headerText,
      mutedText: p.headerMuted, placeholder: p.headerMuted, accent: p.headerAccent })) {
      assert.equal(theme.header[name], expected, `${direction.name} header: ${name}`);
    }
  }
});

test("Porcelain Blue keeps app surfaces and inputs white with visible card separators", () => {
  assert.equal(lightTheme.color.page, "#FFFFFF");
  assert.equal(lightTheme.gradient.page, "#FFFFFF");
  assert.equal(lightTheme.textField.background, "#FFFFFF");
  assert.equal(lightTheme.textField.hoverBackground, "#FFFFFF");
  assert.equal(lightTheme.textField.borderWidth, "1px");
  readable(lightTheme.color.controlBorder, lightTheme.textField.background, "White text field boundary", 3);
  for (const fill of [lightTheme.color.surface, lightTheme.color.surfaceMuted, lightTheme.phoneCardFrame.inset, lightTheme.phoneCardFrame.selection]) {
    assert.equal(fill, "#FFFFFF", "Light surfaces share the white page canvas");
  }
  assert.equal(lightTheme.phoneCardFrame.mobileHeader, lightTheme.dialog.headerBackground, "Mobile slip headers share the chrome tint");
  assert.equal(lightTheme.phoneCardFrame.inset, lightTheme.color.surface, "Slip bodies share the white content canvas");
  assert.equal(lightTheme.phoneCardFrame.selection, "#FFFFFF", "Selections keep their original white fill");
  assert.equal(lightTheme.phoneCardFrame.header, lightTheme.phoneCardFrame.mobileHeader, "Both slip layouts share their themed headers");
  assert.equal(lightTheme.phoneCardFrame.ruleWidth, "1px", "Slips use thin separators and an outer frame");
  assert.ok(contrast(lightTheme.color.field, lightTheme.color.surface) >= 1.2, "Fields are distinct from cards");
  assert.equal(lightTheme.border.width, "0px");
  assert.equal(lightTheme.border.accentWidth, "0px");
});

test("Cobalt Night mirrors the light content hierarchy and outlined fields", () => {
  assert.equal(darkTheme.textField.borderWidth, lightTheme.textField.borderWidth);
  for (const theme of [lightTheme, darkTheme]) {
    for (const fill of [theme.color.page, theme.color.surfaceMuted, theme.phoneCardFrame.inset,
      theme.phoneCardFrame.selection, theme.textField.background, theme.textField.hoverBackground,
      theme.select.background, theme.select.hoverBackground, theme.select.expandedBackground,
      theme.fieldAdornment.background]) assert.equal(fill, theme.color.surface, `${theme.mode}: shared content canvas`);
    for (const fill of [theme.footer.background, theme.dialog.headerBackground, theme.dialog.footerBackground,
      theme.phoneCardFrame.header, theme.phoneCardFrame.mobileHeader, theme.color.cardHeader]) {
      assert.equal(fill, theme.header.background, `${theme.mode}: shared chrome layer`);
    }
    assert.notEqual(theme.phoneCardFrame.separator, theme.phoneCardFrame.inset, `${theme.mode}: visible separators`);
    assert.ok(contrast(theme.phoneCardFrame.separator, theme.phoneCardFrame.inset) >= 1.2, `${theme.mode}: thin row separators`);
    assert.equal(theme.action.headerPrimaryBackground, theme.gradient.action, `${theme.mode}: primary actions share their emphasis`);
    assert.equal(theme.action.headerPrimaryText, theme.color.onAction);
  }
  assert.equal(darkTheme.phoneCardFrame.mobileHeader, darkTheme.dialog.headerBackground);
  assert.equal(darkTheme.phoneCardFrame.selection, darkTheme.color.surface);
  assert.ok(contrast(darkTheme.color.field, darkTheme.color.surface) >= 1.2, "Dark fields are distinct from cards");
  assert.equal(darkTheme.border.width, "0px");
  assert.equal(darkTheme.border.accentWidth, "0px");
  assert.ok(Number.parseFloat(darkTheme.border.focusWidth) >= 2, "Keyboard focus remains visible");
});

test("dark appearance preserves the light theme's layout, typography and control geometry", () => {
  for (const group of ["spacing", "size", "measure", "relativeSize", "viewport", "layer", "opacity", "typography",
    "space", "breakpoint", "radius", "border", "layout", "frame", "control", "motion", "interaction", "ui"]) {
    assert.deepEqual(darkTheme[group], lightTheme[group], `${group}: appearance must not change the composition`);
  }
  for (const role of ["desktopHeight", "phoneHeight", "controlBlockInset"]) assert.equal(darkTheme.header[role], lightTheme.header[role]);
  for (const role of ["radius", "ruleWidth"]) assert.equal(darkTheme.phoneCardFrame[role], lightTheme.phoneCardFrame[role]);
  assert.equal(darkTheme.gradient.action, lightTheme.gradient.action, "Both appearances share the approved brand action blue");
  assert.equal(darkTheme.gradient.actionHover, lightTheme.gradient.actionHover);
});

test("headers, footers, dialog chrome, selected sections and slip headers stay distinct and readable", () => {
  for (const theme of [lightTheme, darkTheme]) {
    for (const [name, fill, body] of [
      ["app header", theme.header.background, theme.color.page],
      ["app footer", theme.footer.background, theme.color.page],
      ["dialog header", theme.dialog.headerBackground, theme.color.surface],
      ["dialog footer", theme.dialog.footerBackground, theme.color.surface],
      ["selected section", theme.color.section, theme.color.surface],
      ["desktop slip header", theme.phoneCardFrame.header, theme.phoneCardFrame.inset],
      ["mobile slip header", theme.phoneCardFrame.mobileHeader, theme.phoneCardFrame.inset],
    ]) assert.notEqual(fill, body, `${theme.mode}: ${name} is separate from content`);
    for (const fill of [theme.dialog.headerBackground, theme.dialog.footerBackground, theme.color.section]) {
      readable(theme.color.text, fill, `${theme.mode}: chrome title`);
      readable(theme.color.mutedText, fill, `${theme.mode}: chrome caption`);
      readable(theme.color.link, fill, `${theme.mode}: chrome link`);
    }
    for (const ink of [theme.footer.text, theme.footer.mutedText, theme.footer.link]) {
      readable(ink, theme.footer.background, `${theme.mode}: footer text`);
    }
  }
  assert.equal(lightTheme.header.brandVariant, "primary", "Pale app bars retain visible dark brand artwork");
});

test("performance outcomes keep the approved quiet semantic fills and readable labels", () => {
  for (const theme of [lightTheme, darkTheme]) {
    for (const outcome of ["correct", "incorrect", "pending"]) {
      const colors = theme.color.performanceOutcome[outcome];
      readable(colors.text, colors.background, `${theme.mode} ${outcome} performance`, theme.mode === "dark" ? 7 : 4.5);
      assert.equal(colors.background, theme.color.outcome[outcome].background);
      assert.equal(colors.text, theme.color.outcome[outcome].text);
      assert.ok(contrast(colors.background, theme.color.surface) < 2, `${theme.mode} ${outcome} performance uses a restrained fill`);
    }
  }
});

test("saved preferences are strict and take precedence over the operating system", () => {
  assert.equal(storedThemeMode("dark"), "dark");
  assert.equal(storedThemeMode("LIGHT"), null);
  assert.equal(resolveThemeMode("light", true), "light");
  assert.equal(resolveThemeMode("dark", false), "dark");
  assert.equal(resolveThemeMode("obsolete", true), "dark");
  assert.equal(resolveThemeMode(null, false), "light");
  assert.equal(getServerThemeSnapshot(), "light");
});

function browser(t, { saved = null, dark = false, blocked = false, writeBlocked = false } = {}) {
  const values = new Map(saved === null ? [] : [[themeStorageKey, saved]]);
  const attributes = new Map();
  const document = { documentElement: {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  } };
  const events = new Map();
  const mediaEvents = new Map();
  const media = {
    matches: dark,
    addEventListener: (name, listener) => mediaEvents.set(name, listener),
    removeEventListener: (name) => mediaEvents.delete(name),
  };
  const previous = { window: globalThis.window, document: globalThis.document };
  globalThis.document = document;
  globalThis.window = {
    document,
    localStorage: {
      getItem: (key) => { if (blocked) throw new Error("Storage blocked"); return values.get(key) ?? null; },
      setItem: (key, value) => { if (blocked || writeBlocked) throw new Error("Storage blocked"); values.set(key, value); },
    },
    matchMedia: () => media,
    addEventListener: (name, listener) => events.set(name, listener),
    removeEventListener: (name) => events.delete(name),
  };
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  return { values, attributes, events, mediaEvents, media };
}

test("toggling persists, notifies users and synchronizes other tabs", (t) => {
  const state = browser(t, { saved: "light", dark: true });
  let notifications = 0;
  const unsubscribe = subscribeThemePreference(() => { notifications += 1; });
  t.after(unsubscribe);
  assert.equal(getThemeSnapshot(), "light");
  setThemePreference("dark");
  assert.equal(state.values.get(themeStorageKey), "dark");
  assert.equal(state.attributes.get(themePreferenceAttribute), "dark");
  assert.equal(getThemeSnapshot(), "dark");
  assert.equal(notifications, 1);
  state.values.set(themeStorageKey, "light");
  state.events.get("storage")({ key: themeStorageKey, newValue: "light" });
  assert.equal(getThemeSnapshot(), "light");
  assert.equal(state.attributes.get(themePreferenceAttribute), "light");
  assert.equal(notifications, 2);
  state.events.get("storage")({ key: "unrelated" });
  assert.equal(notifications, 2);
  state.values.delete(themeStorageKey);
  state.events.get("storage")({ key: null, newValue: null });
  assert.equal(state.attributes.has(themePreferenceAttribute), false);
  assert.equal(getThemeSnapshot(), "dark");
  assert.equal(notifications, 3);
  unsubscribe();
  assert.equal(state.events.size, 0);
  assert.equal(state.mediaEvents.size, 0);
});

test("a blocked storage setting still permits toggling without throwing", (t) => {
  const state = browser(t, { blocked: true });
  assert.doesNotThrow(() => setThemePreference("dark"));
  assert.equal(getThemeSnapshot(), "dark");
  assert.equal(state.attributes.get(themePreferenceAttribute), "dark");
  setThemePreference("light");
  assert.equal(getThemeSnapshot(), "light");
  assert.equal(state.attributes.get(themePreferenceAttribute), "light");
});

test("a full storage quota does not prevent changing an existing saved theme", (t) => {
  const state = browser(t, { saved: "light", writeBlocked: true });
  const unsubscribe = subscribeThemePreference(() => {});
  t.after(unsubscribe);
  state.events.get("storage")({ key: themeStorageKey, newValue: "light" });
  assert.equal(getThemeSnapshot(), "light");
  setThemePreference("dark");
  assert.equal(state.values.get(themeStorageKey), "light");
  assert.equal(getThemeSnapshot(), "dark");
  assert.equal(state.attributes.get(themePreferenceAttribute), "dark");
});


test("floating outlines stay faint and visible, with a quiet distinct focus tint", () => {
  for (const theme of [lightTheme, darkTheme]) {
    const { background, borderColor, focusBorderColor } = theme.textField;
    assert.ok(contrast(borderColor, background) > 1.1, `${theme.mode}: outline must remain visible`);
    assert.ok(contrast(borderColor, background) < 1.8, `${theme.mode}: outline must remain faint`);
    assert.ok(contrast(focusBorderColor, background) > contrast(borderColor, background), `${theme.mode}: focus must be distinguishable`);
    assert.ok(contrast(focusBorderColor, background) < 3, `${theme.mode}: focus tint must remain quiet`);
  }
  const gray = channels(lightTheme.textField.borderColor);
  assert.ok(Math.max(...gray) - Math.min(...gray) < 20, "White fields use a neutral, pale gray boundary");
});
