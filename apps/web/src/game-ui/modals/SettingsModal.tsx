import { useEffect, useSyncExternalStore, type JSX } from "react";
import {
  CameraIcon,
  CloseIcon,
  GlobeIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  SettingsIcon,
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
import { requestCamera } from "../../state/hudStore";
import {
  settingsStore,
  toggleMute,
  updateSettings,
  type CameraPreset,
  type QualityTier
} from "../../state/settingsStore";
import { useStore } from "../../state/store";
import "../styles/screens.css";

export interface SettingsModalProps {
  onClose: () => void;
}

const QUALITY_TIERS: readonly QualityTier[] = ["low", "medium", "high", "ultra"];
const CAMERA_PRESETS: readonly CameraPreset[] = ["isometric", "tactical", "dramatic"];

export function SettingsModal({ onClose }: SettingsModalProps): JSX.Element {
  const { locale, setLocale, t } = useI18n();
  const settings = useStore(settingsStore);
  const music = useSyncExternalStore(subscribeMusicState, getMusicSnapshot, getMusicSnapshot);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleQualityChange = (tier: QualityTier): void => {
    if (tier === settings.qualityTier) {
      return;
    }
    playSfx("ui_click");
    updateSettings({ qualityTier: tier });
  };

  const handleCameraPresetChange = (preset: CameraPreset): void => {
    playSfx("ui_click");
    updateSettings({ cameraPreset: preset });
    requestCamera({ preset });
  };

  const handleSelectTrack = (trackId: string): void => {
    playSfx("ui_click");
    selectTrack(trackId);
    if (!music.desired) {
      startMusic();
    }
  };

  return (
    <div
      className="hex-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          playSfx("ui_click");
          onClose();
        }
      }}
    >
      <section
        className="hex-wood-panel hex-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
      >
        <header className="hex-modal-header">
          <div className="hex-modal-title-group">
            <span className="hex-brand-crest-icon" aria-hidden="true">
              <SettingsIcon size={18} />
            </span>
            <h2 className="hex-modal-title">{t("settings.title")}</h2>
          </div>
          <button
            type="button"
            className="hex-icon-btn"
            onClick={() => {
              playSfx("ui_click");
              onClose();
            }}
            aria-label={t("common.close")}
            title={t("common.close")}
          >
            <CloseIcon size={17} />
          </button>
        </header>

        <div className="hex-modal-body">
          {/* Audio & Soundtrack Section */}
          <div className="hex-settings-section">
            <h3 className="hex-settings-section-title">
              {settings.muted ? <SoundOffIcon size={17} /> : <SoundOnIcon size={17} />}
              <span>{t("settings.audioSection")}</span>
            </h3>

            <div className="hex-toggle-row">
              <span className="hex-config-label">{t("settings.muteAll")}</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.muted}
                aria-label={t("settings.muteAll")}
                className={`hex-switch${settings.muted ? " is-on" : ""}`}
                onClick={() => {
                  toggleMute();
                  playSfx("ui_click");
                }}
              />
            </div>

            <label className="hex-slider-row">
              <span className="hex-slider-head">
                <span>{t("settings.masterVolume")}</span>
                <span className="hex-num">{Math.round(settings.masterVolume * 100)}%</span>
              </span>
              <input
                type="range"
                className="hex-slider"
                min={0}
                max={100}
                value={Math.round(settings.masterVolume * 100)}
                onChange={(event) => {
                  updateSettings({ masterVolume: Number(event.target.value) / 100 });
                }}
                disabled={settings.muted}
              />
            </label>

            <label className="hex-slider-row">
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

            <label className="hex-slider-row">
              <span className="hex-slider-head">
                <span>{t("settings.sfxVolume")}</span>
                <span className="hex-num">{Math.round(settings.sfxVolume * 100)}%</span>
              </span>
              <input
                type="range"
                className="hex-slider"
                min={0}
                max={100}
                value={Math.round(settings.sfxVolume * 100)}
                onChange={(event) => {
                  updateSettings({ sfxVolume: Number(event.target.value) / 100 });
                }}
                onPointerUp={() => playSfx("ui_click")}
                disabled={settings.muted}
              />
            </label>

            {/* Soundtrack Player Bar & Track List */}
            <div className="hex-soundtrack-card">
              <div className="hex-soundtrack-player">
                <div className="hex-soundtrack-now">
                  <span className="hex-soundtrack-label">
                    {t("settings.soundtrack")} · {t("settings.nowPlaying")}
                  </span>
                  <span className="hex-soundtrack-title">{music.track.title}</span>
                </div>

                <div className="hex-soundtrack-controls">
                  <button
                    type="button"
                    className="hex-btn-parchment"
                    style={{ minHeight: 34, padding: "6px 10px" }}
                    onClick={() => {
                      playSfx("ui_click");
                      prevTrack();
                    }}
                    aria-label={t("settings.prevTrack")}
                    title={t("settings.prevTrack")}
                  >
                    <SkipPrevIcon size={16} />
                  </button>

                  <button
                    type="button"
                    className="hex-btn-brass"
                    style={{ minHeight: 36, padding: "6px 14px", fontSize: 13 }}
                    onClick={() => {
                      playSfx("ui_click");
                      toggleMusic();
                    }}
                    aria-label={music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}
                    title={music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}
                  >
                    {music.playing || music.desired ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                    <span>{music.playing || music.desired ? t("settings.pauseMusic") : t("settings.playMusic")}</span>
                  </button>

                  <button
                    type="button"
                    className="hex-btn-parchment"
                    style={{ minHeight: 34, padding: "6px 10px" }}
                    onClick={() => {
                      playSfx("ui_click");
                      nextTrack();
                    }}
                    aria-label={t("settings.nextTrack")}
                    title={t("settings.nextTrack")}
                  >
                    <SkipNextIcon size={16} />
                  </button>

                  <button
                    type="button"
                    className="hex-btn-parchment"
                    style={{ minHeight: 34, padding: "6px 10px", fontSize: 12 }}
                    onClick={() => {
                      playSfx("ui_click");
                      toggleMusicPlaybackMode();
                    }}
                    aria-label={
                      music.playbackMode === "cycle" ? t("settings.modeCycle") : t("settings.modeSingle")
                    }
                    title={
                      music.playbackMode === "cycle" ? t("settings.modeCycle") : t("settings.modeSingle")
                    }
                  >
                    <RefreshIcon size={14} />
                    <span>
                      {music.playbackMode === "cycle" ? t("settings.modeCycle") : t("settings.modeSingle")}
                    </span>
                  </button>
                </div>
              </div>

              <div className="hex-track-list" role="list" aria-label={t("settings.soundtrack")}>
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
                      <MusicIcon size={14} />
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
            </div>
          </div>

          {/* Graphics & Craft Section */}
          <div className="hex-settings-section">
            <h3 className="hex-settings-section-title">
              <SettingsIcon size={16} />
              <span>{t("settings.graphicsSection")}</span>
            </h3>

            <div className="hex-config-row">
              <span className="hex-config-label">{t("settings.qualityTier")}</span>
              <div className="hex-segmented">
                {QUALITY_TIERS.map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    className={`hex-segmented-btn${settings.qualityTier === tier ? " is-selected" : ""}`}
                    onClick={() => handleQualityChange(tier)}
                  >
                    {t(`settings.quality.${tier}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Camera Section */}
          <div className="hex-settings-section">
            <h3 className="hex-settings-section-title">
              <CameraIcon size={16} />
              <span>{t("settings.cameraSection")}</span>
            </h3>

            <div className="hex-config-row">
              <span className="hex-config-label">{t("settings.cameraPreset")}</span>
              <div className="hex-segmented">
                {CAMERA_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`hex-segmented-btn${settings.cameraPreset === preset ? " is-selected" : ""}`}
                    onClick={() => handleCameraPresetChange(preset)}
                  >
                    {t(`settings.camera.${preset}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Interface & Controls Section */}
          <div className="hex-settings-section">
            <h3 className="hex-settings-section-title">
              <GlobeIcon size={16} />
              <span>{t("settings.interfaceSection")}</span>
            </h3>

            <div className="hex-config-row">
              <span className="hex-config-label">{t("settings.language")}</span>
              <div className="hex-segmented">
                <button
                  type="button"
                  className={`hex-segmented-btn${locale === "de" ? " is-selected" : ""}`}
                  onClick={() => {
                    playSfx("ui_click");
                    setLocale("de");
                  }}
                >
                  {t("settings.languageDe")}
                </button>
                <button
                  type="button"
                  className={`hex-segmented-btn${locale === "en" ? " is-selected" : ""}`}
                  onClick={() => {
                    playSfx("ui_click");
                    setLocale("en");
                  }}
                >
                  {t("settings.languageEn")}
                </button>
              </div>
            </div>

            <div className="hex-toggle-row">
              <div>
                <div className="hex-config-label">{t("settings.haptics")}</div>
                <div className="hex-config-hint">{t("settings.hapticsHint")}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.hapticsEnabled}
                aria-label={t("settings.haptics")}
                className={`hex-switch${settings.hapticsEnabled ? " is-on" : ""}`}
                onClick={() => {
                  updateSettings({ hapticsEnabled: !settings.hapticsEnabled });
                  playSfx("ui_click");
                }}
              />
            </div>

            <div className="hex-toggle-row">
              <div>
                <div className="hex-config-label">{t("settings.showHotkeys")}</div>
                <div className="hex-config-hint">{t("settings.showHotkeysHint")}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.showHotkeys}
                aria-label={t("settings.showHotkeys")}
                className={`hex-switch${settings.showHotkeys ? " is-on" : ""}`}
                onClick={() => {
                  updateSettings({ showHotkeys: !settings.showHotkeys });
                  playSfx("ui_click");
                }}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
