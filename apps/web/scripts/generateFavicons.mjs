import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserTheme } from "./browserTheme.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webRoot, "../..");
const assetsImgDir = path.join(repoRoot, "assets/img");
const faviconDir = path.join(webRoot, "public/favicon");
const publicDir = path.join(webRoot, "public");

// Authentic Sanzo Wada swatches (matching apps/web/src/theme/wadaPalette.ts & docs/color-ci.md)
const WADA_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="lacquerBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#12354e"/>
      <stop offset="55%" stop-color="#051230"/>
      <stop offset="100%" stop-color="#064f6e"/>
    </linearGradient>
    <linearGradient id="brassRim" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fbe6a0"/>
      <stop offset="48%" stop-color="#e2b540"/>
      <stop offset="100%" stop-color="#bb7125"/>
    </linearGradient>
    <linearGradient id="seaWave" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#099197"/>
      <stop offset="100%" stop-color="#064f6e"/>
    </linearGradient>
    <clipPath id="innerHex">
      <polygon points="256,56 429,156 429,356 256,456 83,356 83,156"/>
    </clipPath>
  </defs>

  <!-- Rounded Aizome Lacquer Badge -->
  <rect x="16" y="16" width="480" height="480" rx="108" fill="url(#lacquerBg)"/>
  <rect x="24" y="24" width="464" height="464" rx="100" fill="none" stroke="#e2b540" stroke-opacity="0.32" stroke-width="4"/>

  <!-- Outer Antique Brass Hexagonal Frame -->
  <polygon points="256,40 443,148 443,364 256,472 69,364 69,148" fill="url(#brassRim)"/>

  <!-- Inner Biome & Archipelago Emblem -->
  <g clip-path="url(#innerHex)">
    <!-- Base Washi Parchment Divider Field -->
    <rect x="64" y="48" width="384" height="416" fill="#f5ecc2"/>

    <!-- Top Facet: Ore Mountain (Slate Color + Dark Medici Blue) -->
    <polygon points="256,56 364,118 256,192 148,118" fill="#34454c"/>
    <polygon points="256,78 328,154 184,154" fill="#f5ecc2"/>
    <polygon points="256,102 308,158 204,158" fill="#547076"/>

    <!-- Upper-Left Facet: Wool Pasture (Oil Green) with Settlement Silhouette -->
    <path d="M 83,156 L 148,118 L 250,190 L 188,236 Q 134,218 83,222 Z" fill="#819238"/>
    <path d="M 122,196 L 154,164 L 188,192 L 176,204 L 166,196 L 156,214 L 138,208 L 146,192 L 136,196 Z" fill="#f5ecc2"/>

    <!-- Upper-Right Facet: Grain Fields (Yellow Ocher) with Sunlit Wheat Sheaf -->
    <path d="M 364,118 L 429,156 L 429,254 Q 350,248 266,202 Z" fill="#e2b540"/>
    <g fill="#f5ecc2">
      <rect x="358" y="160" width="8" height="82" rx="4"/>
      <ellipse cx="344" cy="184" rx="14" ry="7" transform="rotate(32 344 184)"/>
      <ellipse cx="380" cy="184" rx="14" ry="7" transform="rotate(-32 380 184)"/>
      <ellipse cx="342" cy="208" rx="15" ry="7" transform="rotate(32 342 208)"/>
      <ellipse cx="382" cy="208" rx="15" ry="7" transform="rotate(-32 382 208)"/>
      <ellipse cx="362" cy="156" rx="8" ry="15"/>
    </g>

    <!-- Center Sunlit Rolling Hills (Raw Sienna + Naples Yellow) -->
    <path d="M 192,248 Q 256,194 334,244 Q 288,274 208,270 Z" fill="#bb7125"/>
    <path d="M 224,282 Q 290,256 358,280 Q 308,308 244,306 Z" fill="#e2b540"/>

    <!-- Lower-Left Facet: Ukiyo-e Maritime Sea (Vandar Poel's Blue + Green Blue) & Sail -->
    <path d="M 83,242 Q 168,224 246,304 L 164,376 L 83,356 Z" fill="url(#seaWave)"/>
    <path d="M 104,292 Q 154,264 206,304 Q 158,292 108,312 Z" fill="#f5ecc2"/>
    <path d="M 140,248 L 176,278 L 138,280 Z" fill="#fbe6a0"/>

    <!-- Lower-Right Facet: Brick Terracotta Hills (Burnt Sienna) -->
    <path d="M 429,274 L 429,356 L 352,398 L 274,344 Q 344,274 429,274 Z" fill="#ae5224"/>
    <path d="M 326,332 Q 372,318 408,342 Q 368,334 328,348 Z" fill="#f5ecc2"/>
    <polygon points="354,320 374,308 386,322 368,332" fill="#f5ecc2"/>

    <!-- Bottom Facet: Deep Pine Forest (Diamine Green + Deep Slate Green) -->
    <polygon points="256,318 352,398 256,456 164,398" fill="#1a7444"/>
    <polygon points="256,332 332,400 256,448 180,400" fill="#112f2c"/>
    <g fill="#f5ecc2">
      <polygon points="266,342 296,396 278,396 292,424 274,424 274,446 258,446 258,424 240,424 254,396 236,396"/>
      <polygon points="222,374 240,408 228,408 238,428 214,428 222,408 208,408"/>
    </g>

    <!-- Crisp Washi Cartographic Dividers -->
    <g fill="none" stroke="#f5ecc2" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
      <path d="M 146,118 L 256,194 L 366,118"/>
      <path d="M 164,398 L 256,316 L 352,398"/>
    </g>
  </g>

  <!-- Crisp Inner Brass Hairline -->
  <polygon points="256,56 429,156 429,356 256,456 83,356 83,156" fill="none" stroke="#4b3317" stroke-opacity="0.45" stroke-width="4"/>
</svg>
`;

function findChromiumBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    path.join(
      os.homedir(),
      "Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    ),
    path.join(
      os.homedir(),
      "Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    ),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Could not find Chromium binary to render favicons.");
}

function buildIcoFromPngs(entries) {
  // Standard ICO header (6 bytes) + N * 16-byte ICONDIRENTRY + raw PNG payloads (supported by all modern browsers/OSes)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const { size, data } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // color palette
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpSession {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function generate() {
  mkdirSync(assetsImgDir, { recursive: true });
  mkdirSync(faviconDir, { recursive: true });

  const svgPath = path.join(assetsImgDir, "hexa.svg");
  writeFileSync(svgPath, WADA_SVG, "utf8");

  const chromeBin = findChromiumBinary();
  const cdpPort = 9411 + Math.floor(Math.random() * 400);
  const profileDir = path.join(os.tmpdir(), `hexagonia-favicon-gen-${Date.now()}`);
  const htmlPath = path.join(profileDir, "render.html");
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(
    htmlPath,
    `<!doctype html><html><head><style>html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden}svg{display:block;width:100%;height:100%}</style></head><body>${WADA_SVG}</body></html>`,
    "utf8"
  );

  const chrome = spawn(
    chromeBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu-sandbox",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      "--window-size=1024,1024",
      "about:blank"
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`);
    await sleep(250);
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) throw new Error("No Chromium page target");

    cdp = new CdpSession(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 }
    });
    await cdp.send("Page.navigate", { url: `file://${htmlPath}` });
    await sleep(300);

    const renderPng = async (size) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: size,
        height: size,
        deviceScaleFactor: 1,
        mobile: false
      });
      await sleep(80);
      const res = await cdp.send("Page.captureScreenshot", {
        format: "png",
        fromSurface: true
      });
      return Buffer.from(res.data, "base64");
    };

    // High-res canonical brand mark
    writeFileSync(path.join(assetsImgDir, "hexa.png"), await renderPng(1024));

    const pngTargets = [
      ["android-chrome-192x192.png", 192],
      ["android-chrome-512x512.png", 512],
      ["apple-touch-icon.png", 180],
      ["favicon-16x16.png", 16],
      ["favicon-32x32.png", 32],
      ["favicon-48x48.png", 48],
      ["mstile-150x150.png", 150]
    ];

    const icoInputs = [];
    for (const [filename, size] of pngTargets) {
      const png = await renderPng(size);
      writeFileSync(path.join(faviconDir, filename), png);
      if (size === 16 || size === 32 || size === 48) {
        icoInputs.push({ size, data: png });
      }
    }

    const icoBuffer = buildIcoFromPngs(icoInputs);
    writeFileSync(path.join(faviconDir, "favicon.ico"), icoBuffer);

    copyFileSync(path.join(faviconDir, "apple-touch-icon.png"), path.join(publicDir, "apple-touch-icon.png"));
    copyFileSync(path.join(faviconDir, "favicon.ico"), path.join(publicDir, "favicon.ico"));

    // Sync static manifest & browserconfig directly to Sanzo Wada browserTheme.color (#12354e)
    const manifestPath = path.join(faviconDir, "site.webmanifest");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.theme_color = browserTheme.color;
    manifest.background_color = browserTheme.color;
    manifest.description =
      "Hexagonia — Taktisches 3D-Insel- & Seefahrer-Strategiespiel für private Live-Partien mit Raumcodes, Echtzeit-Archipel, Handel und allen 9 Seefahrer-Szenarien.";
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    const browserConfigPath = path.join(faviconDir, "browserconfig.xml");
    const updatedBrowserConfig = readFileSync(browserConfigPath, "utf8").replace(
      /<TileColor>[^<]+<\/TileColor>/,
      `<TileColor>${browserTheme.color}</TileColor>`
    );
    writeFileSync(browserConfigPath, updatedBrowserConfig, "utf8");

    console.log(`Generated Sanzo Wada favicons and assets/img/hexa.png (${browserTheme.color}).`);
  } finally {
    cdp?.close();
    try {
      chrome.kill("SIGTERM");
    } catch {}
    await sleep(150);
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {}
  }
}

await generate();
