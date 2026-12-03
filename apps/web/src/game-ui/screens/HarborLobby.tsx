import { useEffect, useState, type FormEvent, type JSX } from "react";
import { getScenarioVictoryPointsToWin, type RoomDetails } from "@hexagonia/shared";
import {
  BookIcon,
  CameraIcon,
  CloseIcon,
  CompassIcon,
  LogoutIcon,
  RefreshIcon,
  SettingsIcon,
  ShieldIcon,
  ShipIcon,
  SoundOffIcon,
  SoundOnIcon,
  WarningIcon
} from "../../art/PieceIcons";
import { ScenarioIllustration } from "../../art/ScenarioArt";
import { playSfx } from "../../audio/soundEngine";
import { MusicPlayerPill } from "../components/MusicPlayerPill";
import { useI18n } from "../../i18n";
import { setOpenPanel, setShowcaseMode } from "../../state/hudStore";
import {
  clearRoomError,
  clearRoomState,
  createAndEnterRoom,
  joinRoomByCode,
  openRoomById,
  refreshMyRooms,
  roomStore
} from "../../state/roomStore";
import { sessionStore, signOut } from "../../state/sessionStore";
import { settingsStore, toggleMute } from "../../state/settingsStore";
import { useStore } from "../../state/store";
import { useMediaQuery } from "../useMediaQuery";
import "../styles/screens.css";

export interface HarborLobbyProps {
  onEnterMatch: (matchId: string) => void;
}

function getRoomSeatCapacity(room: RoomDetails): number {
  const occupiedExtended = room.seats.some((seat) => seat.index >= 4 && seat.userId !== null);
  return room.gameConfig.boardSize === "extended" || occupiedExtended ? 6 : 4;
}

export function HarborLobby({ onEnterMatch }: HarborLobbyProps): JSX.Element {
  const { t, formatError } = useI18n();
  const user = useStore(sessionStore, (state) => state.user);
  const myRooms = useStore(roomStore, (state) => state.myRooms);
  const loading = useStore(roomStore, (state) => state.loading);
  const busy = useStore(roomStore, (state) => state.busy);
  const roomError = useStore(roomStore, (state) => state.error);
  const muted = useStore(settingsStore, (state) => state.muted);
  const isCompactLobby = useMediaQuery("(max-width: 820px), (max-height: 500px)");

  const [joinCode, setJoinCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    void refreshMyRooms();
  }, []);

  const visibleRooms = myRooms.filter((room) => room.status !== "closed");

  const handleCreateRoom = async (): Promise<void> => {
    if (busy || creating) {
      return;
    }
    setCreating(true);
    try {
      playSfx("build_ship");
      await createAndEnterRoom();
    } catch {
      playSfx("error");
    } finally {
      setCreating(false);
    }
  };

  const handleJoinSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned || busy || joining) {
      return;
    }
    setJoining(true);
    try {
      playSfx("ui_click");
      const joined = await joinRoomByCode(cleaned);
      setJoinCode("");
      if (joined.status === "in_match" && joined.matchId) {
        onEnterMatch(joined.matchId);
      }
    } catch {
      playSfx("error");
    } finally {
      setJoining(false);
    }
  };

  const handleEnterRoomOrMatch = async (room: RoomDetails): Promise<void> => {
    if (busy) {
      return;
    }
    playSfx("ui_click");
    if (room.status === "in_match" && room.matchId) {
      onEnterMatch(room.matchId);
      return;
    }
    try {
      const loaded = await openRoomById(room.id);
      if (loaded.status === "in_match" && loaded.matchId) {
        onEnterMatch(loaded.matchId);
      }
    } catch {
      playSfx("error");
    }
  };

  const handleSignOut = async (): Promise<void> => {
    playSfx("ui_click");
    clearRoomState();
    await signOut();
  };

  return (
    <div className="hex-screen-layer">
      <header className="hex-wood-panel hex-top-bar hex-lobby-topbar hex-interactive">
        <div className="hex-top-bar-group hex-top-bar-left">
          <div className="hex-brand-crest">
            <span className="hex-brand-crest-icon" aria-hidden="true">
              <CompassIcon size={18} />
            </span>
            <span className="hex-brand-crest-title">{t("brand.name")}</span>
          </div>

          {user ? (
            <div className="hex-captain-badge hex-hide-mobile-flex">
              <span>{user.username}</span>
              {user.role === "admin" ? (
                <ShieldIcon size={14} title={t("nav.admin")} />
              ) : null}
            </div>
          ) : null}
        </div>

        <nav className="hex-top-bar-group hex-top-bar-right" aria-label={t("nav.lobby")}>
          <MusicPlayerPill compact={isCompactLobby} />

          <button
            type="button"
            className="hex-icon-btn hex-hide-mobile-flex"
            onClick={() => {
              toggleMute();
              playSfx("ui_click");
            }}
            aria-label={muted ? t("hud.audioUnmute") : t("hud.audioMute")}
            title={muted ? t("hud.audioUnmute") : t("hud.audioMute")}
          >
            {muted ? <SoundOffIcon size={17} /> : <SoundOnIcon size={17} />}
          </button>

          <button
            type="button"
            className="hex-btn-wood hex-topbar-nav-btn"
            onClick={() => {
              playSfx("ui_click");
              setOpenPanel("codex");
            }}
            aria-label={t("nav.codex")}
            title={t("nav.codex")}
          >
            <BookIcon size={16} />
            <span className="hex-hide-mobile">{t("nav.codex")}</span>
          </button>

          <button
            type="button"
            className="hex-btn-wood hex-topbar-nav-btn"
            onClick={() => {
              playSfx("ui_click");
              setOpenPanel("settings");
            }}
            aria-label={t("nav.settings")}
            title={t("nav.settings")}
          >
            <SettingsIcon size={16} />
            <span className="hex-hide-mobile">{t("nav.settings")}</span>
          </button>

          {user?.role === "admin" ? (
            <button
              type="button"
              className="hex-btn-wood hex-topbar-nav-btn"
              onClick={() => {
                playSfx("ui_click");
                setOpenPanel("admin");
              }}
              aria-label={t("nav.admin")}
              title={t("nav.admin")}
            >
              <ShieldIcon size={16} />
              <span className="hex-hide-mobile">{t("nav.admin")}</span>
            </button>
          ) : null}

          <button
            type="button"
            className="hex-btn-wood hex-topbar-nav-btn hex-hide-mobile-flex"
            onClick={() => {
              playSfx("ui_click");
              setShowcaseMode(true);
            }}
            title="3D Showcase"
          >
            <CameraIcon size={16} />
            <span className="hex-hide-mobile">3D Showcase</span>
          </button>

          <button
            type="button"
            className="hex-btn-wood hex-topbar-nav-btn"
            onClick={() => void handleSignOut()}
            aria-label={t("nav.signOut")}
            title={t("nav.signOut")}
          >
            <LogoutIcon size={16} />
            <span className="hex-hide-mobile">{t("nav.signOut")}</span>
          </button>
        </nav>
      </header>

      <main className="hex-harbor-body">
        <section className="hex-wood-panel hex-harbor-panel hex-interactive" aria-label={t("lobby.title")}>
          <div className="hex-harbor-header">
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="hex-harbor-title-row">
                <h1 className="hex-harbor-title">{t("lobby.title")}</h1>
                {user ? (
                  <span className="hex-captain-badge hex-show-mobile-inline">
                    <span>{user.username}</span>
                    {user.role === "admin" ? <ShieldIcon size={13} /> : null}
                  </span>
                ) : null}
              </div>
              <p className="hex-harbor-subtitle">{t("lobby.subtitle")}</p>
            </div>
            <button
              type="button"
              className="hex-btn-parchment hex-hide-mobile-flex"
              onClick={() => {
                playSfx("ui_click");
                setOpenPanel("codex");
              }}
            >
              <BookIcon size={15} />
              <span>{t("lobby.howToPlay")}</span>
            </button>
          </div>

          {roomError ? (
            <div className="hex-error-banner" role="alert">
              <WarningIcon size={17} />
              <span>{formatError(roomError)}</span>
              <button
                type="button"
                className="hex-error-banner-dismiss"
                aria-label={t("common.close")}
                onClick={() => clearRoomError()}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          ) : null}

          <div className="hex-harbor-actions">
            <button
              type="button"
              className="hex-btn-brass hex-harbor-create-cta"
              onClick={() => void handleCreateRoom()}
              disabled={busy || creating}
            >
              <ShipIcon size={20} />
              <span>{creating ? t("lobby.creatingRoom") : t("lobby.createRoom")}</span>
            </button>

            <form className="hex-harbor-join-form" onSubmit={handleJoinSubmit} aria-label={t("lobby.joinByCode")}>
              <input
                type="text"
                className="hex-input-dark hex-harbor-join-input"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                placeholder={t("lobby.joinCodePlaceholder")}
                aria-label={t("lobby.joinByCode")}
                maxLength={8}
                disabled={busy || joining}
              />
              <button
                type="submit"
                className="hex-btn-wood"
                disabled={busy || joining || joinCode.trim().length < 4}
              >
                {joining ? t("lobby.joining") : t("lobby.joinButton")}
              </button>
            </form>
          </div>

          <div className="hex-section-head">
            <h2 className="hex-section-title">{t("lobby.myRooms")}</h2>
            <button
              type="button"
              className="hex-icon-btn"
              onClick={() => {
                playSfx("ui_click");
                void refreshMyRooms();
              }}
              disabled={loading}
              aria-label={t("common.retry")}
              title={t("common.retry")}
            >
              <RefreshIcon size={16} />
            </button>
          </div>

          {loading && visibleRooms.length === 0 ? (
            <div className="hex-parchment-panel hex-rooms-empty">
              <span>{t("common.loading")}</span>
            </div>
          ) : visibleRooms.length === 0 ? (
            <div className="hex-parchment-panel hex-rooms-empty">
              <CompassIcon size={28} />
              <span>{t("lobby.myRoomsEmpty")}</span>
            </div>
          ) : (
            <div className="hex-rooms-grid">
              {visibleRooms.map((room) => {
                const capacity = getRoomSeatCapacity(room);
                const visibleSeats = room.seats.slice(0, capacity);
                const occupiedSeats = room.seats.filter((seat) => seat.userId !== null);
                const vpTarget = getScenarioVictoryPointsToWin(room.gameConfig);
                const isInMatch = room.status === "in_match" && room.matchId !== null;
                const scenarioTitle = t(`scenarios.${room.gameConfig.scenarioId}.title`);

                return (
                  <article key={room.id} className="hex-room-card">
                    <div className="hex-room-card-art">
                      <ScenarioIllustration
                        scenarioId={room.gameConfig.scenarioId}
                        title={scenarioTitle}
                      />
                      <div className="hex-room-card-badges">
                        <span className={`hex-pill ${isInMatch ? "hex-pill-warning" : "hex-pill-success"}`}>
                          {isInMatch ? t("lobby.statusInMatch") : t("lobby.statusOpen")}
                        </span>
                        <span className="hex-pill hex-pill-info">
                          {room.gameConfig.rulesFamily === "seafarers"
                            ? t("lobby.rulesBadgeSeafarers")
                            : t("lobby.rulesBadgeBase")}
                        </span>
                      </div>
                    </div>

                    <div className="hex-room-card-body">
                      <div className="hex-room-card-top">
                        <h3 className="hex-room-card-title">{scenarioTitle}</h3>
                        <span className="hex-room-code-chip" title={t("lobby.roomCode")}>
                          {room.code}
                        </span>
                      </div>

                      <div className="hex-room-card-meta">
                        <div
                          className="hex-seat-dots"
                          title={t("lobby.seatCount", { occupied: occupiedSeats.length, total: capacity })}
                        >
                          {visibleSeats.map((seat) =>
                            seat.userId ? (
                              <span
                                key={seat.index}
                                className={`hex-color-dot hex-color-${seat.color}`}
                                {...(seat.username ? { title: seat.username } : {})}
                              />
                            ) : (
                              <span key={seat.index} className="hex-seat-dot-empty" />
                            )
                          )}
                          <span className="hex-num" style={{ marginLeft: 4 }}>
                            {t("lobby.seatCount", { occupied: occupiedSeats.length, total: capacity })}
                          </span>
                        </div>

                        <span className="hex-pill hex-pill-parchment hex-num">
                          {vpTarget} {t("common.victoryPointsShort")}
                        </span>
                      </div>

                      <button
                        type="button"
                        className="hex-btn-brass hex-room-card-cta"
                        onClick={() => void handleEnterRoomOrMatch(room)}
                        disabled={busy}
                      >
                        {isInMatch ? t("lobby.resumeMatch") : t("lobby.enterRoom")}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
