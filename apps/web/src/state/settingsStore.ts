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

const STORAGE_KEY = "hexagonia.settings.v3";
const LEGACY_STORAGE_KEY = "hexagonia.settings.v2";

function detectDefaultLocale(): Locale {
  if (typeof navigator === "undefined") {
    return "de";
  }
  const lang = (navigator.language || "de").toLowerCase();
  return lang.startsWith("en") ? "en" : "de";
}

export function detectDefaultQuality(): QualityTier {
  if (typeof window === "undefined") {
    return "high";
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 6;
  const memoryGb = nav.deviceMemory ?? 6;
  const isCoarsePointer =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const isMobile = window.innerWidth < 860 || isCoarsePointer;

  if (memoryGb <= 2 || cores <= 2) {
    return isMobile ? "low" : "medium";
  }
  if (isMobile) {
    return cores >= 6 && memoryGb >= 4 ? "high" : "medium";
  }
  return cores >= 4 ? "high" : "medium";
}

function clamp01(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

export function loadInitialSettings(): SettingsState {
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
    const rawV3 = window.localStorage.getItem(STORAGE_KEY);
    const raw = rawV3 ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<SettingsState>;
    const preserveQuality = rawV3 !== null;
    return {
      locale: parsed.locale === "en" || parsed.locale === "de" ? parsed.locale : defaults.locale,
      masterVolume: clamp01(parsed.masterVolume, defaults.masterVolume),
      musicVolume: clamp01(parsed.musicVolume, defaults.musicVolume),
      sfxVolume: clamp01(parsed.sfxVolume, defaults.sfxVolume),
      muted: typeof parsed.muted === "boolean" ? parsed.muted : defaults.muted,
      qualityTier:
        preserveQuality &&
        (parsed.qualityTier === "low" ||
          parsed.qualityTier === "medium" ||
          parsed.qualityTier === "high" ||
          parsed.qualityTier === "ultra")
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
