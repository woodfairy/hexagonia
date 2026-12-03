import type { MatchEvent, ResourceMap } from "@hexagonia/shared";
import { WebHaptics } from "web-haptics";
import { settingsStore } from "../state/settingsStore";
import { SOUNDTRACK_TRACKS, type SoundtrackTrack } from "./tracks";

export type SfxKind =
  | "ui_click"
  | "dice_roll"
  | "build_road"
  | "build_settlement"
  | "build_city"
  | "build_ship"
  | "ship_move"
  | "fog_reveal"
  | "gold_gain"
  | "cannon_fire"
  | "robber_move"
  | "trade_offer"
  | "trade_done"
  | "card_buy"
  | "turn_start"
  | "victory"
  | "error";

export type MusicPlaybackMode = "cycle" | "single";

export interface MusicPlayerSnapshot {
  readonly playing: boolean;
  readonly desired: boolean;
  readonly track: SoundtrackTrack;
  readonly trackIndex: number;
  readonly playbackMode: MusicPlaybackMode;
  readonly awaitingGesture: boolean;
}

const MUSIC_TRACK_STORAGE_KEY = "hexagonia:music-track";
const MUSIC_PLAYBACK_STORAGE_KEY = "hexagonia:music-playback";
const MUSIC_MODE_STORAGE_KEY = "hexagonia:music-mode";
const DEFAULT_LANDING_TRACK_ID = "build-it-up";
const DEFAULT_AUTHENTICATED_TRACK_ID = "hexagonia";

type AudioContextCtor = typeof AudioContext;
type WindowWithWebkitAudio = Window & {
  webkitAudioContext?: AudioContextCtor;
};

const FALLBACK_TRACK: SoundtrackTrack = SOUNDTRACK_TRACKS[0] ?? {
  id: "hexagonia",
  title: "Hexagonia",
  src: "/audio/songs/hexagonia.mp3",
  mood: "anthem"
};

const MIN_HAPTIC_MS = 25;
const MAX_HAPTIC_MS = 110;

const HAPTIC_PATTERNS: Partial<Record<SfxKind, number | readonly number[]>> = {
  ui_click: 25,
  dice_roll: [28, 34, 32, 30, 38],
  build_road: 35,
  build_settlement: [32, 34, 48],
  build_city: [46, 36, 72],
  build_ship: [32, 38, 44],
  ship_move: 30,
  fog_reveal: [38, 42, 58],
  gold_gain: [28, 30, 36],
  cannon_fire: [92, 34, 42],
  robber_move: [46, 42, 46],
  trade_offer: [30, 38, 30],
  trade_done: [28, 30, 44],
  card_buy: 28,
  turn_start: [36, 38, 52],
  victory: [40, 34, 48, 34, 102],
  error: [46, 34, 46]
};

function safeStorageGet(key: string): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function normalizeStoredTrackId(raw: string | null): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.trim();
  if (!cleaned) {
    return null;
  }
  const exact = SOUNDTRACK_TRACKS.find((track) => track.id === cleaned);
  if (exact) {
    return exact.id;
  }
  // Map legacy filename/title keys (e.g. "Build it up.wav" or "Build it up") to track id
  const normalized = cleaned
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const matched = SOUNDTRACK_TRACKS.find(
    (track) =>
      track.id === normalized ||
      track.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") === normalized
  );
  return matched?.id ?? null;
}

function findTrackIndexById(id: string | null): number {
  if (!id) {
    return -1;
  }
  return SOUNDTRACK_TRACKS.findIndex((track) => track.id === id);
}

function resolveInitialTrackIndex(): number {
  const stored = normalizeStoredTrackId(safeStorageGet(MUSIC_TRACK_STORAGE_KEY));
  const storedIdx = findTrackIndexById(stored);
  if (storedIdx >= 0) {
    return storedIdx;
  }
  const landingIdx = findTrackIndexById(DEFAULT_LANDING_TRACK_ID);
  return landingIdx >= 0 ? landingIdx : 0;
}

function resolveInitialPlaybackMode(): MusicPlaybackMode {
  return safeStorageGet(MUSIC_MODE_STORAGE_KEY) === "single" ? "single" : "cycle";
}

let audioCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let musicElement: HTMLAudioElement | null = null;
let webHaptics: WebHaptics | null = null;
let currentTrackIndex = resolveInitialTrackIndex();
let hasStoredTrackPreference = normalizeStoredTrackId(safeStorageGet(MUSIC_TRACK_STORAGE_KEY)) !== null;
let musicPlaybackMode: MusicPlaybackMode = resolveInitialPlaybackMode();
let musicDesired = safeStorageGet(MUSIC_PLAYBACK_STORAGE_KEY) !== "paused";
let musicPlaying = false;
let awaitingGestureUnlock = false;
let gestureListenersAttached = false;
let playAttemptSeq = 0;
let playAttemptInFlight = false;

const musicListeners = new Set<() => void>();
let cachedMusicSnapshot: MusicPlayerSnapshot = {
  playing: false,
  desired: musicDesired,
  track: SOUNDTRACK_TRACKS[currentTrackIndex] ?? FALLBACK_TRACK,
  trackIndex: currentTrackIndex,
  playbackMode: musicPlaybackMode,
  awaitingGesture: false
};

function getTrackAt(index: number): SoundtrackTrack {
  const total = SOUNDTRACK_TRACKS.length;
  if (total === 0) {
    return FALLBACK_TRACK;
  }
  const normalized = ((index % total) + total) % total;
  return SOUNDTRACK_TRACKS[normalized] ?? FALLBACK_TRACK;
}

function emitMusicSnapshot(): void {
  cachedMusicSnapshot = {
    playing: musicPlaying,
    desired: musicDesired,
    track: getTrackAt(currentTrackIndex),
    trackIndex: currentTrackIndex,
    playbackMode: musicPlaybackMode,
    awaitingGesture: awaitingGestureUnlock
  };
  for (const listener of musicListeners) {
    listener();
  }
}

function getEffectiveSfxGain(): number {
  const { muted, masterVolume, sfxVolume } = settingsStore.getState();
  if (muted) {
    return 0;
  }
  return Math.max(0, Math.min(1, masterVolume * sfxVolume));
}

function getEffectiveMusicVolume(): number {
  const { muted, masterVolume, musicVolume } = settingsStore.getState();
  if (muted) {
    return 0;
  }
  return Math.max(0, Math.min(1, masterVolume * musicVolume));
}

function syncMusicVolume(): void {
  if (!musicElement) {
    return;
  }
  const volume = getEffectiveMusicVolume();
  musicElement.volume = volume;
  musicElement.muted = settingsStore.getState().muted;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (!audioCtx) {
    const AudioCtor = window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext;
    if (!AudioCtor) {
      return null;
    }
    try {
      audioCtx = new AudioCtor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {
      // Browser requires user gesture before audio output unlocks
    });
  }
  return audioCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.max(1, Math.floor(ctx.sampleRate * 1.2));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic soft pink-tinted white noise for organic wooden & nautical textures
  let seed = 0x9e3779b9;
  let b0 = 0;
  let b1 = 0;
  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    b0 = 0.72 * b0 + 0.28 * white;
    b1 = 0.45 * b1 + 0.55 * white;
    data[i] = Math.max(-1, Math.min(1, (white * 0.45 + b0 * 0.35 + b1 * 0.2) * 1.15));
  }
  noiseBuffer = buffer;
  return buffer;
}

function clampHapticPulse(durationMs: number): number {
  if (!Number.isFinite(durationMs)) {
    return MIN_HAPTIC_MS;
  }
  return Math.max(MIN_HAPTIC_MS, Math.min(MAX_HAPTIC_MS, Math.round(durationMs)));
}

function canUseWebHaptics(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return false;
  }
  if (typeof navigator.vibrate === "function") {
    return true;
  }
  const hasTouch =
    (typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 0) ||
    (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
  return hasTouch && typeof document !== "undefined";
}

function getWebHaptics(): WebHaptics | null {
  if (!canUseWebHaptics()) {
    return null;
  }
  if (!webHaptics) {
    try {
      webHaptics = new WebHaptics();
    } catch {
      return null;
    }
  }
  return webHaptics;
}

export function triggerHaptic(pattern: number | readonly number[]): void {
  if (!settingsStore.getState().hapticsEnabled) {
    return;
  }
  const normalized: number[] =
    typeof pattern === "number"
      ? [clampHapticPulse(pattern)]
      : pattern.map((segment, index) =>
          index % 2 === 0
            ? clampHapticPulse(segment)
            : Math.max(20, Math.min(90, Math.round(segment)))
        );
  if (normalized.length === 0) {
    return;
  }

  const engine = getWebHaptics();
  if (engine) {
    try {
      const result = engine.trigger(normalized);
      if (result && typeof result.catch === "function") {
        void result.catch(() => {
          // Haptics may be disallowed before user interaction or unsupported
        });
      }
      return;
    } catch {
      // Fall through to direct navigator.vibrate fallback
    }
  }

  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  try {
    navigator.vibrate(normalized.length === 1 ? normalized[0]! : normalized);
  } catch {
    // Haptics may be disallowed before user interaction or unsupported
  }
}

function scheduleTone(
  ctx: AudioContext,
  destination: AudioNode,
  options: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startTime: number;
    attack?: number;
    duration: number;
    gain: number;
    filterFreq?: number;
    filterEndFreq?: number;
    filterType?: BiquadFilterType;
    filterQ?: number;
    detune?: number;
  }
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  const attack = Math.min(options.attack ?? 0.008, options.duration * 0.45);
  const endTime = options.startTime + options.duration;

  osc.type = options.type;
  osc.frequency.setValueAtTime(Math.max(20, options.startFreq), options.startTime);
  if (options.endFreq !== undefined && options.endFreq !== options.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, options.endFreq), endTime);
  }
  if (options.detune !== undefined) {
    osc.detune.setValueAtTime(options.detune, options.startTime);
  }

  env.gain.setValueAtTime(0.0001, options.startTime);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, options.gain), options.startTime + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, endTime);

  if (options.filterFreq !== undefined) {
    const filter = ctx.createBiquadFilter();
    filter.type = options.filterType ?? "lowpass";
    filter.Q.setValueAtTime(options.filterQ ?? 1.2, options.startTime);
    filter.frequency.setValueAtTime(Math.max(40, options.filterFreq), options.startTime);
    if (options.filterEndFreq !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, options.filterEndFreq), endTime);
    }
    osc.connect(filter);
    filter.connect(env);
  } else {
    osc.connect(env);
  }

  env.connect(destination);
  osc.start(options.startTime);
  osc.stop(endTime + 0.02);
}

function scheduleNoise(
  ctx: AudioContext,
  destination: AudioNode,
  options: {
    startTime: number;
    attack?: number;
    duration: number;
    gain: number;
    filterType: BiquadFilterType;
    filterStartFreq: number;
    filterMidFreq?: number;
    filterEndFreq?: number;
    filterQ?: number;
  }
): void {
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();

  const attack = Math.min(options.attack ?? 0.006, options.duration * 0.45);
  const endTime = options.startTime + options.duration;

  filter.type = options.filterType;
  filter.Q.setValueAtTime(options.filterQ ?? 1.4, options.startTime);
  filter.frequency.setValueAtTime(Math.max(40, options.filterStartFreq), options.startTime);
  if (options.filterMidFreq !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, options.filterMidFreq),
      options.startTime + options.duration * 0.45
    );
  }
  if (options.filterEndFreq !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, options.filterEndFreq), endTime);
  }

  env.gain.setValueAtTime(0.0001, options.startTime);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, options.gain), options.startTime + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, endTime);

  source.connect(filter);
  filter.connect(env);
  env.connect(destination);
  source.start(options.startTime);
  source.stop(endTime + 0.02);
}

function synthesizeSfx(ctx: AudioContext, kind: SfxKind, level: number): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(level * 0.62, ctx.currentTime);
  master.connect(ctx.destination);
  const t = ctx.currentTime + 0.004;

  switch (kind) {
    case "ui_click": {
      scheduleNoise(ctx, master, {
        startTime: t,
        attack: 0.002,
        duration: 0.022,
        gain: 0.24,
        filterType: "bandpass",
        filterStartFreq: 1650,
        filterEndFreq: 950,
        filterQ: 2.2
      });
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 480,
        endFreq: 230,
        startTime: t,
        attack: 0.002,
        duration: 0.036,
        gain: 0.28
      });
      break;
    }

    case "dice_roll": {
      const taps: readonly { at: number; freq: number; gain: number }[] = [
        { at: 0.0, freq: 520, gain: 0.34 },
        { at: 0.048, freq: 640, gain: 0.38 },
        { at: 0.105, freq: 470, gain: 0.32 },
        { at: 0.155, freq: 710, gain: 0.28 },
        { at: 0.225, freq: 420, gain: 0.35 },
        { at: 0.295, freq: 560, gain: 0.24 },
        { at: 0.355, freq: 380, gain: 0.18 }
      ];
      for (const tap of taps) {
        scheduleNoise(ctx, master, {
          startTime: t + tap.at,
          attack: 0.002,
          duration: 0.032,
          gain: tap.gain * 0.72,
          filterType: "bandpass",
          filterStartFreq: tap.freq * 2.1,
          filterEndFreq: tap.freq * 1.1,
          filterQ: 2.8
        });
        scheduleTone(ctx, master, {
          type: "triangle",
          startFreq: tap.freq,
          endFreq: tap.freq * 0.56,
          startTime: t + tap.at,
          attack: 0.002,
          duration: 0.042,
          gain: tap.gain * 0.55
        });
      }
      break;
    }

    case "build_road": {
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 175,
        endFreq: 74,
        startTime: t,
        attack: 0.004,
        duration: 0.135,
        gain: 0.62
      });
      scheduleTone(ctx, master, {
        type: "sine",
        startFreq: 310,
        endFreq: 155,
        startTime: t + 0.006,
        attack: 0.003,
        duration: 0.07,
        gain: 0.26
      });
      scheduleNoise(ctx, master, {
        startTime: t,
        attack: 0.003,
        duration: 0.065,
        gain: 0.32,
        filterType: "bandpass",
        filterStartFreq: 980,
        filterEndFreq: 420,
        filterQ: 1.5
      });
      break;
    }

    case "build_settlement": {
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 205,
        endFreq: 98,
        startTime: t,
        attack: 0.004,
        duration: 0.11,
        gain: 0.52
      });
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 255,
        endFreq: 130,
        startTime: t + 0.075,
        attack: 0.004,
        duration: 0.12,
        gain: 0.48
      });
      scheduleNoise(ctx, master, {
        startTime: t + 0.072,
        attack: 0.003,
        duration: 0.045,
        gain: 0.22,
        filterType: "bandpass",
        filterStartFreq: 1300,
        filterEndFreq: 680,
        filterQ: 2.0
      });
      // Warm sunlit fifth chime
      scheduleTone(ctx, master, {
        type: "sine",
        startFreq: 523.25,
        startTime: t + 0.11,
        attack: 0.012,
        duration: 0.34,
        gain: 0.24
      });
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 783.99,
        startTime: t + 0.145,
        attack: 0.012,
        duration: 0.38,
        gain: 0.18
      });
      break;
    }

    case "build_city": {
      // Deep stone foundation drop
      scheduleTone(ctx, master, {
        type: "sine",
        startFreq: 122,
        endFreq: 52,
        startTime: t,
        attack: 0.005,
        duration: 0.24,
        gain: 0.68
      });
      scheduleNoise(ctx, master, {
        startTime: t,
        attack: 0.005,
        duration: 0.11,
        gain: 0.28,
        filterType: "lowpass",
        filterStartFreq: 680,
        filterEndFreq: 220,
        filterQ: 1.0
      });
      // Resonant warm brass chord (C4-E4-G4-C5)
      const chord = [261.63, 329.63, 392.0, 523.25];
      chord.forEach((freq, idx) => {
        scheduleTone(ctx, master, {
          type: "sawtooth",
          startFreq: freq,
          startTime: t + 0.06 + idx * 0.025,
          attack: 0.035,
          duration: 0.56,
          gain: 0.13,
          filterFreq: 720,
          filterEndFreq: 1950,
          filterType: "lowpass",
          filterQ: 1.1,
          detune: idx % 2 === 0 ? -3 : 3
        });
      });
      break;
    }

    case "build_ship": {
      // Wooden hull drop
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 150,
        endFreq: 76,
        startTime: t,
        attack: 0.005,
        duration: 0.14,
        gain: 0.52
      });
      // Water splash wash
      scheduleNoise(ctx, master, {
        startTime: t + 0.02,
        attack: 0.018,
        duration: 0.28,
        gain: 0.34,
        filterType: "bandpass",
        filterStartFreq: 420,
        filterMidFreq: 1550,
        filterEndFreq: 560,
        filterQ: 1.1
      });
      // Crisp sail canvas snap
      scheduleNoise(ctx, master, {
        startTime: t + 0.13,
        attack: 0.003,
        duration: 0.075,
        gain: 0.3,
        filterType: "highpass",
        filterStartFreq: 1750,
        filterEndFreq: 2400,
        filterQ: 1.2
      });
      scheduleTone(ctx, master, {
        type: "sine",
        startFreq: 440,
        endFreq: 659.25,
        startTime: t + 0.14,
        attack: 0.015,
        duration: 0.22,
        gain: 0.14
      });
      break;
    }

    case "ship_move": {
      // Ocean wake swoosh
      scheduleNoise(ctx, master, {
        startTime: t,
        attack: 0.06,
        duration: 0.34,
        gain: 0.32,
        filterType: "bandpass",
        filterStartFreq: 340,
        filterMidFreq: 960,
        filterEndFreq: 380,
        filterQ: 1.3
      });
      // Gentle timber rigging creak
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 305,
        endFreq: 268,
        startTime: t + 0.05,
        attack: 0.03,
        duration: 0.18,
        gain: 0.14,
        filterFreq: 720
      });
      break;
    }

    case "fog_reveal": {
      // Warm distant nautical fog horn swell (F2 + C3)
      scheduleTone(ctx, master, {
        type: "sawtooth",
        startFreq: 87.31,
        endFreq: 86.2,
        startTime: t,
        attack: 0.14,
        duration: 0.62,
        gain: 0.24,
        filterFreq: 360,
        filterEndFreq: 240,
        filterType: "lowpass",
        filterQ: 1.6
      });
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 130.81,
        startTime: t + 0.02,
        attack: 0.14,
        duration: 0.56,
        gain: 0.18,
        filterFreq: 460
      });
      // Shimmering discovery harp arpeggio (F4-A4-C5-E5-G5)
      const shimmer = [349.23, 440.0, 523.25, 659.25, 783.99];
      shimmer.forEach((freq, idx) => {
        scheduleTone(ctx, master, {
          type: "sine",
          startFreq: freq,
          startTime: t + 0.16 + idx * 0.055,
          attack: 0.01,
          duration: 0.44,
          gain: 0.18 - idx * 0.015
        });
      });
      break;
    }

    case "gold_gain": {
      // Sparkling coin/bell arpeggio (A5-C#6-E6-A6)
      const notes = [880, 1108.73, 1318.51, 1760];
      notes.forEach((freq, idx) => {
        const at = t + idx * 0.052;
        scheduleTone(ctx, master, {
          type: "sine",
          startFreq: freq,
          startTime: at,
          attack: 0.004,
          duration: 0.28,
          gain: 0.22
        });
        scheduleTone(ctx, master, {
          type: "triangle",
          startFreq: freq * 2.01,
          startTime: at,
          attack: 0.003,
          duration: 0.14,
          gain: 0.07
        });
      });
      break;
    }

    case "cannon_fire": {
      // Punchy sub-bass cannon thump
      scheduleTone(ctx, master, {
        type: "sine",
        startFreq: 138,
        endFreq: 34,
        startTime: t,
        attack: 0.004,
        duration: 0.34,
        gain: 0.85
      });
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 96,
        endFreq: 38,
        startTime: t,
        attack: 0.004,
        duration: 0.26,
        gain: 0.45
      });
      // Blast rumble
      scheduleNoise(ctx, master, {
        startTime: t,
        attack: 0.003,
        duration: 0.38,
        gain: 0.52,
        filterType: "lowpass",
        filterStartFreq: 1400,
        filterEndFreq: 180,
        filterQ: 0.9
      });
      // Sharp gunpowder crackle
      scheduleNoise(ctx, master, {
        startTime: t + 0.025,
        attack: 0.002,
        duration: 0.16,
        gain: 0.26,
        filterType: "highpass",
        filterStartFreq: 2100,
        filterEndFreq: 1200,
        filterQ: 1.4
      });
      break;
    }

    case "robber_move": {
      // Ominous low bassoon/woodwind pulse (D3 -> C#3 -> A2)
      const phrase: readonly { at: number; freq: number; dur: number }[] = [
        { at: 0.0, freq: 146.83, dur: 0.16 },
        { at: 0.13, freq: 138.59, dur: 0.18 },
        { at: 0.27, freq: 110.0, dur: 0.34 }
      ];
      for (const note of phrase) {
        scheduleTone(ctx, master, {
          type: "sawtooth",
          startFreq: note.freq,
          endFreq: note.freq * 0.97,
          startTime: t + note.at,
          attack: 0.022,
          duration: note.dur,
          gain: 0.24,
          filterFreq: 420,
          filterEndFreq: 240,
          filterType: "lowpass",
          filterQ: 1.8
        });
        scheduleTone(ctx, master, {
          type: "triangle",
          startFreq: note.freq * 0.5,
          startTime: t + note.at,
          attack: 0.02,
          duration: note.dur,
          gain: 0.22
        });
      }
      break;
    }

    case "trade_offer": {
      // Ship's brass bell ping with metallic overtones
      const fundamental = 659.25;
      const partials: readonly { mult: number; gain: number; dur: number }[] = [
        { mult: 1.0, gain: 0.28, dur: 0.65 },
        { mult: 2.0, gain: 0.14, dur: 0.42 },
        { mult: 2.97, gain: 0.08, dur: 0.28 },
        { mult: 4.11, gain: 0.04, dur: 0.16 }
      ];
      for (const p of partials) {
        scheduleTone(ctx, master, {
          type: "sine",
          startFreq: fundamental * p.mult,
          startTime: t,
          attack: 0.004,
          duration: p.dur,
          gain: p.gain
        });
      }
      break;
    }

    case "trade_done": {
      // Cheerful warm wooden marimba confirmation (G4 -> C5 -> E5)
      const bars: readonly { at: number; freq: number }[] = [
        { at: 0.0, freq: 392.0 },
        { at: 0.075, freq: 523.25 },
        { at: 0.15, freq: 659.25 }
      ];
      for (const bar of bars) {
        scheduleTone(ctx, master, {
          type: "sine",
          startFreq: bar.freq,
          startTime: t + bar.at,
          attack: 0.004,
          duration: 0.22,
          gain: 0.32
        });
        scheduleTone(ctx, master, {
          type: "triangle",
          startFreq: bar.freq * 4,
          startTime: t + bar.at,
          attack: 0.002,
          duration: 0.035,
          gain: 0.1
        });
      }
      break;
    }

    case "card_buy": {
      // Crisp parchment slide & settle
      scheduleNoise(ctx, master, {
        startTime: t,
        attack: 0.008,
        duration: 0.13,
        gain: 0.28,
        filterType: "bandpass",
        filterStartFreq: 1300,
        filterMidFreq: 3100,
        filterEndFreq: 2100,
        filterQ: 1.6
      });
      scheduleNoise(ctx, master, {
        startTime: t + 0.095,
        attack: 0.002,
        duration: 0.03,
        gain: 0.2,
        filterType: "highpass",
        filterStartFreq: 2600,
        filterQ: 1.0
      });
      scheduleTone(ctx, master, {
        type: "sine",
        startFreq: 587.33,
        startTime: t + 0.1,
        attack: 0.008,
        duration: 0.22,
        gain: 0.16
      });
      break;
    }

    case "turn_start": {
      // Gentle warm nautical horn fifth (G3 -> D4)
      const horn: readonly { at: number; freq: number; dur: number }[] = [
        { at: 0.0, freq: 196.0, dur: 0.26 },
        { at: 0.14, freq: 293.66, dur: 0.42 }
      ];
      for (const note of horn) {
        scheduleTone(ctx, master, {
          type: "sawtooth",
          startFreq: note.freq,
          startTime: t + note.at,
          attack: 0.04,
          duration: note.dur,
          gain: 0.18,
          filterFreq: 520,
          filterEndFreq: 1280,
          filterType: "lowpass",
          filterQ: 1.2
        });
        scheduleTone(ctx, master, {
          type: "triangle",
          startFreq: note.freq,
          startTime: t + note.at,
          attack: 0.035,
          duration: note.dur,
          gain: 0.2
        });
      }
      break;
    }

    case "victory": {
      // Triumphant brass & harp fanfare progression (C -> F -> G -> C)
      const chords: readonly { at: number; dur: number; notes: readonly number[] }[] = [
        { at: 0.0, dur: 0.28, notes: [261.63, 329.63, 392.0] },
        { at: 0.22, dur: 0.28, notes: [349.23, 440.0, 523.25] },
        { at: 0.44, dur: 0.3, notes: [392.0, 493.88, 587.33] },
        { at: 0.68, dur: 0.95, notes: [261.63, 392.0, 523.25, 659.25, 783.99] }
      ];
      for (const chord of chords) {
        for (const freq of chord.notes) {
          scheduleTone(ctx, master, {
            type: "sawtooth",
            startFreq: freq,
            startTime: t + chord.at,
            attack: 0.025,
            duration: chord.dur,
            gain: 0.11,
            filterFreq: 850,
            filterEndFreq: 2400,
            filterType: "lowpass",
            filterQ: 1.0
          });
          scheduleTone(ctx, master, {
            type: "triangle",
            startFreq: freq,
            startTime: t + chord.at,
            attack: 0.02,
            duration: chord.dur,
            gain: 0.1
          });
        }
      }
      // Sparkling celebratory harp flourish
      const harp = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];
      harp.forEach((freq, idx) => {
        scheduleTone(ctx, master, {
          type: "sine",
          startFreq: freq,
          startTime: t + 0.66 + idx * 0.055,
          attack: 0.008,
          duration: 0.52,
          gain: 0.16
        });
      });
      break;
    }

    case "error": {
      // Subtle muted low wood double-knock
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 185,
        endFreq: 122,
        startTime: t,
        attack: 0.004,
        duration: 0.085,
        gain: 0.36
      });
      scheduleTone(ctx, master, {
        type: "triangle",
        startFreq: 148,
        endFreq: 98,
        startTime: t + 0.095,
        attack: 0.004,
        duration: 0.105,
        gain: 0.34
      });
      break;
    }
  }
}

export function playSfx(kind: SfxKind): void {
  const haptic = HAPTIC_PATTERNS[kind];
  if (haptic !== undefined) {
    triggerHaptic(haptic);
  }

  const level = getEffectiveSfxGain();
  if (level <= 0.001) {
    return;
  }

  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  try {
    synthesizeSfx(ctx, kind, level);
  } catch {
    // Ignore transient Web Audio scheduling errors
  }
}

function hasGrantedResources(grants: ResourceMap | undefined): boolean {
  if (!grants) {
    return false;
  }
  return (
    grants.brick > 0 ||
    grants.lumber > 0 ||
    grants.ore > 0 ||
    grants.grain > 0 ||
    grants.wool > 0
  );
}

export function playEventSfx(event: MatchEvent, viewerId: string): void {
  switch (event.type) {
    case "dice_rolled":
    case "starting_player_rolled":
      playSfx("dice_roll");
      return;

    case "initial_settlement_placed":
    case "settlement_built":
      playSfx("build_settlement");
      return;

    case "initial_road_placed":
      playSfx(event.payload.routeType === "ship" ? "build_ship" : "build_road");
      return;

    case "road_built":
      playSfx("build_road");
      return;

    case "ship_built":
    case "harbor_token_placed":
      playSfx("build_ship");
      return;

    case "ship_moved":
      playSfx("ship_move");
      return;

    case "city_built":
    case "wonder_claimed":
    case "wonder_level_built":
      playSfx("build_city");
      return;

    case "fog_tile_revealed":
    case "scenario_setup_completed":
      playSfx("fog_reveal");
      return;

    case "gold_resource_chosen":
    case "scenario_reward_claimed":
    case "longest_road_awarded":
    case "largest_army_awarded":
      playSfx("gold_gain");
      return;

    case "pirate_fleet_attacked":
    case "fortress_attacked":
    case "warship_converted":
      playSfx("cannon_fire");
      return;

    case "robber_moved":
    case "pirate_moved":
    case "pirate_fleet_moved":
    case "pirate_seven_stolen":
      playSfx("robber_move");
      return;

    case "trade_offered":
      playSfx("trade_offer");
      return;

    case "trade_completed":
    case "maritime_trade":
      playSfx("trade_done");
      return;

    case "trade_declined":
    case "trade_cancelled":
      playSfx("ui_click");
      return;

    case "development_card_bought":
    case "resources_discarded":
    case "initial_resources_granted":
      playSfx("card_buy");
      return;

    case "development_card_played":
      playSfx(event.payload.cardType === "knight" ? "robber_move" : "card_buy");
      return;

    case "resources_distributed": {
      const viewerGrant = event.payload.grantsByPlayerId[viewerId];
      if (hasGrantedResources(viewerGrant)) {
        playSfx("gold_gain");
      }
      return;
    }

    case "turn_ended":
      if (event.payload.nextPlayerId === viewerId) {
        playSfx("turn_start");
      } else {
        playSfx("ui_click");
      }
      return;

    case "special_build_started":
      if (event.payload.builderPlayerId === viewerId) {
        playSfx("turn_start");
      }
      return;

    case "paired_player_started":
      if (event.payload.secondaryPlayerId === viewerId) {
        playSfx("turn_start");
      }
      return;

    case "match_started":
    case "beginner_setup_applied":
      playSfx("turn_start");
      return;

    case "longest_road_lost":
    case "largest_army_lost":
      playSfx("robber_move");
      return;

    case "game_won":
      playSfx("victory");
      return;
  }
}

function shouldLoopSingleTrack(): boolean {
  return musicPlaybackMode === "single" || SOUNDTRACK_TRACKS.length <= 1;
}

function ensureMusicElement(): HTMLAudioElement | null {
  if (typeof window === "undefined" || typeof Audio === "undefined") {
    return null;
  }
  if (!musicElement) {
    const audio = new Audio();
    audio.preload = "auto";
    audio.loop = shouldLoopSingleTrack();
    audio.src = getTrackAt(currentTrackIndex).src;
    audio.addEventListener("ended", () => {
      if (musicDesired && !shouldLoopSingleTrack()) {
        nextTrack();
      } else if (!musicDesired) {
        musicPlaying = false;
        emitMusicSnapshot();
      }
    });
    audio.addEventListener("play", () => {
      if (!musicDesired) {
        audio.pause();
        return;
      }
      musicPlaying = true;
      awaitingGestureUnlock = false;
      emitMusicSnapshot();
    });
    audio.addEventListener("pause", () => {
      musicPlaying = false;
      emitMusicSnapshot();
    });
    audio.addEventListener("error", () => {
      musicPlaying = false;
      emitMusicSnapshot();
    });
    musicElement = audio;
    syncMusicVolume();
  } else {
    musicElement.loop = shouldLoopSingleTrack();
  }
  return musicElement;
}

function attemptPlayCurrentTrack(): void {
  const audio = ensureMusicElement();
  if (!audio) {
    return;
  }
  const target = getTrackAt(currentTrackIndex);
  audio.loop = shouldLoopSingleTrack();
  if (!audio.src.endsWith(target.src)) {
    audio.src = target.src;
    audio.currentTime = 0;
  }
  syncMusicVolume();
  const attemptSeq = ++playAttemptSeq;
  playAttemptInFlight = true;
  const playPromise = audio.play();
  if (playPromise && typeof playPromise.then === "function") {
    playPromise
      .then(() => {
        if (attemptSeq !== playAttemptSeq) {
          return;
        }
        playAttemptInFlight = false;
        if (!musicDesired) {
          audio.pause();
          musicPlaying = false;
          emitMusicSnapshot();
          return;
        }
        musicPlaying = true;
        awaitingGestureUnlock = false;
        if (!audioCtx || audioCtx.state === "running") {
          detachGestureUnlockListeners();
        }
        emitMusicSnapshot();
      })
      .catch(() => {
        if (attemptSeq !== playAttemptSeq) {
          return;
        }
        playAttemptInFlight = false;
        // Autoplay policy blocked playback until a user pointer/key gesture occurs
        musicPlaying = false;
        awaitingGestureUnlock = musicDesired;
        attachGestureUnlockListeners();
        emitMusicSnapshot();
      });
  } else {
    playAttemptInFlight = false;
  }
}

function handleUserGestureUnlock(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === "suspended") {
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === "running" && !awaitingGestureUnlock) {
          detachGestureUnlockListeners();
        }
      })
      .catch(() => {
        // Keep listeners attached until a valid user gesture unlocks audio
      });
  }
  if (musicDesired && (awaitingGestureUnlock || !musicPlaying)) {
    attemptPlayCurrentTrack();
  }
  const audioUnlocked = !ctx || ctx.state === "running";
  if (audioUnlocked && !awaitingGestureUnlock && (!musicDesired || musicPlaying)) {
    detachGestureUnlockListeners();
  }
}

function attachGestureUnlockListeners(): void {
  if (typeof window === "undefined" || gestureListenersAttached) {
    return;
  }
  gestureListenersAttached = true;
  window.addEventListener("pointerdown", handleUserGestureUnlock, { capture: true, passive: true });
  window.addEventListener("touchend", handleUserGestureUnlock, { capture: true, passive: true });
  window.addEventListener("click", handleUserGestureUnlock, { capture: true, passive: true });
  window.addEventListener("keydown", handleUserGestureUnlock, { capture: true, passive: true });
}

function detachGestureUnlockListeners(): void {
  if (typeof window === "undefined" || !gestureListenersAttached) {
    return;
  }
  gestureListenersAttached = false;
  window.removeEventListener("pointerdown", handleUserGestureUnlock, { capture: true });
  window.removeEventListener("touchend", handleUserGestureUnlock, { capture: true });
  window.removeEventListener("click", handleUserGestureUnlock, { capture: true });
  window.removeEventListener("keydown", handleUserGestureUnlock, { capture: true });
}

export function enableMusicByDefault(): boolean {
  if (SOUNDTRACK_TRACKS.length === 0) {
    return false;
  }
  const storedPref = safeStorageGet(MUSIC_PLAYBACK_STORAGE_KEY);
  if (storedPref === "paused") {
    musicDesired = false;
    emitMusicSnapshot();
    return false;
  }
  musicDesired = true;
  if (storedPref === null) {
    safeStorageSet(MUSIC_PLAYBACK_STORAGE_KEY, "playing");
  }
  if (!musicPlaying && !playAttemptInFlight) {
    attachGestureUnlockListeners();
    attemptPlayCurrentTrack();
  }
  return true;
}

export function applyAuthenticatedMusicDefault(): boolean {
  if (hasStoredTrackPreference) {
    return false;
  }
  const authIdx = findTrackIndexById(DEFAULT_AUTHENTICATED_TRACK_ID);
  if (authIdx < 0 || authIdx === currentTrackIndex) {
    return false;
  }
  currentTrackIndex = authIdx;
  const track = getTrackAt(currentTrackIndex);
  const audio = ensureMusicElement();
  if (audio) {
    audio.src = track.src;
    audio.currentTime = 0;
  }
  if (musicDesired) {
    attemptPlayCurrentTrack();
  } else {
    emitMusicSnapshot();
  }
  return true;
}

export function startMusic(): void {
  musicDesired = true;
  safeStorageSet(MUSIC_PLAYBACK_STORAGE_KEY, "playing");
  attachGestureUnlockListeners();
  attemptPlayCurrentTrack();
}

export function pauseMusic(): void {
  playAttemptSeq += 1;
  playAttemptInFlight = false;
  musicDesired = false;
  awaitingGestureUnlock = false;
  safeStorageSet(MUSIC_PLAYBACK_STORAGE_KEY, "paused");
  detachGestureUnlockListeners();
  if (musicElement) {
    musicElement.pause();
  }
  musicPlaying = false;
  emitMusicSnapshot();
}

export function toggleMusic(): void {
  if (musicPlaying || musicDesired) {
    pauseMusic();
  } else {
    startMusic();
  }
}

export function setMusicPlaybackMode(mode: MusicPlaybackMode): void {
  musicPlaybackMode = mode;
  safeStorageSet(MUSIC_MODE_STORAGE_KEY, mode);
  if (musicElement) {
    musicElement.loop = shouldLoopSingleTrack();
  }
  emitMusicSnapshot();
}

export function toggleMusicPlaybackMode(): MusicPlaybackMode {
  const next: MusicPlaybackMode = musicPlaybackMode === "cycle" ? "single" : "cycle";
  setMusicPlaybackMode(next);
  return next;
}

export function getMusicPlaybackMode(): MusicPlaybackMode {
  return musicPlaybackMode;
}

export function nextTrack(): SoundtrackTrack {
  const total = Math.max(1, SOUNDTRACK_TRACKS.length);
  currentTrackIndex = (currentTrackIndex + 1) % total;
  const track = getTrackAt(currentTrackIndex);
  hasStoredTrackPreference = true;
  safeStorageSet(MUSIC_TRACK_STORAGE_KEY, track.id);
  const audio = ensureMusicElement();
  if (audio) {
    audio.src = track.src;
    audio.currentTime = 0;
  }
  if (musicDesired) {
    attemptPlayCurrentTrack();
  } else {
    emitMusicSnapshot();
  }
  return track;
}

export function prevTrack(): SoundtrackTrack {
  const total = Math.max(1, SOUNDTRACK_TRACKS.length);
  currentTrackIndex = (currentTrackIndex - 1 + total) % total;
  const track = getTrackAt(currentTrackIndex);
  hasStoredTrackPreference = true;
  safeStorageSet(MUSIC_TRACK_STORAGE_KEY, track.id);
  const audio = ensureMusicElement();
  if (audio) {
    audio.src = track.src;
    audio.currentTime = 0;
  }
  if (musicDesired) {
    attemptPlayCurrentTrack();
  } else {
    emitMusicSnapshot();
  }
  return track;
}

export function selectTrack(trackIdOrIndex: string | number): SoundtrackTrack {
  if (typeof trackIdOrIndex === "number") {
    const total = Math.max(1, SOUNDTRACK_TRACKS.length);
    currentTrackIndex = ((Math.trunc(trackIdOrIndex) % total) + total) % total;
  } else {
    const foundIndex = SOUNDTRACK_TRACKS.findIndex((entry) => entry.id === trackIdOrIndex);
    if (foundIndex >= 0) {
      currentTrackIndex = foundIndex;
    }
  }
  const track = getTrackAt(currentTrackIndex);
  hasStoredTrackPreference = true;
  safeStorageSet(MUSIC_TRACK_STORAGE_KEY, track.id);
  const audio = ensureMusicElement();
  if (audio) {
    audio.src = track.src;
    audio.currentTime = 0;
  }
  if (musicDesired) {
    attemptPlayCurrentTrack();
  } else {
    emitMusicSnapshot();
  }
  return track;
}

export function getCurrentTrack(): SoundtrackTrack {
  return getTrackAt(currentTrackIndex);
}

export function isMusicPlaying(): boolean {
  return musicPlaying;
}

export function getMusicSnapshot(): MusicPlayerSnapshot {
  return cachedMusicSnapshot;
}

export function subscribeMusicState(listener: () => void): () => void {
  musicListeners.add(listener);
  return () => {
    musicListeners.delete(listener);
  };
}

settingsStore.subscribe(() => {
  syncMusicVolume();
});

if (typeof window !== "undefined") {
  attachGestureUnlockListeners();
}
