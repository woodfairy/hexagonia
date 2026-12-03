import type { Locale } from "@hexagonia/shared";
import { createStore } from "./store";

export type QualityTier = "low" | "medium" | "high" | "ultra";
export type CameraPreset = "isometric" | "tactical" | "dramatic";

export interface SettingsState {
  locale: Locale;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
  qualityTier: QualityTier;
  hapticsEnabled: boolean;
  cameraPreset: CameraPreset;
  showHotkeys: boolean;
}

const STORAGE_KEY = "hexagonia.settings.v2";

function detectDefaultLocale(): Locale {
  if (typeof navigator === "undefined") {
    return "de";
  }
  const lang = (navigator.language || "de").toLowerCase();
  return lang.startsWith("en") ? "en" : "de";
}

function detectDefaultQuality(): QualityTier {
  if (typeof window === "undefined") {
    return "high";
  }
  const cores = navigator.hardwareConcurrency ?? 4;
  const dpr = window.devicePixelRatio ?? 1;
  const isMobile = window.innerWidth < 820;
  if (isMobile) {
    return cores >= 6 ? "medium" : "low";
  }
  if (cores >= 8 && dpr >= 1.5) {
    return "high";
  }
  return cores >= 4 ? "high" : "medium";
}

function clamp01(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function loadInitialSettings(): SettingsState {
  const defaults: SettingsState = {
    locale: detectDefaultLocale(),
    masterVolume: 0.78,
    musicVolume: 0.42,
    sfxVolume: 0.85,
    muted: false,
    qualityTier: detectDefaultQuality(),
    hapticsEnabled: true,
    cameraPreset: "isometric",
    showHotkeys: true
  };

  if (typeof window === "undefined") {
    return defaults;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<SettingsState>;
    return {
      locale: parsed.locale === "en" || parsed.locale === "de" ? parsed.locale : defaults.locale,
      masterVolume: clamp01(parsed.masterVolume, defaults.masterVolume),
      musicVolume: clamp01(parsed.musicVolume, defaults.musicVolume),
      sfxVolume: clamp01(parsed.sfxVolume, defaults.sfxVolume),
      muted: typeof parsed.muted === "boolean" ? parsed.muted : defaults.muted,
      qualityTier:
        parsed.qualityTier === "low" ||
        parsed.qualityTier === "medium" ||
        parsed.qualityTier === "high" ||
        parsed.qualityTier === "ultra"
          ? parsed.qualityTier
          : defaults.qualityTier,
      hapticsEnabled:
        typeof parsed.hapticsEnabled === "boolean" ? parsed.hapticsEnabled : defaults.hapticsEnabled,
      cameraPreset:
        parsed.cameraPreset === "isometric" ||
        parsed.cameraPreset === "tactical" ||
        parsed.cameraPreset === "dramatic"
          ? parsed.cameraPreset
          : defaults.cameraPreset,
      showHotkeys: typeof parsed.showHotkeys === "boolean" ? parsed.showHotkeys : defaults.showHotkeys
    };
  } catch {
    return defaults;
  }
}

export const settingsStore = createStore<SettingsState>(loadInitialSettings());

settingsStore.subscribe(() => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settingsStore.getState()));
  } catch {
    // Storage quota or private browsing mode
  }
});

export function updateSettings(patch: Partial<SettingsState>): void {
  settingsStore.setState(patch);
}

export function toggleMute(): void {
  const current = settingsStore.getState();
  settingsStore.setState({ muted: !current.muted });
}
