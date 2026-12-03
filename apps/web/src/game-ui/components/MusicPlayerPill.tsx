import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX } from "react";
import { createPortal } from "react-dom";
import {
  MusicIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  SkipNextIcon,
  SkipPrevIcon,
  SoundOffIcon,
  SoundOnIcon
} from "../../art/PieceIcons";
import {
  getMusicSnapshot,
  nextTrack,
  playSfx,
  prevTrack,
  selectTrack,
  startMusic,
  subscribeMusicState,
  toggleMusic,
  toggleMusicPlaybackMode
} from "../../audio/soundEngine";
import { SOUNDTRACK_TRACKS } from "../../audio/tracks";
import { useI18n } from "../../i18n";
import { settingsStore, toggleMute, updateSettings } from "../../state/settingsStore";
import { useStore } from "../../state/store";

export interface MusicPlayerPillProps {
  compact?: boolean;
}

export function MusicPlayerPill({ compact = false }: MusicPlayerPillProps): JSX.Element {
  const { t } = useI18n();
  const music = useSyncExternalStore(subscribeMusicState, getMusicSnapshot, getMusicSnapshot);
  const settings = useStore(settingsStore);
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const updatePopoverPosition = useCallback((): void => {
    if (typeof window === "undefined" || !rootRef.current) {
      return;
    }
    const rect = rootRef.current.getBoundingClientRect();
    const margin = 8;
    const width = Math.min(312, Math.max(220, window.innerWidth - margin * 2));
    const preferredLeft = rect.right - width;
    const clampedLeft = Math.max(margin, Math.min(preferredLeft, window.innerWidth - width - margin));
    const top = Math.max(margin, Math.min(rect.bottom + 8, window.innerHeight - 180));
    setPopoverPos({ top, left: clampedLeft, width });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    updatePopoverPosition();
  }, [open, updatePopoverPosition]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      const insideTrigger = rootRef.current?.contains(target) ?? false;
      const insidePopover = popoverRef.current?.contains(target) ?? false;
      if (!insideTrigger && !insidePopover) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
    };
  }, [open, updatePopoverPosition]);

  const handleSelectTrack = (trackId: string): void => {
    playSfx("ui_click");
    selectTrack(trackId);
    if (!music.desired) {
      startMusic();
    }
  };

  const isActivePlaying = music.playing && !settings.muted;
  const statusLabel = music.awaitingGesture
    ? t("settings.awaitingTap")
    : music.playing
      ? t("settings.nowPlaying")
      : t("settings.paused");

  return (
    <div className={`hex-music-widget hex-interactive${compact ? " is-compact" : ""}`} ref={rootRef}>
      <div className="hex-music-pill">
        <button
          type="button"
          className={`hex-music-toggle-btn${isActivePlaying ? " is-playing" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            toggleMusic();
          }}
          aria-label={music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}
          title={music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}
        >
          {music.playing || music.desired ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
        </button>

        <button
          type="button"
          className={`hex-music-track-trigger${open ? " is-open" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            setOpen((prev) => !prev);
          }}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`${t("settings.musicPlayer")}: ${music.track.title}`}
          title={`${t("settings.musicPlayer")}: ${music.track.title}`}
        >
          <span className={`hex-music-note${isActivePlaying ? " is-playing" : ""}`} aria-hidden="true">
            <MusicIcon size={14} />
          </span>
          {!compact ? (
            <span className="hex-music-track-name">{music.track.title}</span>
          ) : null}
        </button>

        {!compact ? (
          <button
            type="button"
            className="hex-music-skip-btn"
            onClick={() => {
              playSfx("ui_click");
              nextTrack();
            }}
            aria-label={t("settings.nextTrack")}
            title={t("settings.nextTrack")}
          >
            <SkipNextIcon size={13} />
          </button>
        ) : null}
      </div>

      {open && popoverPos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popoverRef}
              className="hex-wood-panel hex-music-popover hex-interactive"
              role="dialog"
              aria-label={t("settings.musicPlayer")}
              style={{
                top: popoverPos.top,
                left: popoverPos.left,
                width: popoverPos.width
              }}
            >
          <div className="hex-music-popover-head">
            <div className="hex-music-popover-meta">
              <span className="hex-music-popover-status">
                <span className={`hex-music-status-dot${isActivePlaying ? " is-playing" : ""}`} aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
              <strong className="hex-music-popover-title">{music.track.title}</strong>
            </div>

            <button
              type="button"
              className={`hex-icon-btn${settings.muted ? " is-active" : ""}`}
              style={{ width: 30, height: 30, minWidth: 30 }}
              onClick={() => {
                toggleMute();
                playSfx("ui_click");
              }}
              aria-label={settings.muted ? t("hud.audioUnmute") : t("hud.audioMute")}
              title={settings.muted ? t("hud.audioUnmute") : t("hud.audioMute")}
            >
              {settings.muted ? <SoundOffIcon size={15} /> : <SoundOnIcon size={15} />}
            </button>
          </div>

          <div className="hex-music-popover-controls">
            <button
              type="button"
              className="hex-btn-parchment"
              style={{ minHeight: 32, padding: "4px 9px" }}
              onClick={() => {
                playSfx("ui_click");
                prevTrack();
              }}
              aria-label={t("settings.prevTrack")}
              title={t("settings.prevTrack")}
            >
              <SkipPrevIcon size={15} />
            </button>

            <button
              type="button"
              className="hex-btn-brass"
              style={{ minHeight: 34, padding: "5px 13px", fontSize: 12.5, flex: 1 }}
              onClick={() => {
                playSfx("ui_click");
                toggleMusic();
              }}
              aria-label={music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}
            >
              {music.playing || music.desired ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
              <span>
                {music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}
              </span>
            </button>

            <button
              type="button"
              className="hex-btn-parchment"
              style={{ minHeight: 32, padding: "4px 9px" }}
              onClick={() => {
                playSfx("ui_click");
                nextTrack();
              }}
              aria-label={t("settings.nextTrack")}
              title={t("settings.nextTrack")}
            >
              <SkipNextIcon size={15} />
            </button>
          </div>

          <button
            type="button"
            className="hex-music-mode-btn"
            onClick={() => {
              playSfx("ui_click");
              toggleMusicPlaybackMode();
            }}
            aria-label={
              music.playbackMode === "cycle" ? t("settings.modeCycle") : t("settings.modeSingle")
            }
          >
            <RefreshIcon size={13} />
            <span>
              {music.playbackMode === "cycle" ? t("settings.modeCycle") : t("settings.modeSingle")}
            </span>
          </button>

          <label className="hex-slider-row hex-music-vol-row">
            <span className="hex-slider-head">
              <span>{t("settings.musicVolume")}</span>
              <span className="hex-num">{Math.round(settings.musicVolume * 100)}%</span>
            </span>
            <input
              type="range"
              className="hex-slider"
              min={0}
              max={100}
              value={Math.round(settings.musicVolume * 100)}
              onChange={(event) => {
                updateSettings({ musicVolume: Number(event.target.value) / 100 });
              }}
              disabled={settings.muted}
            />
          </label>

          <div className="hex-track-list hex-music-popover-list" role="list" aria-label={t("settings.soundtrack")}>
            {SOUNDTRACK_TRACKS.map((track, index) => {
              const isCurrent = track.id === music.track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  role="listitem"
                  className={`hex-track-item${isCurrent ? " is-current" : ""}`}
                  onClick={() => handleSelectTrack(track.id)}
                >
                  <MusicIcon size={13} />
                  <span className="hex-num" style={{ opacity: 0.72 }}>
                    {index + 1}.
                  </span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {track.title}
                  </span>
                </button>
              );
            })}
          </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
