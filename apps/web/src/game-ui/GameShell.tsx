import { lazy, Suspense, useCallback, useEffect, useMemo } from "react";
import { GameCanvas } from "../scene/GameCanvas";
import { useI18n } from "../i18n";
import {
  clearTransientSelection,
  hudStore,
  requestCamera,
  setOpenPanel,
  setShowcaseMode
} from "../state/hudStore";
import { connectMatch, leaveMatchView, matchStore } from "../state/matchStore";
import { clearRoomState, leaveRoomView, refreshMyRooms, roomStore } from "../state/roomStore";
import { bootstrapSession, sessionStore } from "../state/sessionStore";
import { useStore } from "../state/store";
import { CameraIcon, CompassIcon, CloseIcon } from "../art/PieceIcons";
import {
  applyAuthenticatedMusicDefault,
  enableMusicByDefault,
  playSfx
} from "../audio/soundEngine";
import { createMatchBoardCallbacks } from "./hud/matchBoardCallbacks";
import { TitleScreen } from "./screens/TitleScreen";
import "./styles/screens.css";

const MatchHud = lazy(() => import("./hud/MatchHud").then((m) => ({ default: m.MatchHud })));
const AdminModal = lazy(() =>
  import("./modals/AdminModal").then((m) => ({ default: m.AdminModal }))
);
const CodexModal = lazy(() =>
  import("./modals/CodexModal").then((m) => ({ default: m.CodexModal }))
);
const SettingsModal = lazy(() =>
  import("./modals/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const ChartTableRoom = lazy(() =>
  import("./screens/ChartTableRoom").then((m) => ({ default: m.ChartTableRoom }))
);
const HarborLobby = lazy(() =>
  import("./screens/HarborLobby").then((m) => ({ default: m.HarborLobby }))
);
const VictoryOverlay = lazy(() =>
  import("./screens/VictoryOverlay").then((m) => ({ default: m.VictoryOverlay }))
);

export function GameShell() {
  const { t } = useI18n();
  const bootstrapped = useStore(sessionStore, (s) => s.bootstrapped);
  const user = useStore(sessionStore, (s) => s.user);
  const activeRoom = useStore(roomStore, (s) => s.activeRoom);
  const activeMatchId = useStore(matchStore, (s) => s.activeMatchId);
  const snapshot = useStore(matchStore, (s) => s.snapshot);
  const showcaseMode = useStore(hudStore, (s) => s.showcaseMode);
  const openPanel = useStore(hudStore, (s) => s.openPanel);
  const previewScenarioId = useStore(hudStore, (s) => s.previewScenarioId);

  useEffect(() => {
    void bootstrapSession();
  }, []);

  useEffect(() => {
    if (!bootstrapped) {
      return;
    }
    if (user) {
      applyAuthenticatedMusicDefault();
    }
    enableMusicByDefault();
  }, [bootstrapped, user?.id]);

  useEffect(() => {
    if (user) {
      void refreshMyRooms();
    } else {
      clearRoomState();
      leaveMatchView();
      clearTransientSelection();
      setOpenPanel("none");
    }
  }, [user?.id]);

  // If the user's active room enters a live match while staged, connect automatically.
  useEffect(() => {
    if (user && activeRoom?.status === "in_match" && activeRoom.matchId && activeMatchId !== activeRoom.matchId) {
      connectMatch(activeRoom.matchId);
    }
  }, [user, activeRoom?.status, activeRoom?.matchId, activeMatchId]);

  const handleEnterMatch = useCallback((matchId: string) => {
    clearTransientSelection();
    setOpenPanel("none");
    connectMatch(matchId);
  }, []);

  const handleLeaveMatch = useCallback(() => {
    playSfx("ui_click");
    leaveMatchView();
    leaveRoomView();
    clearTransientSelection();
    setOpenPanel("none");
    if (sessionStore.getState().user) {
      void refreshMyRooms();
    }
  }, []);

  const boardCallbacks = useMemo(() => createMatchBoardCallbacks(), []);

  const sceneMode = showcaseMode
    ? "showcase"
    : user && activeMatchId && snapshot
      ? "match"
      : user && activeRoom
        ? "room_preview"
        : "landing";

  const codexScenarioId =
    snapshot?.gameConfig.scenarioId ??
    activeRoom?.gameConfig.scenarioId ??
    previewScenarioId;

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <GameCanvas mode={sceneMode} callbacks={boardCallbacks} />

      {showcaseMode ? (
        <div
          style={{
            position: "fixed",
            top: "calc(12px + var(--safe-top))",
            left: "calc(12px + var(--safe-left))",
            maxWidth: "calc(100vw - 24px - var(--safe-left) - var(--safe-right))",
            zIndex: "var(--z-hud)",
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            padding: "8px 14px",
            borderRadius: "var(--radius-md)",
            background: "var(--wood-glass-strong)",
            border: "var(--border-brass)",
            boxShadow: "var(--shadow-panel)",
            backdropFilter: "blur(10px)"
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--brass-bright)", fontFamily: "var(--font-display)", fontWeight: 700, letterSpacing: "0.04em" }}>
            <CompassIcon size={18} />
            {t("brand.name")} 3D
          </span>
          <button
            type="button"
            onClick={() => {
              playSfx("ui_click");
              requestCamera({ preset: "isometric" });
            }}
            style={{ padding: "5px 10px", borderRadius: "var(--radius-xs)", background: "var(--wood-mid)", color: "var(--text-warm)", fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <CameraIcon size={14} />
            {t("settings.camera.isometric")}
          </button>
          <button
            type="button"
            onClick={() => {
              playSfx("ui_click");
              requestCamera({ preset: "tactical" });
            }}
            style={{ padding: "5px 10px", borderRadius: "var(--radius-xs)", background: "var(--wood-mid)", color: "var(--text-warm)", fontSize: 12, fontWeight: 600 }}
          >
            {t("settings.camera.tactical")}
          </button>
          <button
            type="button"
            onClick={() => {
              playSfx("ui_click");
              requestCamera({ preset: "dramatic" });
            }}
            style={{ padding: "5px 10px", borderRadius: "var(--radius-xs)", background: "var(--wood-mid)", color: "var(--text-warm)", fontSize: 12, fontWeight: 600 }}
          >
            {t("settings.camera.dramatic")}
          </button>
          <button
            type="button"
            onClick={() => {
              playSfx("ui_click");
              setShowcaseMode(false);
            }}
            style={{ padding: "5px 10px", borderRadius: "var(--radius-xs)", background: "var(--brass-base)", color: "var(--ink-primary)", fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4 }}
          >
            <CloseIcon size={14} />
            {t("common.close")}
          </button>
        </div>
      ) : !bootstrapped ? (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: "var(--z-hud)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none"
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "14px 24px",
              borderRadius: "var(--radius-lg)",
              background: "var(--wood-glass-strong)",
              border: "var(--border-brass)",
              boxShadow: "var(--shadow-panel)",
              color: "var(--brass-bright)",
              fontFamily: "var(--font-display)",
              fontSize: 18,
              letterSpacing: "0.05em"
            }}
          >
            <CompassIcon size={22} />
            <span>{t("common.loading")}</span>
          </div>
        </div>
      ) : !user ? (
        <TitleScreen />
      ) : activeMatchId ? (
        snapshot ? (
          <Suspense fallback={null}>
            <MatchHud snapshot={snapshot} onLeaveMatch={handleLeaveMatch} />
            {snapshot.phase === "game_over" && (
              <VictoryOverlay snapshot={snapshot} onReturnToHarbor={handleLeaveMatch} />
            )}
          </Suspense>
        ) : (
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: "var(--z-hud)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 14
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "16px 26px",
                borderRadius: "var(--radius-lg)",
                background: "var(--wood-glass-strong)",
                border: "var(--border-brass)",
                boxShadow: "var(--shadow-panel)",
                color: "var(--text-light)",
                fontFamily: "var(--font-display)",
                fontSize: 17
              }}
            >
              <CompassIcon size={22} />
              <span>{t("common.reconnecting")}</span>
            </div>
            <button
              type="button"
              onClick={handleLeaveMatch}
              style={{
                padding: "8px 18px",
                borderRadius: "var(--radius-pill)",
                background: "var(--wood-dark)",
                border: "var(--border-brass)",
                color: "var(--text-warm)",
                fontWeight: 600,
                fontSize: 13
              }}
            >
              {t("victory.backToLobby")}
            </button>
          </div>
        )
      ) : activeRoom ? (
        <Suspense fallback={null}>
          <ChartTableRoom onEnterMatch={handleEnterMatch} />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <HarborLobby onEnterMatch={handleEnterMatch} />
        </Suspense>
      )}

      <Suspense fallback={null}>
        {openPanel === "settings" && <SettingsModal onClose={() => setOpenPanel("none")} />}
        {openPanel === "codex" && (
          <CodexModal
            onClose={() => setOpenPanel("none")}
            {...(codexScenarioId ? { initialScenarioId: codexScenarioId } : {})}
          />
        )}
        {openPanel === "admin" && user?.role === "admin" && (
          <AdminModal onClose={() => setOpenPanel("none")} />
        )}
      </Suspense>
    </div>
  );
}
