import { afterEach, describe, expect, it, vi } from "vitest";
import { detectDefaultQuality, loadInitialSettings } from "../src/state/settingsStore";

describe("settingsStore migration and default quality", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubBrowserEnv(options: {
    cores?: number;
    deviceMemory?: number;
    innerWidth?: number;
    coarsePointer?: boolean;
    storage?: Record<string, string>;
  }): void {
    const store = new Map<string, string>(Object.entries(options.storage ?? {}));
    const localStorageStub = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
      removeItem: (key: string) => {
        store.delete(key);
      }
    };

    vi.stubGlobal("navigator", {
      language: "de-DE",
      hardwareConcurrency: options.cores ?? 8,
      ...(options.deviceMemory !== undefined ? { deviceMemory: options.deviceMemory } : {})
    });

    vi.stubGlobal("window", {
      innerWidth: options.innerWidth ?? 1440,
      localStorage: localStorageStub,
      matchMedia: (query: string) => ({
        matches: query.includes("pointer: coarse") ? Boolean(options.coarsePointer) : false
      })
    });
  }

  it("defaults modern desktops and 6-core iPhones/iPads to high quality", () => {
    // 8-core desktop
    stubBrowserEnv({ cores: 8, innerWidth: 1440, coarsePointer: false });
    expect(detectDefaultQuality()).toBe("high");

    // 6-core iPhone / iPad Safari (where navigator.deviceMemory is undefined)
    stubBrowserEnv({ cores: 6, innerWidth: 390, coarsePointer: true });
    expect(detectDefaultQuality()).toBe("high");

    // Older 4-core mobile device -> medium
    stubBrowserEnv({ cores: 4, deviceMemory: 4, innerWidth: 390, coarsePointer: true });
    expect(detectDefaultQuality()).toBe("medium");

    // Ultra-weak 2-core mobile device -> low
    stubBrowserEnv({ cores: 2, deviceMemory: 2, innerWidth: 360, coarsePointer: true });
    expect(detectDefaultQuality()).toBe("low");
  });

  it("discards stale v2 qualityTier while preserving audio, locale, and camera preferences", () => {
    stubBrowserEnv({
      cores: 8,
      innerWidth: 1440,
      coarsePointer: false,
      storage: {
        "hexagonia.settings.v2": JSON.stringify({
          locale: "en",
          masterVolume: 0.5,
          musicVolume: 0.25,
          sfxVolume: 0.6,
          muted: true,
          qualityTier: "low",
          hapticsEnabled: false,
          cameraPreset: "dramatic",
          showHotkeys: false
        })
      }
    });

    const loaded = loadInitialSettings();
    expect(loaded.locale).toBe("en");
    expect(loaded.masterVolume).toBe(0.5);
    expect(loaded.musicVolume).toBe(0.25);
    expect(loaded.sfxVolume).toBe(0.6);
    expect(loaded.muted).toBe(true);
    expect(loaded.hapticsEnabled).toBe(false);
    expect(loaded.cameraPreset).toBe("dramatic");
    expect(loaded.showHotkeys).toBe(false);
    // Stale v2 "low" is discarded in favor of fresh hardware detection ("high")
    expect(loaded.qualityTier).toBe("high");
  });

  it("preserves explicit user qualityTier stored under v3", () => {
    stubBrowserEnv({
      cores: 8,
      innerWidth: 1440,
      coarsePointer: false,
      storage: {
        "hexagonia.settings.v3": JSON.stringify({
          locale: "de",
          qualityTier: "low",
          cameraPreset: "tactical"
        })
      }
    });

    const loaded = loadInitialSettings();
    expect(loaded.qualityTier).toBe("low");
    expect(loaded.cameraPreset).toBe("tactical");
  });
});
