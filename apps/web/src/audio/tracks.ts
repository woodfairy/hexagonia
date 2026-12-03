export type SoundtrackMood = "anthem" | "voyage" | "build" | "rivalry" | "harbor" | "celebration";

export interface SoundtrackTrack {
  readonly id: string;
  readonly title: string;
  readonly src: string;
  readonly mood: SoundtrackMood;
}

export const SOUNDTRACK_TRACKS: readonly SoundtrackTrack[] = Object.freeze([
  {
    id: "hexagonia",
    title: "Hexagonia",
    src: "/audio/songs/hexagonia.mp3",
    mood: "anthem"
  },
  {
    id: "endless-trade-winds",
    title: "Endless Trade Winds",
    src: "/audio/songs/endless-trade-winds.mp3",
    mood: "voyage"
  },
  {
    id: "build-it-up",
    title: "Build It Up",
    src: "/audio/songs/build-it-up.mp3",
    mood: "build"
  },
  {
    id: "first-to-ten",
    title: "First to Ten",
    src: "/audio/songs/first-to-ten.mp3",
    mood: "rivalry"
  },
  {
    id: "players-with-attitude",
    title: "Players with Attitude",
    src: "/audio/songs/players-with-attitude.mp3",
    mood: "harbor"
  },
  {
    id: "wir-bauen-eine-welt",
    title: "Wir bauen eine Welt",
    src: "/audio/songs/wir-bauen-eine-welt.mp3",
    mood: "celebration"
  }
]);

export function getSoundtrackTrackById(id: string): SoundtrackTrack | undefined {
  return SOUNDTRACK_TRACKS.find((track) => track.id === id);
}
