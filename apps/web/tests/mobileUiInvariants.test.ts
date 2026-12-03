import { describe, expect, it } from "vitest";
import deLocale from "../src/i18n/locales/de.json";
import enLocale from "../src/i18n/locales/en.json";

interface FsPromisesLike {
  readFile(path: URL, encoding: "utf8"): Promise<string>;
}

async function readSourceFile(relativePath: string): Promise<string> {
  const fsModuleId = "node:fs/promises";
  const fs = (await import(/* @vite-ignore */ fsModuleId)) as FsPromisesLike;
  return fs.readFile(new URL(relativePath, import.meta.url), "utf8");
}

function collectLeafEntries(obj: unknown, prefix = ""): Map<string, string> {
  const entries = new Map<string, string>();
  if (typeof obj !== "object" || obj === null) {
    return entries;
  }
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      entries.set(path, value);
    } else if (typeof value === "object" && value !== null) {
      for (const [nestedKey, nestedValue] of collectLeafEntries(value, path)) {
        entries.set(nestedKey, nestedValue);
      }
    }
  }
  return entries;
}

describe("mobile UI & Wada CI invariants", () => {
  it("keeps de.json and en.json translation keys strictly in sync with non-empty values", () => {
    const deMap = collectLeafEntries(deLocale);
    const enMap = collectLeafEntries(enLocale);

    expect([...deMap.keys()].sort()).toEqual([...enMap.keys()].sort());

    for (const [key, value] of deMap) {
      expect(value.trim().length, `de.${key} must not be empty`).toBeGreaterThan(0);
    }
    for (const [key, value] of enMap) {
      expect(value.trim().length, `en.${key} must not be empty`).toBeGreaterThan(0);
    }
  });

  it("keeps compact mobile dock action labels concise so 7 dock buttons never clip on phones", () => {
    for (const [key, label] of Object.entries(deLocale.actionsShort)) {
      expect(label.length, `de.actionsShort.${key} ("${label}") too long`).toBeLessThanOrEqual(11);
    }
    for (const [key, label] of Object.entries(enLocale.actionsShort)) {
      expect(label.length, `en.actionsShort.${key} ("${label}") too long`).toBeLessThanOrEqual(11);
    }
  });

  it("prevents ad-hoc hex or numeric rgb/rgba colors in UI stylesheets (Sanzo Wada CI)", async () => {
    const [hudCss, screensCss, resetCss] = await Promise.all([
      readSourceFile("../src/game-ui/styles/hud.css"),
      readSourceFile("../src/game-ui/styles/screens.css"),
      readSourceFile("../src/theme/reset.css")
    ]);

    for (const [name, css] of [
      ["hud.css", hudCss],
      ["screens.css", screensCss],
      ["reset.css", resetCss]
    ] as const) {
      expect(css.length, `${name} should be non-empty`).toBeGreaterThan(500);
      expect(css, `${name} must not contain raw #hex colors`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, `${name} must not contain raw numeric rgb/rgba literals`).not.toMatch(
        /rgba?\(\s*[0-9]/
      );
    }
  });

  it("preserves mobile room touch-scroll, landscape, and anti-zoom CSS invariants", async () => {
    const [hudCss, screensCss, resetCss] = await Promise.all([
      readSourceFile("../src/game-ui/styles/hud.css"),
      readSourceFile("../src/game-ui/styles/screens.css"),
      readSourceFile("../src/theme/reset.css")
    ]);

    expect(screensCss).toContain(".hex-room-mobile-body");
    expect(screensCss).toMatch(/\.hex-room-mobile-body\s*\{[^}]*pointer-events:\s*auto/s);
    expect(screensCss).toMatch(/\.hex-room-mobile-body\s*\{[^}]*touch-action:\s*pan-y/s);
    expect(screensCss).toMatch(/\.hex-title-card\s*\{[^}]*pointer-events:\s*auto/s);
    expect(screensCss).toMatch(/\.hex-victory-table-wrap\s*\{[^}]*flex-shrink:\s*0/s);
    expect(screensCss).toMatch(/\.hex-scenario-card:disabled\s*\{[^}]*pointer-events:\s*none/s);
    expect(screensCss).toContain("@media (max-height: 500px)");
    expect(hudCss).toMatch(/\.hex-dock-cancel-btn\s*\{[^}]*flex-shrink:\s*0/s);
    expect(hudCss).toMatch(/\.hex-hud-menu-popover\s*\{[^}]*overflow-y:\s*auto/s);
    expect(resetCss).toContain("100dvh");
    expect(resetCss).toMatch(/font-size:\s*16px/);
  });
});
