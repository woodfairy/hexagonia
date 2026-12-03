import type { ReactElement } from "react";
import {
  RESOURCES,
  getScenarioCatalogEntry,
  getScenarioVictoryPointsToWin,
  type MatchSnapshot
} from "@hexagonia/shared";
import { ResourceBadge } from "../../art/CardArt";
import {
  BookIcon,
  CameraIcon,
  CompassIcon,
  CrownIcon,
  LogoutIcon,
  RefreshIcon,
  SettingsIcon,
  SoundOffIcon,
  SoundOnIcon
} from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { MusicPlayerPill } from "../components/MusicPlayerPill";
import { useI18n } from "../../i18n";
import { PLAYER_PALETTES } from "../../scene/artSpec";
import { hudStore, requestCamera, setOpenPanel } from "../../state/hudStore";
import {
  settingsStore,
  toggleMute,
  updateSettings,
  type CameraPreset
} from "../../state/settingsStore";
import { useStore } from "../../state/store";
import { wsStore } from "../../state/wsClient";

export interface TopCrestBarProps {
  snapshot: MatchSnapshot;
  onLeaveMatch: () => void;
}

const CAMERA_CYCLE: readonly CameraPreset[] = ["isometric", "tactical", "dramatic"];

const CAMERA_SHORT_LABEL: Record<CameraPreset, string> = {
  isometric: "Iso",
  tactical: "Top",
  dramatic: "Low"
};

export function TopCrestBar({ snapshot, onLeaveMatch }: TopCrestBarProps): ReactElement {
  const { t } = useI18n();
  const openPanel = useStore(hudStore, (s) => s.openPanel);
  const muted = useStore(settingsStore, (s) => s.muted);
  const cameraPreset = useStore(settingsStore, (s) => s.cameraPreset);
  const wsStatus = useStore(wsStore, (s) => s.status);

  const scenarioEntry = getScenarioCatalogEntry(snapshot.gameConfig.scenarioId);
  const vpTarget = getScenarioVictoryPointsToWin(snapshot.gameConfig);
  const currentPlayer = snapshot.players.find((p) => p.id === snapshot.currentPlayerId) ?? null;
  const isYourTurn = snapshot.currentPlayerId === snapshot.you;

  const moves = snapshot.allowedMoves;
  const hasActionableScenario =
    moves.claimableWonderIds.length > 0 ||
    moves.buildableWonderIds.length > 0 ||
    moves.fortressVertexIds.length > 0 ||
    moves.placeablePortEdgeIds.length > 0 ||
    moves.placeablePortVertexIds.length > 0;

  const handleCycleCamera = (): void => {
    playSfx("ui_click");
    const currentIndex = CAMERA_CYCLE.indexOf(cameraPreset);
    const nextPreset = CAMERA_CYCLE[(currentIndex + 1) % CAMERA_CYCLE.length] ?? "isometric";
    updateSettings({ cameraPreset: nextPreset });
    requestCamera({ preset: nextPreset });
  };

  const handleResetCamera = (): void => {
    playSfx("ui_click");
    requestCamera({ reset: true });
  };

  const handleToggleMute = (): void => {
    toggleMute();
  };

  return (
    <>
      {/* Floating Top-Left Carved-Walnut Crest Pill & Bank Strip */}
      <div className="hex-top-left">
        <div className="hex-crest-pill hex-surface-wood">
          <button
            type="button"
            className="hex-crest-exit-btn"
            onClick={() => {
              playSfx("ui_click");
              onLeaveMatch();
            }}
            title={t("nav.lobby")}
            aria-label={t("nav.lobby")}
          >
            <LogoutIcon size={16} />
          </button>

          <div className="hex-crest-meta">
            <div className="hex-crest-title-row">
              <span className="hex-crest-scenario">{t(scenarioEntry.titleKey)}</span>
              <span className="hex-crest-sep" aria-hidden="true" />
              <span className="hex-crest-turn tabular-nums">
                {t("hud.turnNumber", { turn: snapshot.turn })}
              </span>
              <span className="hex-crest-vp-target tabular-nums">
                <CrownIcon size={11} />
                {vpTarget} {t("common.victoryPointsShort")}
              </span>
            </div>

            <div className="hex-crest-sub-row">
              {currentPlayer ? (
                <span className={`hex-captain-indicator${isYourTurn ? " is-you" : ""}`}>
                  <span
                    className="hex-color-dot"
                    style={{ backgroundColor: PLAYER_PALETTES[currentPlayer.color].cssHex }}
                  />
                  <span>
                    {isYourTurn
                      ? t("hud.yourTurn")
                      : t("hud.waitingFor", { player: currentPlayer.username })}
                  </span>
                </span>
              ) : null}
              <span className="hex-crest-sep" aria-hidden="true" />
              <span>{t(`phases.${snapshot.phase}.title`)}</span>
            </div>
          </div>
        </div>

        {/* Compact Bank Resource Pill */}
        <div
          className="hex-bank-pill hex-surface-wood"
          aria-label={t("hud.bank")}
          title={t("hud.bank")}
        >
          <span className="hex-bank-label">{t("hud.bank")}</span>
          {RESOURCES.map((resource) => {
            const count = snapshot.bank[resource];
            return (
              <span
                key={resource}
                className={`hex-bank-item tabular-nums${count <= 3 ? " is-low" : ""}`}
                title={`${t(`resources.${resource}`)}: ${count}`}
              >
                <ResourceBadge resource={resource} size={17} />
                <span>{count}</span>
              </span>
            );
          })}
        </div>

        {/* Connection Reconnecting Badge */}
        {wsStatus === "reconnecting" || wsStatus === "disconnected" ? (
          <div className="hex-conn-pill" role="status" aria-live="polite">
            <span className="hex-conn-dot" aria-hidden="true" />
            <span>
              {wsStatus === "reconnecting"
                ? t("common.reconnecting")
                : t("common.disconnected")}
            </span>
          </div>
        ) : null}
      </div>

      {/* Floating Top-Right Quick Controls Strip */}
      <div className="hex-top-right hex-surface-wood">
        <MusicPlayerPill compact />

        <button
          type="button"
          className={`hex-icon-btn${muted ? " is-active" : ""}`}
          onClick={handleToggleMute}
          title={muted ? t("hud.audioUnmute") : t("hud.audioMute")}
          aria-label={muted ? t("hud.audioUnmute") : t("hud.audioMute")}
        >
          {muted ? <SoundOffIcon size={17} /> : <SoundOnIcon size={17} />}
        </button>

        <button
          type="button"
          className="hex-icon-btn"
          onClick={handleCycleCamera}
          title={`${t("nav.camera")}: ${t(`settings.camera.${cameraPreset}`)}`}
          aria-label={`${t("nav.camera")}: ${t(`settings.camera.${cameraPreset}`)}`}
        >
          <CameraIcon size={16} />
          <span className="hex-icon-btn-tag">{CAMERA_SHORT_LABEL[cameraPreset]}</span>
        </button>

        <button
          type="button"
          className="hex-icon-btn"
          onClick={handleResetCamera}
          title={t("hud.cameraReset")}
          aria-label={t("hud.cameraReset")}
        >
          <RefreshIcon size={15} />
        </button>

        <button
          type="button"
          className={`hex-icon-btn${openPanel === "scenario" ? " is-active" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            setOpenPanel("scenario");
          }}
          title={t("room.scenarioLabel")}
          aria-label={t("room.scenarioLabel")}
          aria-pressed={openPanel === "scenario"}
        >
          <CompassIcon size={17} />
          {hasActionableScenario ? <span className="hex-notif-dot" aria-hidden="true" /> : null}
        </button>

        <button
          type="button"
          className={`hex-icon-btn${openPanel === "codex" ? " is-active" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            setOpenPanel("codex");
          }}
          title={t("nav.codex")}
          aria-label={t("nav.codex")}
          aria-pressed={openPanel === "codex"}
        >
          <BookIcon size={16} />
        </button>

        <button
          type="button"
          className={`hex-icon-btn${openPanel === "settings" ? " is-active" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            setOpenPanel("settings");
          }}
          title={t("nav.settings")}
          aria-label={t("nav.settings")}
          aria-pressed={openPanel === "settings"}
        >
          <SettingsIcon size={16} />
        </button>
      </div>
    </>
  );
}
