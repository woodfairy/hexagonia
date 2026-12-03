import { useEffect, useRef, type ReactElement } from "react";
import {
  PIRATE_FRAME_TILE_ID,
  type MatchSnapshot
} from "@hexagonia/shared";
import { playEventSfx, playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import {
  clearTransientSelection,
  hudStore,
  requestCamera,
  setBuildTool,
  setOpenPanel
} from "../../state/hudStore";
import {
  dispatchMatchAction,
  matchStore,
  subscribeMatchEvents
} from "../../state/matchStore";
import {
  settingsStore,
  updateSettings,
  type CameraPreset
} from "../../state/settingsStore";
import { useStore } from "../../state/store";
import { BlockingPrompts } from "./BlockingPrompts";
import { EventTicker } from "./EventTicker";
import { HandAndBuildDock } from "./HandAndBuildDock";
import { canPlayerAfford } from "./matchBoardCallbacks";
import { PlayerMedallions } from "./PlayerMedallions";
import { ScenarioDrawer } from "./ScenarioDrawer";
import { TopCrestBar } from "./TopCrestBar";
import { TradePopover } from "./TradePopover";
import "../styles/hud.css";

export { createMatchBoardCallbacks } from "./matchBoardCallbacks";

export interface MatchHudProps {
  snapshot: MatchSnapshot;
  onLeaveMatch: () => void;
}

const CAMERA_CYCLE: readonly CameraPreset[] = ["isometric", "tactical", "dramatic"];

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest("button, a, [role='button'], [role='switch'], [role='tab']") !== null;
}

function HoverTooltip({ snapshot }: { snapshot: MatchSnapshot }): ReactElement | null {
  const { t } = useI18n();
  const hovered = useStore(hudStore, (s) => s.hoveredTarget);
  if (!hovered) {
    return null;
  }

  let label: string | null = null;

  if (hovered.kind === "pirate_frame") {
    if (snapshot.allowedMoves.pirateMoveOptions.some((o) => o.tileId === PIRATE_FRAME_TILE_ID)) {
      label = t("prompts.robber.moveToFrame");
    }
  } else if (hovered.kind === "vertex") {
    const site =
      (snapshot.board.sites ?? []).find(
        (entry) =>
          entry.vertexId === hovered.id ||
          (entry.type === "wonder" && (entry.markerVertexIds?.includes(hovered.id) ?? false))
      ) ?? null;
    if (site?.type === "wonder") {
      label = `${t(`wonders.${site.wonderId}.name`)} (${site.progress}/${site.maxProgress ?? 4})`;
    } else if (site?.type === "fortress") {
      label = site.captured
        ? `${t("prompts.fortress.title")} — ${t("wonders.completed")}`
        : `${t("prompts.fortress.title")} (${site.pirateLairCount}/3)`;
    } else if (site?.type === "village") {
      label = `${t("resources.cloth")} (${site.clothSupply}/${site.initialClothSupply}) · #${site.numberToken}`;
    }
  }

  if (!label) {
    return null;
  }

  return (
    <div
      className="hex-hover-pill hex-surface-wood"
      style={{ left: hovered.screenX, top: hovered.screenY }}
      aria-hidden="true"
    >
      {label}
    </div>
  );
}

export function MatchHud({ snapshot, onLeaveMatch }: MatchHudProps): ReactElement {
  const snapshotRef = useRef<MatchSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  const prevVersionRef = useRef<number>(snapshot.version);
  const prevTurnKeyRef = useRef<string>(
    `${snapshot.turn}:${snapshot.phase}:${snapshot.currentPlayerId}`
  );
  const lastTurnStartSfxAtRef = useRef<number>(0);
  const lastErrorIdRef = useRef<number>(0);

  // 1. Subscribe match events -> tactile Web Audio SFX
  useEffect(() => {
    return subscribeMatchEvents((event) => {
      const viewerId = snapshotRef.current.you;
      if (
        (event.type === "turn_ended" && event.payload.nextPlayerId === viewerId) ||
        (event.type === "special_build_started" && event.payload.builderPlayerId === viewerId) ||
        (event.type === "paired_player_started" && event.payload.secondaryPlayerId === viewerId) ||
        event.type === "match_started"
      ) {
        lastTurnStartSfxAtRef.current = Date.now();
      }
      playEventSfx(event, viewerId);
    });
  }, []);

  // 2. Play error SFX whenever a fresh match error arrives
  const errorNoticeId = useStore(matchStore, (s) => s.errorNotice?.id ?? 0);
  useEffect(() => {
    if (errorNoticeId > 0 && errorNoticeId !== lastErrorIdRef.current) {
      lastErrorIdRef.current = errorNoticeId;
      playSfx("error");
    }
  }, [errorNoticeId]);

  // 3. Play turn_start horn when active turn transitions to this player
  useEffect(() => {
    const turnKey = `${snapshot.turn}:${snapshot.phase}:${snapshot.currentPlayerId}`;
    if (turnKey === prevTurnKeyRef.current) {
      return;
    }
    const prevKey = prevTurnKeyRef.current;
    prevTurnKeyRef.current = turnKey;

    const wasAlreadyYou = prevKey.endsWith(`:${snapshot.you}`);
    const isNowYou = snapshot.currentPlayerId === snapshot.you;
    if (
      isNowYou &&
      !wasAlreadyYou &&
      snapshot.phase !== "game_over" &&
      snapshot.phase !== "room" &&
      Date.now() - lastTurnStartSfxAtRef.current > 600
    ) {
      lastTurnStartSfxAtRef.current = Date.now();
      playSfx("turn_start");
    }
  }, [snapshot.turn, snapshot.phase, snapshot.currentPlayerId, snapshot.you]);

  // 4. Clear transient build tool & prompts cleanly whenever snapshot.version advances
  useEffect(() => {
    const versionChanged = snapshot.version !== prevVersionRef.current;
    if (versionChanged) {
      prevVersionRef.current = snapshot.version;
      clearTransientSelection();
    }

    // Auto-arm harbor token placement in Forgotten Tribe when a token must be placed
    const moves = snapshot.allowedMoves;
    const me = snapshot.players.find((p) => p.id === snapshot.you);
    const firstToken = me?.harborTokens?.[0] ?? null;
    if (
      firstToken &&
      (moves.placeablePortEdgeIds.length > 0 || moves.placeablePortVertexIds.length > 0) &&
      (versionChanged || hudStore.getState().activeTool === "none")
    ) {
      hudStore.setState({
        activeTool: "port_token",
        selectedPortTokenType: firstToken
      });
    }
  }, [snapshot.version, snapshot.allowedMoves, snapshot.players, snapshot.you]);

  // 5. Global tactile keyboard shortcuts (1-6, T, Space, C, Esc)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isEditableEventTarget(event.target)) {
        return;
      }

      const snap = snapshotRef.current;
      if (snap.phase === "game_over" || snap.phase === "room") {
        return;
      }

      const hud = hudStore.getState();
      const moves = snap.allowedMoves;
      const isSeafarers = snap.gameConfig.rulesFamily === "seafarers";
      const hasBlockingModal =
        moves.goldResourceChoiceCount > 0 ||
        moves.pendingDiscardCount > 0 ||
        hud.stealPrompt !== null ||
        moves.pirateStealTargetPlayerIds.length > 0 ||
        hud.openPanel === "dev_year_of_plenty" ||
        hud.openPanel === "dev_monopoly";

      if (event.key === "Escape") {
        if (hud.coastalPrompt || hud.stealPrompt || hud.activeTool !== "none") {
          playSfx("ui_click");
          clearTransientSelection();
          return;
        }
        if (hud.openPanel !== "none") {
          playSfx("ui_click");
          setOpenPanel("none");
        }
        return;
      }

      if (hasBlockingModal) {
        return;
      }

      const lower = event.key.toLowerCase();

      // When any modal/drawer/popover is open, only allow Escape (above) or 't' to close Trade
      if (hud.openPanel !== "none") {
        if (lower === "t" && hud.openPanel === "trade") {
          playSfx("ui_click");
          setOpenPanel("none");
        }
        return;
      }

      if (lower === "c") {
        playSfx("ui_click");
        const curr = settingsStore.getState().cameraPreset;
        const idx = CAMERA_CYCLE.indexOf(curr);
        const next = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length] ?? "isometric";
        updateSettings({ cameraPreset: next });
        requestCamera({ preset: next });
        return;
      }

      if (snap.phase === "scenario_setup") {
        return;
      }

      if (event.key === "1" && canPlayerAfford(snap, "road") && moves.roadEdgeIds.length > 0) {
        playSfx("ui_click");
        setBuildTool("road");
        return;
      }

      if (
        event.key === "2" &&
        isSeafarers &&
        canPlayerAfford(snap, "ship") &&
        moves.shipEdgeIds.length > 0
      ) {
        playSfx("ui_click");
        setBuildTool("ship");
        return;
      }

      if (event.key === "3" && isSeafarers && moves.movableShipEdgeIds.length > 0) {
        playSfx("ui_click");
        setBuildTool("move_ship");
        return;
      }

      if (
        event.key === "4" &&
        canPlayerAfford(snap, "settlement") &&
        moves.settlementVertexIds.length > 0
      ) {
        playSfx("ui_click");
        setBuildTool("settlement");
        return;
      }

      if (event.key === "5" && canPlayerAfford(snap, "city") && moves.cityVertexIds.length > 0) {
        playSfx("ui_click");
        setBuildTool("city");
        return;
      }

      if (
        event.key === "6" &&
        moves.canBuyDevelopmentCard &&
        matchStore.getState().pendingActionType === null
      ) {
        playSfx("ui_click");
        dispatchMatchAction({ type: "buy_development_card" });
        return;
      }

      if (lower === "t" && (moves.canCreateTradeOffer || moves.canMaritimeTrade)) {
        playSfx("ui_click");
        setOpenPanel("trade");
        return;
      }

      if (lower === "e" && moves.canEndTurn && matchStore.getState().pendingActionType === null) {
        playSfx("ui_click");
        dispatchMatchAction({ type: "end_turn" });
        return;
      }

      if (event.code === "Space" || event.key === " ") {
        if (isInteractiveActivationTarget(event.target)) {
          return;
        }
        if (matchStore.getState().pendingActionType !== null) {
          return;
        }
        if (moves.canRoll) {
          event.preventDefault();
          playSfx("dice_roll");
          dispatchMatchAction({ type: "roll_dice" });
          return;
        }
        if (moves.canEndTurn) {
          event.preventDefault();
          playSfx("ui_click");
          dispatchMatchAction({ type: "end_turn" });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return (
    <div className="hex-hud-root">
      <TopCrestBar snapshot={snapshot} onLeaveMatch={onLeaveMatch} />
      <PlayerMedallions snapshot={snapshot} />
      <EventTicker snapshot={snapshot} />
      <HandAndBuildDock snapshot={snapshot} />
      <TradePopover snapshot={snapshot} />
      <ScenarioDrawer snapshot={snapshot} />
      <BlockingPrompts snapshot={snapshot} />
      <HoverTooltip snapshot={snapshot} />
    </div>
  );
}
