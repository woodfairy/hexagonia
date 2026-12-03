import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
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
  MenuIcon,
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
import { useMediaQuery } from "../useMediaQuery";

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

export const TopCrestBar = memo(function TopCrestBar({ snapshot, onLeaveMatch }: TopCrestBarProps): ReactElement {
  const { t } = useI18n();
  const openPanel = useStore(hudStore, (s) => s.openPanel);
  const muted = useStore(settingsStore, (s) => s.muted);
  const cameraPreset = useStore(settingsStore, (s) => s.cameraPreset);
  const wsStatus = useStore(wsStore, (s) => s.status);
  const isCompactTopBar = useMediaQuery("(max-width: 820px), (max-height: 500px)");

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    right: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);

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

  const updateMenuPosition = useCallback((): void => {
    if (typeof window === "undefined" || !menuTriggerRef.current) {
      return;
    }
    const rect = menuTriggerRef.current.getBoundingClientRect();
    const margin = 8;
    const width = Math.min(264, Math.max(210, window.innerWidth - margin * 2));
    const right = Math.max(margin, window.innerWidth - rect.right);
    const top = Math.max(margin, rect.bottom + 8);
    const maxHeight = Math.max(140, window.innerHeight - top - margin);
    setMenuPos({ top, right, width, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen) {
      return;
    }
    updateMenuPosition();
  }, [menuOpen, updateMenuPosition]);

  useEffect(() => {
    if (!isCompactTopBar && menuOpen) {
      setMenuOpen(false);
    }
  }, [isCompactTopBar, menuOpen]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      const inTrigger = menuTriggerRef.current?.contains(target) ?? false;
      const inPopover = menuPopoverRef.current?.contains(target) ?? false;
      if (!inTrigger && !inPopover) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateMenuPosition);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateMenuPosition);
    };
  }, [menuOpen, updateMenuPosition]);

  const handleCycleCamera = (): void => {
    playSfx("ui_click");
    const currentIndex = CAMERA_CYCLE.indexOf(cameraPreset);
    const nextPreset = CAMERA_CYCLE[(currentIndex + 1) % CAMERA_CYCLE.length] ?? "isometric";
    updateSettings({ cameraPreset: nextPreset });
    requestCamera({ preset: nextPreset });
  };

  const handleSelectCameraPreset = (preset: CameraPreset): void => {
    playSfx("ui_click");
    updateSettings({ cameraPreset: preset });
    requestCamera({ preset });
  };

  const handleResetCamera = (): void => {
    playSfx("ui_click");
    requestCamera({ reset: true });
  };

  const handleToggleMute = (): void => {
    toggleMute();
    playSfx("ui_click");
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
                  <span className="hex-crest-turn-who">
                    {isYourTurn
                      ? t("hud.yourTurn")
                      : t("hud.waitingFor", { player: currentPlayer.username })}
                  </span>
                </span>
              ) : null}
              <span className="hex-crest-sep" aria-hidden="true" />
              <span className="hex-crest-phase-label">{t(`phases.${snapshot.phase}.title`)}</span>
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

        {isCompactTopBar ? (
          <>
            <button
              type="button"
              className={`hex-icon-btn${openPanel === "scenario" ? " is-active" : ""}`}
              onClick={() => {
                playSfx("ui_click");
                setMenuOpen(false);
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
              ref={menuTriggerRef}
              type="button"
              className={`hex-icon-btn${menuOpen || openPanel === "settings" || openPanel === "codex" ? " is-active" : ""}`}
              onClick={() => {
                playSfx("ui_click");
                setMenuOpen((prev) => !prev);
              }}
              title={`${t("room.quickMenu")} / ${t("nav.settings")}`}
              aria-label={`${t("room.quickMenu")} / ${t("nav.settings")}`}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <MenuIcon size={17} />
            </button>
          </>
        ) : (
          <>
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
          </>
        )}
      </div>

      {isCompactTopBar && menuOpen && menuPos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuPopoverRef}
              className="hex-hud-menu-popover hex-surface-wood hex-hud-interactive"
              role="menu"
              aria-label={t("room.quickMenu")}
              style={{
                top: menuPos.top,
                right: menuPos.right,
                width: menuPos.width,
                maxHeight: menuPos.maxHeight
              }}
            >
              <div className="hex-hud-menu-cam-group">
                <div className="hex-hud-menu-cam-head">
                  <span className="hex-hud-menu-label">
                    <CameraIcon size={14} />
                    <span>{t("nav.camera")}</span>
                  </span>
                  <button
                    type="button"
                    className="hex-hud-menu-reset-btn"
                    onClick={() => {
                      handleResetCamera();
                      setMenuOpen(false);
                    }}
                  >
                    <RefreshIcon size={13} />
                    <span>{t("common.reset")}</span>
                  </button>
                </div>
                <div className="hex-hud-menu-cam-pills">
                  {CAMERA_CYCLE.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`hex-hud-menu-cam-pill${cameraPreset === preset ? " is-selected" : ""}`}
                      onClick={() => handleSelectCameraPreset(preset)}
                    >
                      {CAMERA_SHORT_LABEL[preset]}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                role="menuitem"
                className="hex-hud-menu-item"
                onClick={handleToggleMute}
              >
                {muted ? <SoundOffIcon size={16} /> : <SoundOnIcon size={16} />}
                <span>{muted ? t("hud.audioUnmute") : t("hud.audioMute")}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="hex-hud-menu-item"
                onClick={() => {
                  playSfx("ui_click");
                  setMenuOpen(false);
                  setOpenPanel("codex");
                }}
              >
                <BookIcon size={16} />
                <span>{t("nav.codex")}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="hex-hud-menu-item"
                onClick={() => {
                  playSfx("ui_click");
                  setMenuOpen(false);
                  setOpenPanel("settings");
                }}
              >
                <SettingsIcon size={16} />
                <span>{t("nav.settings")}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="hex-hud-menu-item is-danger"
                onClick={() => {
                  setMenuOpen(false);
                  onLeaveMatch();
                }}
              >
                <LogoutIcon size={16} />
                <span>{t("nav.lobby")}</span>
              </button>
            </div>,
            document.body
          )
        : null}
    </>
  );
});
