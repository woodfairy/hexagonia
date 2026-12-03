import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOUNDTRACK_TRACKS } from "../src/audio/tracks";

class FakeAudioElement {
  static instances: FakeAudioElement[] = [];
  static nextPlayShouldReject = false;

  preload = "";
  loop = false;
  src = "";
  currentTime = 0;
  volume = 1;
  muted = false;
  playCalls = 0;
  pauseCalls = 0;
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor() {
    FakeAudioElement.instances.push(this);
  }

  addEventListener(type: string, cb: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }

  play(): Promise<void> {
    this.playCalls += 1;
    if (FakeAudioElement.nextPlayShouldReject) {
      return Promise.reject(new Error("Autoplay blocked"));
    }
    for (const cb of this.listeners.get("play") ?? []) {
      cb();
    }
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
    for (const cb of this.listeners.get("pause") ?? []) {
      cb();
    }
  }

  emitEnded(): void {
    for (const cb of this.listeners.get("ended") ?? []) {
      cb();
    }
  }
}

describe("soundEngine soundtrack autoplay & persistence", () => {
  const storageMap = new Map<string, string>();
  const windowListeners = new Map<string, Set<() => void>>();
  const originalWindow = globalThis.window;
  const originalAudio = globalThis.Audio;

  beforeEach(() => {
    vi.resetModules();
    storageMap.clear();
    windowListeners.clear();
    FakeAudioElement.instances = [];
    FakeAudioElement.nextPlayShouldReject = false;

    const fakeWindow = {
      localStorage: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, val: string) => {
          storageMap.set(key, val);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        }
      },
      addEventListener: (type: string, cb: () => void) => {
        let set = windowListeners.get(type);
        if (!set) {
          set = new Set();
          windowListeners.set(type, set);
        }
        set.add(cb);
      },
      removeEventListener: (type: string, cb: () => void) => {
        windowListeners.get(type)?.delete(cb);
      }
    };

    Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, "Audio", { value: FakeAudioElement, configurable: true, writable: true });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true, writable: true });
    }
    if (originalAudio === undefined) {
      delete (globalThis as { Audio?: unknown }).Audio;
    } else {
      Object.defineProperty(globalThis, "Audio", { value: originalAudio, configurable: true, writable: true });
    }
  });

  it("defaults to Build It Up on landing, auto-plays, switches to Hexagonia on auth, and cycles through all 6 songs", async () => {
    const mod = await import("../src/audio/soundEngine");

    expect(mod.getMusicSnapshot().track.id).toBe("build-it-up");
    expect(mod.getMusicSnapshot().playbackMode).toBe("cycle");
    expect(SOUNDTRACK_TRACKS.length).toBe(6);

    expect(mod.enableMusicByDefault()).toBe(true);
    await Promise.resolve();
    expect(mod.getMusicSnapshot().playing).toBe(true);
    const audio = FakeAudioElement.instances[0]!;
    expect(audio.src).toContain("/audio/songs/build-it-up.mp3");
    expect(audio.loop).toBe(false);

    // Authenticating without a manual track pick switches cleanly to Hexagonia
    expect(mod.applyAuthenticatedMusicDefault()).toBe(true);
    await Promise.resolve();
    expect(mod.getMusicSnapshot().track.id).toBe("hexagonia");
    expect(audio.src).toContain("/audio/songs/hexagonia.mp3");

    // In cycle mode, track ending advances sequentially across all 6 tracks
    const visited = [mod.getMusicSnapshot().track.id];
    for (let i = 0; i < 6; i += 1) {
      audio.emitEnded();
      await Promise.resolve();
      visited.push(mod.getMusicSnapshot().track.id);
    }
    expect(new Set(visited).size).toBe(6);
    expect(visited[6]).toBe("hexagonia");

    // Switching to single mode enables native loop on HTMLAudioElement
    mod.setMusicPlaybackMode("single");
    expect(audio.loop).toBe(true);
    expect(storageMap.get("hexagonia:music-mode")).toBe("single");
  });

  it("unlocks blocked autoplay on first user gesture and respects persisted paused state + legacy .wav track keys", async () => {
    storageMap.set("hexagonia:music-track", "Endless Trade Winds.wav");
    FakeAudioElement.nextPlayShouldReject = true;

    const mod = await import("../src/audio/soundEngine");
    expect(mod.getMusicSnapshot().track.id).toBe("endless-trade-winds");

    mod.enableMusicByDefault();
    await Promise.resolve();
    await Promise.resolve();
    expect(mod.getMusicSnapshot().playing).toBe(false);
    expect(mod.getMusicSnapshot().awaitingGesture).toBe(true);

    // User taps anywhere -> autoplay unlocks immediately
    FakeAudioElement.nextPlayShouldReject = false;
    for (const cb of [...(windowListeners.get("pointerdown") ?? [])]) {
      cb();
    }
    await Promise.resolve();
    expect(mod.getMusicSnapshot().playing).toBe(true);
    expect(mod.getMusicSnapshot().awaitingGesture).toBe(false);

    // Pausing persists "paused" and prevents auto-start on reload
    mod.pauseMusic();
    expect(storageMap.get("hexagonia:music-playback")).toBe("paused");

    vi.resetModules();
    const reloaded = await import("../src/audio/soundEngine");
    expect(reloaded.enableMusicByDefault()).toBe(false);
    expect(reloaded.getMusicSnapshot().playing).toBe(false);
  });

  it("stays paused if pauseMusic() is called before an in-flight audio.play() resolves", async () => {
    const deferred: { resolve: (() => void) | null } = { resolve: null };
    class DeferredAudioElement extends FakeAudioElement {
      override play(): Promise<void> {
        this.playCalls += 1;
        return new Promise<void>((resolve) => {
          deferred.resolve = resolve;
        });
      }
    }
    Object.defineProperty(globalThis, "Audio", {
      value: DeferredAudioElement,
      configurable: true,
      writable: true
    });

    const mod = await import("../src/audio/soundEngine");
    mod.startMusic();
    mod.pauseMusic();
    expect(mod.getMusicSnapshot().playing).toBe(false);
    expect(mod.getMusicSnapshot().desired).toBe(false);

    deferred.resolve?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(mod.getMusicSnapshot().playing).toBe(false);
    expect(mod.getMusicSnapshot().desired).toBe(false);
  });

  it("ignores superseded AbortError rejections during rapid track switches without clobbering playing state", async () => {
    const deferred: { reject: ((err: Error) => void) | null } = { reject: null };
    let callNum = 0;
    class RapidSwitchAudioElement extends FakeAudioElement {
      override play(): Promise<void> {
        this.playCalls += 1;
        callNum += 1;
        if (callNum === 1) {
          return new Promise<void>((_resolve, reject) => {
            deferred.reject = reject;
          });
        }
        return super.play();
      }
    }
    Object.defineProperty(globalThis, "Audio", {
      value: RapidSwitchAudioElement,
      configurable: true,
      writable: true
    });

    const mod = await import("../src/audio/soundEngine");
    mod.startMusic();
    mod.nextTrack();
    await Promise.resolve();
    expect(mod.getMusicSnapshot().playing).toBe(true);
    expect(mod.getMusicSnapshot().awaitingGesture).toBe(false);

    // Stale AbortError from the superseded first play() settles later -> must be ignored
    deferred.reject?.(new Error("AbortError"));
    await Promise.resolve();
    await Promise.resolve();
    expect(mod.getMusicSnapshot().playing).toBe(true);
    expect(mod.getMusicSnapshot().awaitingGesture).toBe(false);
  });
});
