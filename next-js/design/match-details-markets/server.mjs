import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { registerHooks } from "node:module";

const host = "127.0.0.1";
const args = process.argv.slice(2);
const portText = args.length === 0 ? "0" : args[1];
const port = Number(portText);

if ((args.length && (args.length !== 2 || args[0] !== "--port")) || !/^\d+$/.test(portText) || port > 65535) {
  console.error("Usage: node server.mjs [--port 0-65535]");
  process.exit(1);
}

// Node needs an import attribute for the brand JSON bundled by the web app.
const brandTokensUrl = new URL("../../assets/brand/brand-tokens.json", import.meta.url).href;
const themeImport = registerHooks({
  load(url, context, nextLoad) {
    const importContext = url === brandTokensUrl
      ? { ...context, importAttributes: { ...context.importAttributes, type: "json" } }
      : context;
    return nextLoad(url, importContext);
  },
});
const [{ lightTheme, darkTheme }, { themeCssVariables }] = await Promise.all([
  import("../../src/styles/theme.ts"),
  import("../../src/styles/theme-css.ts"),
]);
themeImport.deregister();

function themeDefinition(selector, theme) {
  return `${selector} {
    color-scheme: ${theme.mode};
    --preview-control-height: ${theme.control.height};
    --preview-control-touch-height: ${theme.control.touchHeight};
    --preview-radius-surface: ${theme.radius.surface};
    ${themeCssVariables(theme)}
  }`;
}

const themeCss = [themeDefinition(":root", lightTheme), themeDefinition(':root[data-theme="dark"]', darkTheme)].join("\n");

const assets = new Map([
  ["/", ["./index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["./styles.css", "text/css; charset=utf-8"]],
  ["/review.mjs", ["./review.mjs", "text/javascript; charset=utf-8"]],
  ["/markets.mjs", ["./markets.mjs", "text/javascript; charset=utf-8"]],
  ["/brand.css", ["../../public/brand/goal-hint-brand-tokens.css", "text/css; charset=utf-8"]],
  ["/Manrope.woff2", ["../../assets/brand/source/fonts/Manrope-wght-latin.woff2", "font/woff2"]],
  ["/logo.svg", ["../../public/brand/goal-hint-header-primary.svg", "image/svg+xml"]],
  ["/logo-inverse.svg", ["../../public/brand/goal-hint-header-inverse.svg", "image/svg+xml"]],
  ["/favicon.ico", ["../../public/brand/goal-hint-favicon.ico", "image/x-icon"]],
]);

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { ...headers, Allow: "GET, HEAD" }).end();
    return;
  }

  const pathname = request.url.split("?", 1)[0];
  if (pathname === "/theme.css") {
    response.writeHead(200, { ...headers, "Content-Type": "text/css; charset=utf-8" });
    response.end(request.method === "HEAD" ? undefined : themeCss);
    return;
  }

  const asset = assets.get(pathname);
  if (!asset) {
    response.writeHead(404, headers).end("Not found");
    return;
  }

  const [path, contentType] = asset;
  try {
    const body = await readFile(new URL(path, import.meta.url));
    response.writeHead(200, { ...headers, "Content-Type": contentType });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.writeHead(500, headers).end("Preview file unavailable");
  }
});

server.on("error", (error) => {
  console.error(`Markets & Odds preview: ${error.message}`);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log(`Markets & Odds preview: http://${host}:${server.address().port}/`);
});
