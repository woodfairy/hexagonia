import { useEffect, useState, type ReactElement } from "react";
import {
  BUILD_COSTS,
  PIRATE_FRAME_TILE_ID,
  RESOURCES,
  createEmptyResourceMap,
  hasResources,
  totalResources,
  type MatchSnapshot,
  type PirateStealType,
  type PortType,
  type Resource,
  type ResourceMap,
  type RouteBuildType,
  type ScenarioSetupStage,
  type TileTerrain
} from "@hexagonia/shared";
import { ResourceBadge } from "../../art/CardArt";
import {
  CheckIcon,
  CloseIcon,
  ClothIcon,
  CompassIcon,
  HarborIcon,
  PirateIcon,
  RoadIcon,
  RobberIcon,
  ShipIcon,
  WarningIcon
} from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import { BIOME_PALETTES, PLAYER_PALETTES } from "../../scene/artSpec";
import {
  clearTransientSelection,
  hudStore,
  setOpenPanel
} from "../../state/hudStore";
import { dispatchMatchAction, matchStore } from "../../state/matchStore";
import { useStore } from "../../state/store";

export interface BlockingPromptsProps {
  snapshot: MatchSnapshot;
}

const SETUP_STAGE_ORDER: readonly ScenarioSetupStage[] = ["tiles", "tokens", "ports", "ready"];

function hexColorNumberToCss(value: number): string {
  return `#${value.toString(16).padStart(6, "0")}`;
}

export function BlockingPrompts({ snapshot }: BlockingPromptsProps): ReactElement {
  const { t, formatError } = useI18n();
  const hud = useStore(hudStore);
  const pendingActionType = useStore(matchStore, (s) => s.pendingActionType);
  const isBusy = pendingActionType !== null;

  const moves = snapshot.allowedMoves;
  const me = snapshot.players.find((p) => p.id === snapshot.you) ?? null;
  const myResources: ResourceMap = me?.resources ?? createEmptyResourceMap();
  const playerById = new Map(snapshot.players.map((p) => [p.id, p]));

  // Local state for Gold picker
  const [goldSelection, setGoldSelection] = useState<Resource[]>([]);
  useEffect(() => {
    setGoldSelection([]);
  }, [moves.goldResourceChoiceCount, moves.goldResourceChoiceSource, snapshot.version]);

  // Local state for 7-Discard picker (do not reset on snapshot.version while other players discard)
  const [discardMap, setDiscardMap] = useState<ResourceMap>(() => createEmptyResourceMap());
  useEffect(() => {
    setDiscardMap(createEmptyResourceMap());
  }, [snapshot.matchId, moves.pendingDiscardCount]);

  // Local state for Steal victim / pirate booty picker
  const [selectedVictimId, setSelectedVictimId] = useState<string | null>(null);
  const [selectedStealType, setSelectedStealType] = useState<PirateStealType>("resource");

  const getAllowedPirateStealTypes = (victimId: string | null): PirateStealType[] => {
    if (!victimId) {
      return [];
    }
    const target = playerById.get(victimId);
    if (!target) {
      return [];
    }
    const types: PirateStealType[] = [];
    if (target.resourceCount > 0) {
      types.push("resource");
    }
    if (
      snapshot.gameConfig.scenarioId === "seafarers.cloth_for_catan" &&
      (target.clothCount ?? 0) > 0
    ) {
      types.push("cloth");
    }
    return types;
  };

  useEffect(() => {
    if (!hud.stealPrompt) {
      setSelectedVictimId(null);
      setSelectedStealType("resource");
      return;
    }
    const firstTargetId = hud.stealPrompt.targetPlayerIds[0] ?? null;
    setSelectedVictimId(firstTargetId);
    if (hud.stealPrompt.occupant === "pirate" && firstTargetId) {
      const target = matchStore
        .getState()
        .snapshot?.players.find((p) => p.id === firstTargetId);
      const isClothScenario =
        matchStore.getState().snapshot?.gameConfig.scenarioId === "seafarers.cloth_for_catan";
      if (target) {
        if (target.resourceCount > 0) {
          setSelectedStealType("resource");
        } else if (isClothScenario && (target.clothCount ?? 0) > 0) {
          setSelectedStealType("cloth");
        } else {
          setSelectedStealType("resource");
        }
        return;
      }
    }
    setSelectedStealType(hud.stealPrompt.pirateStealTypes?.[0] ?? "resource");
  }, [hud.stealPrompt]);

  // Local state for Year of Plenty & Monopoly
  const [yopSelection, setYopSelection] = useState<Resource[]>([]);
  const [monopolyResource, setMonopolyResource] = useState<Resource>("brick");
  useEffect(() => {
    if (hud.openPanel === "dev_year_of_plenty") {
      setYopSelection([]);
    }
  }, [hud.openPanel]);

  // Auto-advance New World brush when current brush pool entry hits 0
  const scenarioSetup = snapshot.scenarioSetup;
  useEffect(() => {
    if (snapshot.phase !== "scenario_setup" || !scenarioSetup) {
      return;
    }
    const currentBrush = hudStore.getState().newWorldBrush;
    let nextTerrain: TileTerrain = currentBrush.terrain;
    let nextToken: number = currentBrush.token;
    let nextPort: PortType = currentBrush.portType;
    let nextMode: "tile" | "token" | "port" = currentBrush.mode;
    let changed = false;

    if (scenarioSetup.stage === "tiles") {
      if (nextMode !== "tile") {
        nextMode = "tile";
        changed = true;
      }
      const currEntry = scenarioSetup.tilePool.find((e) => e.terrain === nextTerrain);
      if (!currEntry || currEntry.remaining <= 0) {
        const avail = scenarioSetup.tilePool.find((e) => e.remaining > 0);
        if (avail && avail.terrain !== nextTerrain) {
          nextTerrain = avail.terrain;
          changed = true;
        }
      }
    } else if (scenarioSetup.stage === "tokens") {
      if (nextMode !== "token") {
        nextMode = "token";
        changed = true;
      }
      const currEntry = scenarioSetup.tokenPool.find((e) => e.token === nextToken);
      if (!currEntry || currEntry.remaining <= 0) {
        const avail = scenarioSetup.tokenPool.find((e) => e.remaining > 0);
        if (avail && avail.token !== nextToken) {
          nextToken = avail.token;
          changed = true;
        }
      }
    } else if (scenarioSetup.stage === "ports") {
      if (nextMode !== "port") {
        nextMode = "port";
        changed = true;
      }
      const currEntry = scenarioSetup.portPool.find((e) => e.portType === nextPort);
      if (!currEntry || currEntry.remaining <= 0) {
        const avail = scenarioSetup.portPool.find((e) => e.remaining > 0);
        if (avail && avail.portType !== nextPort) {
          nextPort = avail.portType;
          changed = true;
        }
      }
    }

    if (changed) {
      hudStore.setState({
        newWorldBrush: {
          mode: nextMode,
          terrain: nextTerrain,
          token: nextToken,
          portType: nextPort
        }
      });
    }
  }, [snapshot.phase, scenarioSetup]);

  // Helper: count chosen instances of a resource in an array
  const countInList = (list: readonly Resource[], res: Resource): number =>
    list.reduce((acc, item) => (item === res ? acc + 1 : acc), 0);

  // ---------------------------------------------------------------------------
  // 1. GOLD / PIRATE-FLEET REWARD PICKER MODAL
  // ---------------------------------------------------------------------------
  const showGoldModal = moves.goldResourceChoiceCount > 0;
  const goldRemaining = Math.max(0, moves.goldResourceChoiceCount - goldSelection.length);

  // ---------------------------------------------------------------------------
  // 2. 7-DISCARD MODAL / WAITING BANNER
  // ---------------------------------------------------------------------------
  const showDiscardModal = !showGoldModal && moves.pendingDiscardCount > 0;
  const discardTotal = totalResources(discardMap);
  const hasOthersDiscarding =
    snapshot.phase === "robber_interrupt" &&
    snapshot.robberDiscardStatus.some((entry) => !entry.done);

  // ---------------------------------------------------------------------------
  // 3. ROBBER / PIRATE INTERRUPT BANNER & STEAL MODAL
  // ---------------------------------------------------------------------------
  const hasRobberMoves = moves.robberMoveOptions.length > 0;
  const hasPirateMoves = moves.pirateMoveOptions.length > 0;
  const canReturnPirateToFrame = moves.pirateMoveOptions.some(
    (opt) => opt.tileId === PIRATE_FRAME_TILE_ID
  );
  const showRobberMoveBanner =
    !showGoldModal &&
    !showDiscardModal &&
    !hasOthersDiscarding &&
    moves.pendingDiscardCount === 0 &&
    (hasRobberMoves || hasPirateMoves);

  const stealPrompt = hud.stealPrompt;
  const showStealModal = !showGoldModal && !showDiscardModal && stealPrompt !== null;

  // ---------------------------------------------------------------------------
  // 4. PIRATE ISLANDS 7-STEAL MODAL
  // ---------------------------------------------------------------------------
  const showPirateSevenStealModal =
    !showGoldModal &&
    !showDiscardModal &&
    !showStealModal &&
    moves.pendingDiscardCount === 0 &&
    moves.pirateStealTargetPlayerIds.length > 0;

  // ---------------------------------------------------------------------------
  // 5. COASTAL ROAD-VS-SHIP RADIAL POPOVER
  // ---------------------------------------------------------------------------
  const coastalPrompt = hud.coastalPrompt;

  const handleCoastalChoice = (routeType: RouteBuildType): void => {
    if (!coastalPrompt) {
      return;
    }
    playSfx("ui_click");
    if (coastalPrompt.mode === "initial") {
      dispatchMatchAction({
        type: "place_initial_road",
        edgeId: coastalPrompt.edgeId,
        routeType
      });
    } else if (coastalPrompt.mode === "free") {
      dispatchMatchAction({
        type: "place_free_road",
        edgeId: coastalPrompt.edgeId,
        routeType
      });
    } else if (routeType === "ship") {
      dispatchMatchAction({ type: "build_ship", edgeId: coastalPrompt.edgeId });
    } else {
      dispatchMatchAction({ type: "build_road", edgeId: coastalPrompt.edgeId });
    }
    clearTransientSelection();
  };

  // ---------------------------------------------------------------------------
  // 6 & 7. ROAD BUILDING & FORGOTTEN TRIBE BANNERS
  // ---------------------------------------------------------------------------
  const isMyRoadBuilding =
    snapshot.currentPlayerId === snapshot.you &&
    snapshot.pendingDevelopmentEffect?.type === "road_building";

  const showRoadBuildingBanner =
    !showGoldModal &&
    !showDiscardModal &&
    !showRobberMoveBanner &&
    !hasOthersDiscarding &&
    isMyRoadBuilding;

  const canFinishRoadBuilding =
    isMyRoadBuilding &&
    (snapshot.pendingDevelopmentEffect?.remainingRoads === 1 ||
      (moves.freeRoadEdgeIds.length === 0 && moves.freeRouteOptions.length === 0));

  const showHarborTokenBanner =
    !showGoldModal &&
    !showDiscardModal &&
    !showRobberMoveBanner &&
    !hasOthersDiscarding &&
    !showRoadBuildingBanner &&
    (moves.placeablePortEdgeIds.length > 0 || moves.placeablePortVertexIds.length > 0);

  // ---------------------------------------------------------------------------
  // 8. YEAR OF PLENTY & MONOPOLY MODALS
  // ---------------------------------------------------------------------------
  const showYopModal =
    !showGoldModal && !showDiscardModal && hud.openPanel === "dev_year_of_plenty";
  const showMonopolyModal =
    !showGoldModal && !showDiscardModal && hud.openPanel === "dev_monopoly";

  // ---------------------------------------------------------------------------
  // 9. NEW WORLD INTERACTIVE WORLD BUILDER PALETTE
  // ---------------------------------------------------------------------------
  const showNewWorldPalette =
    snapshot.phase === "scenario_setup" && scenarioSetup !== null;

  // Compute safe viewport coordinates for coastal popover
  const coastalStyle = (() => {
    if (!coastalPrompt) {
      return undefined;
    }
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const left = Math.max(128, Math.min(vw - 128, coastalPrompt.screenX));
    const top = Math.max(120, Math.min(vh - 40, coastalPrompt.screenY - 12));
    return { left, top };
  })();

  return (
    <>
      {/* TOP NON-BLOCKING TACTICAL BANNERS */}
      {!showDiscardModal && hasOthersDiscarding ? (
        <div className="hex-top-banner hex-surface-parchment" role="status">
          <div className="hex-top-banner-text">
            <span className="hex-top-banner-title">
              <RobberIcon size={16} />
              <span>{t("prompts.discard.waitingForOthers")}</span>
            </span>
          </div>
          <div className="hex-discard-status-row">
            {snapshot.robberDiscardStatus.map((entry) => {
              const p = playerById.get(entry.playerId);
              return (
                <span
                  key={entry.playerId}
                  className={`hex-discard-player-pill${entry.done ? " is-done" : ""}`}
                >
                  {p ? (
                    <span
                      className="hex-color-dot"
                      style={{ backgroundColor: PLAYER_PALETTES[p.color].cssHex }}
                    />
                  ) : null}
                  <span>{p?.username ?? t("common.unknownPlayer")}</span>
                  <span>{entry.done ? t("common.done") : `−${entry.requiredCount}`}</span>
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {showRobberMoveBanner ? (
        <div className="hex-top-banner hex-surface-parchment" role="status">
          <div className="hex-top-banner-text">
            <span className="hex-top-banner-title">
              {hud.robberMoveMode === "pirate" && hasPirateMoves ? (
                <PirateIcon size={17} />
              ) : (
                <RobberIcon size={17} />
              )}
              <span>{t("prompts.robber.title")}</span>
            </span>
            <span className="hex-top-banner-sub">{t("prompts.robber.subtitle")}</span>
          </div>

          {hasRobberMoves && hasPirateMoves ? (
            <div className="hex-toggle-group" role="group" aria-label={t("prompts.robber.choosePiece")}>
              <button
                type="button"
                className={`hex-toggle-pill${hud.robberMoveMode === "robber" ? " is-active" : ""}`}
                onClick={() => {
                  playSfx("ui_click");
                  hudStore.setState({ robberMoveMode: "robber" });
                }}
              >
                <RobberIcon size={14} />
                <span>{t("prompts.robber.moveRobber")}</span>
              </button>
              <button
                type="button"
                className={`hex-toggle-pill${hud.robberMoveMode === "pirate" ? " is-active" : ""}`}
                onClick={() => {
                  playSfx("ui_click");
                  hudStore.setState({ robberMoveMode: "pirate" });
                }}
              >
                <PirateIcon size={14} />
                <span>{t("prompts.robber.movePirate")}</span>
              </button>
            </div>
          ) : null}

          {canReturnPirateToFrame ? (
            <button
              type="button"
              className="hex-btn-parchment"
              style={{ padding: "6px 11px", borderRadius: "var(--radius-pill)", fontSize: 11.5 }}
              disabled={isBusy}
              onClick={() => {
                playSfx("ui_click");
                dispatchMatchAction({ type: "move_pirate", tileId: PIRATE_FRAME_TILE_ID });
                clearTransientSelection();
              }}
            >
              {t("prompts.robber.moveToFrame")}
            </button>
          ) : null}
        </div>
      ) : null}

      {showRoadBuildingBanner && snapshot.pendingDevelopmentEffect ? (
        <div className="hex-top-banner hex-surface-parchment" role="status">
          <div className="hex-top-banner-text">
            <span className="hex-top-banner-title">
              <RoadIcon size={16} />
              <span>
                {t("hud.roadBuildingRemaining", {
                  count: snapshot.pendingDevelopmentEffect.remainingRoads
                })}
              </span>
            </span>
          </div>
          {canFinishRoadBuilding ? (
            <button
              type="button"
              className="hex-btn-brass"
              style={{ padding: "6px 12px", borderRadius: "var(--radius-pill)", fontSize: 12 }}
              disabled={isBusy}
              onClick={() => {
                playSfx("ui_click");
                dispatchMatchAction({ type: "finish_road_building" });
              }}
            >
              {t("actions.finishRoadBuilding")}
            </button>
          ) : null}
        </div>
      ) : null}

      {showHarborTokenBanner ? (
        <div className="hex-top-banner hex-surface-parchment" role="status">
          <div className="hex-top-banner-text">
            <span className="hex-top-banner-title">
              <HarborIcon size={16} />
              <span>{t("prompts.portToken.title")}</span>
            </span>
            <span className="hex-top-banner-sub">{t("prompts.portToken.requiredNotice")}</span>
          </div>
          <div className="hex-newworld-brush-row">
            {(me?.harborTokens ?? []).map((portType, idx) => {
              const isSelected =
                hud.activeTool === "port_token" &&
                (hud.selectedPortTokenType ?? me?.harborTokens?.[0]) === portType;
              return (
                <button
                  key={`${portType}-${idx}`}
                  type="button"
                  className={`hex-brush-btn${isSelected ? " is-selected" : ""}`}
                  onClick={() => {
                    playSfx("ui_click");
                    hudStore.setState({
                      selectedPortTokenType: portType,
                      activeTool: "port_token"
                    });
                  }}
                >
                  <HarborIcon size={13} />
                  <span>{t(`ports.${portType}`)}</span>
                </button>
              );
            })}
            {hud.activeTool !== "port_token" ? (
              <button
                type="button"
                className="hex-btn-brass"
                style={{ padding: "5px 11px", borderRadius: "var(--radius-pill)", fontSize: 11.5 }}
                onClick={() => {
                  playSfx("ui_click");
                  hudStore.setState({
                    activeTool: "port_token",
                    selectedPortTokenType: me?.harborTokens?.[0] ?? null
                  });
                }}
              >
                {t("prompts.portToken.placeOnCoast")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 1. GOLD / PIRATE-FLEET REWARD PICKER MODAL */}
      {showGoldModal ? (
        <div className="hex-modal-backdrop" role="dialog" aria-modal="true" aria-label={t("prompts.gold.title")}>
          <div className="hex-modal-card hex-surface-parchment">
            <header className="hex-sheet-header">
              <h2 className="hex-sheet-title">{t("prompts.gold.title")}</h2>
              <span className="hex-crest-vp-target tabular-nums">
                {t("prompts.gold.remaining", {
                  remaining: goldRemaining,
                  total: moves.goldResourceChoiceCount
                })}
              </span>
            </header>
            <div className="hex-modal-body">
              {moves.goldResourceChoiceSource ? (
                <span className="hex-source-pill">
                  {t(`prompts.gold.sources.${moves.goldResourceChoiceSource}`)}
                </span>
              ) : null}
              <p className="hex-modal-subtitle">
                {t("prompts.gold.subtitle", { count: moves.goldResourceChoiceCount })}
              </p>

              <div className="hex-choice-grid">
                {RESOURCES.map((res) => {
                  const chosenCount = countInList(goldSelection, res);
                  const bankLeft = snapshot.bank[res] - chosenCount;
                  const canAdd = goldRemaining > 0 && bankLeft > 0;
                  return (
                    <button
                      key={res}
                      type="button"
                      className={`hex-choice-card-btn${chosenCount > 0 ? " is-selected" : ""}`}
                      disabled={!canAdd}
                      onClick={() => {
                        playSfx("ui_click");
                        setGoldSelection((prev) => [...prev, res]);
                      }}
                    >
                      <ResourceBadge resource={res} size={32} />
                      <span style={{ fontSize: 11, fontWeight: 700 }}>{t(`resources.${res}`)}</span>
                      <span className="hex-maritime-stock tabular-nums">
                        {bankLeft}
                        {chosenCount > 0 ? ` (+${chosenCount})` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="hex-selected-tray">
                {goldSelection.length > 0 ? (
                  goldSelection.map((res, idx) => (
                    <button
                      key={`${res}-${idx}`}
                      type="button"
                      className="hex-res-qty-pill"
                      onClick={() => {
                        playSfx("ui_click");
                        setGoldSelection((prev) => prev.filter((_, i) => i !== idx));
                      }}
                      title={t("common.cancel")}
                    >
                      <ResourceBadge resource={res} size={18} />
                      <span>{t(`resources.${res}`)}</span>
                      <CloseIcon size={11} />
                    </button>
                  ))
                ) : (
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    {t("prompts.gold.remaining", {
                      remaining: goldRemaining,
                      total: moves.goldResourceChoiceCount
                    })}
                  </span>
                )}
              </div>

              <div className="hex-sheet-footer">
                <button
                  type="button"
                  className="hex-btn-parchment"
                  style={{ padding: "8px 13px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                  disabled={goldSelection.length === 0}
                  onClick={() => {
                    playSfx("ui_click");
                    setGoldSelection([]);
                  }}
                >
                  {t("common.reset")}
                </button>
                <button
                  type="button"
                  className="hex-btn-brass"
                  style={{ padding: "9px 18px", borderRadius: "var(--radius-sm)", fontSize: 13 }}
                  disabled={goldRemaining > 0 || isBusy}
                  onClick={() => {
                    playSfx("gold_gain");
                    dispatchMatchAction({
                      type: "choose_gold_resource",
                      resources: goldSelection
                    });
                  }}
                >
                  {t("prompts.gold.submit")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 2. 7-DISCARD MODAL */}
      {showDiscardModal ? (
        <div className="hex-modal-backdrop" role="dialog" aria-modal="true" aria-label={t("prompts.discard.title")}>
          <div className="hex-modal-card hex-surface-parchment">
            <header className="hex-sheet-header">
              <h2 className="hex-sheet-title">
                <RobberIcon size={18} />
                <span>{t("prompts.discard.title")}</span>
              </h2>
              <span className="hex-crest-vp-target tabular-nums">
                {t("prompts.discard.selectedProgress", {
                  selected: discardTotal,
                  required: moves.pendingDiscardCount
                })}
              </span>
            </header>
            <div className="hex-modal-body">
              <p className="hex-modal-subtitle">
                {t("prompts.discard.subtitle", { count: moves.pendingDiscardCount })}
              </p>

              <div className="hex-stepper-grid">
                {RESOURCES.map((res) => {
                  const qty = discardMap[res];
                  const owned = myResources[res];
                  const canAdd = qty < owned && discardTotal < moves.pendingDiscardCount;
                  return (
                    <div
                      key={res}
                      className={`hex-stepper-card${qty > 0 ? " has-value" : ""}`}
                    >
                      <ResourceBadge resource={res} size={28} title={t(`resources.${res}`)} />
                      <div className="hex-stepper-controls tabular-nums">
                        <button
                          type="button"
                          className="hex-step-btn"
                          disabled={qty <= 0}
                          onClick={() => {
                            playSfx("ui_click");
                            setDiscardMap((prev) => ({ ...prev, [res]: Math.max(0, prev[res] - 1) }));
                          }}
                          aria-label={`- ${t(`resources.${res}`)}`}
                        >
                          −
                        </button>
                        <span className="hex-step-val">{qty}</span>
                        <button
                          type="button"
                          className="hex-step-btn"
                          disabled={!canAdd}
                          onClick={() => {
                            playSfx("ui_click");
                            setDiscardMap((prev) => ({
                              ...prev,
                              [res]: Math.min(owned, prev[res] + 1)
                            }));
                          }}
                          aria-label={`+ ${t(`resources.${res}`)}`}
                        >
                          +
                        </button>
                      </div>
                      <span className="hex-maritime-stock tabular-nums">/ {owned}</span>
                    </div>
                  );
                })}
              </div>

              {snapshot.robberDiscardStatus.length > 1 ? (
                <div className="hex-discard-status-row">
                  {snapshot.robberDiscardStatus.map((entry) => {
                    const p = playerById.get(entry.playerId);
                    return (
                      <span
                        key={entry.playerId}
                        className={`hex-discard-player-pill${entry.done ? " is-done" : ""}`}
                      >
                        {p ? (
                          <span
                            className="hex-color-dot"
                            style={{ backgroundColor: PLAYER_PALETTES[p.color].cssHex }}
                          />
                        ) : null}
                        <span>{p?.username ?? t("common.unknownPlayer")}</span>
                        <span>{entry.done ? t("common.done") : `−${entry.requiredCount}`}</span>
                      </span>
                    );
                  })}
                </div>
              ) : null}

              <div className="hex-sheet-footer">
                <button
                  type="button"
                  className="hex-btn-parchment"
                  style={{ padding: "8px 13px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                  disabled={discardTotal === 0}
                  onClick={() => {
                    playSfx("ui_click");
                    setDiscardMap(createEmptyResourceMap());
                  }}
                >
                  {t("common.reset")}
                </button>
                <button
                  type="button"
                  className="hex-btn-brass"
                  style={{ padding: "9px 18px", borderRadius: "var(--radius-sm)", fontSize: 13 }}
                  disabled={discardTotal !== moves.pendingDiscardCount || isBusy}
                  onClick={() => {
                    playSfx("ui_click");
                    dispatchMatchAction({
                      type: "discard_resources",
                      resources: discardMap
                    });
                  }}
                >
                  {t("prompts.discard.submit")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 3. ROBBER / PIRATE STEAL VICTIM & BOOTY MODAL */}
      {showStealModal && stealPrompt ? (
        <div className="hex-modal-backdrop" role="dialog" aria-modal="true" aria-label={t("prompts.robber.stealFrom")}>
          <div className="hex-modal-card hex-surface-parchment">
            <header className="hex-sheet-header">
              <h2 className="hex-sheet-title">
                {stealPrompt.occupant === "pirate" ? (
                  <PirateIcon size={18} />
                ) : (
                  <RobberIcon size={18} />
                )}
                <span>
                  {stealPrompt.occupant === "pirate"
                    ? t("prompts.pirate.title")
                    : t("prompts.robber.stealFrom")}
                </span>
              </h2>
              <button
                type="button"
                className="hex-sheet-close"
                onClick={() => {
                  playSfx("ui_click");
                  hudStore.setState({ stealPrompt: null });
                }}
                aria-label={t("common.cancel")}
              >
                <CloseIcon size={16} />
              </button>
            </header>

            <div className="hex-modal-body">
              <p className="hex-modal-subtitle">
                {stealPrompt.occupant === "pirate" &&
                (stealPrompt.pirateStealTypes?.length ?? 0) > 1
                  ? t("prompts.pirate.subtitle")
                  : t("prompts.robber.stealPrompt")}
              </p>

              <div className="hex-victim-list">
                {stealPrompt.targetPlayerIds.map((targetId) => {
                  const target = playerById.get(targetId);
                  if (!target) {
                    return null;
                  }
                  const isSelected = selectedVictimId === targetId;
                  return (
                    <button
                      key={targetId}
                      type="button"
                      className={`hex-victim-btn${isSelected ? " is-selected" : ""}`}
                      onClick={() => {
                        playSfx("ui_click");
                        setSelectedVictimId(targetId);
                        if (stealPrompt.occupant === "pirate") {
                          if (selectedStealType === "cloth" && (target.clothCount ?? 0) <= 0) {
                            setSelectedStealType("resource");
                          } else if (
                            selectedStealType === "resource" &&
                            target.resourceCount <= 0 &&
                            (target.clothCount ?? 0) > 0
                          ) {
                            setSelectedStealType("cloth");
                          }
                        }
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 13.5 }}>
                        <span
                          className="hex-color-dot"
                          style={{
                            width: 12,
                            height: 12,
                            backgroundColor: PLAYER_PALETTES[target.color].cssHex
                          }}
                        />
                        <span>{target.username}</span>
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 700, color: "var(--ink-secondary)" }}>
                        <span>{t("prompts.steal.targetCards", { count: target.resourceCount })}</span>
                        {snapshot.gameConfig.scenarioId === "seafarers.cloth_for_catan" ? (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <ClothIcon size={13} />
                            {target.clothCount ?? 0}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(() => {
                const derivedTypes =
                  stealPrompt.occupant === "pirate"
                    ? getAllowedPirateStealTypes(selectedVictimId)
                    : [];
                const effectiveStealType: PirateStealType | undefined =
                  derivedTypes.length === 0
                    ? undefined
                    : derivedTypes.includes(selectedStealType)
                      ? selectedStealType
                      : derivedTypes[0];

                return (
                  <>
                    {stealPrompt.occupant === "pirate" && derivedTypes.length > 1 ? (
                      <div>
                        <div className="hex-section-label">{t("prompts.pirate.chooseStealType")}</div>
                        <div className="hex-toggle-group">
                          {derivedTypes.map((stealType) => (
                            <button
                              key={stealType}
                              type="button"
                              className={`hex-toggle-pill${effectiveStealType === stealType ? " is-active" : ""}`}
                              onClick={() => {
                                playSfx("ui_click");
                                setSelectedStealType(stealType);
                              }}
                            >
                              {stealType === "cloth"
                                ? t("prompts.pirate.stealCloth")
                                : t("prompts.pirate.stealResource")}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className="hex-sheet-footer">
                      <button
                        type="button"
                        className="hex-btn-parchment"
                        style={{ padding: "8px 13px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                        onClick={() => {
                          playSfx("ui_click");
                          hudStore.setState({ stealPrompt: null });
                        }}
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        className="hex-btn-brass"
                        style={{ padding: "9px 18px", borderRadius: "var(--radius-sm)", fontSize: 13 }}
                        disabled={!selectedVictimId || isBusy}
                        onClick={() => {
                          if (!selectedVictimId) {
                            return;
                          }
                          playSfx("robber_move");
                          if (stealPrompt.occupant === "pirate") {
                            dispatchMatchAction({
                              type: "move_pirate",
                              tileId: stealPrompt.tileId,
                              targetPlayerId: selectedVictimId,
                              ...(effectiveStealType ? { stealType: effectiveStealType } : {})
                            });
                          } else {
                            dispatchMatchAction({
                              type: "move_robber",
                              tileId: stealPrompt.tileId,
                              targetPlayerId: selectedVictimId
                            });
                          }
                          clearTransientSelection();
                        }}
                      >
                        {t("prompts.steal.confirm")}
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      ) : null}

      {/* 4. PIRATE ISLANDS 7-STEAL MODAL */}
      {showPirateSevenStealModal ? (
        <div
          className="hex-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t("prompts.pirate.sevenStealTitle")}
        >
          <div className="hex-modal-card hex-surface-parchment">
            <header className="hex-sheet-header">
              <h2 className="hex-sheet-title">
                <PirateIcon size={18} />
                <span>{t("prompts.pirate.sevenStealTitle")}</span>
              </h2>
            </header>
            <div className="hex-modal-body">
              <p className="hex-modal-subtitle">{t("prompts.pirate.sevenStealSubtitle")}</p>
              <div className="hex-victim-list">
                {moves.pirateStealTargetPlayerIds.map((targetId) => {
                  const target = playerById.get(targetId);
                  if (!target) {
                    return null;
                  }
                  return (
                    <button
                      key={targetId}
                      type="button"
                      className="hex-victim-btn"
                      disabled={isBusy}
                      onClick={() => {
                        playSfx("robber_move");
                        dispatchMatchAction({
                          type: "steal_on_seven",
                          targetPlayerId: targetId
                        });
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 13.5 }}>
                        <span
                          className="hex-color-dot"
                          style={{
                            width: 12,
                            height: 12,
                            backgroundColor: PLAYER_PALETTES[target.color].cssHex
                          }}
                        />
                        <span>{target.username}</span>
                      </span>
                      <span className="hex-btn-brass" style={{ padding: "5px 11px", borderRadius: "var(--radius-xs)", fontSize: 11.5 }}>
                        {t("prompts.steal.confirm")} ({target.resourceCount})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 5. COASTAL ROAD-VS-SHIP RADIAL POPOVER */}
      {coastalPrompt && coastalStyle ? (
        <div
          className="hex-coastal-popover hex-surface-wood"
          style={coastalStyle}
          role="dialog"
          aria-label={t("prompts.coastal.title")}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8
            }}
          >
            <span
              style={{
                fontFamily: "var(--font-display)",
                fontSize: 12.5,
                fontWeight: 700,
                color: "var(--brass-bright)"
              }}
            >
              {t("prompts.coastal.title")}
            </span>
            <button
              type="button"
              className="hex-sheet-close"
              style={{ width: 24, height: 24 }}
              onClick={() => {
                playSfx("ui_click");
                hudStore.setState({ coastalPrompt: null });
              }}
              aria-label={t("common.cancel")}
            >
              <CloseIcon size={13} />
            </button>
          </div>
          <div className="hex-coastal-actions">
            <button
              type="button"
              className="hex-coastal-choice-btn hex-btn-brass"
              disabled={
                isBusy ||
                (coastalPrompt.mode === "build" && !hasResources(myResources, BUILD_COSTS.road))
              }
              onClick={() => handleCoastalChoice("road")}
            >
              <RoadIcon size={20} />
              <span>{t("prompts.coastal.buildRoad")}</span>
            </button>
            <button
              type="button"
              className="hex-coastal-choice-btn hex-btn-brass"
              disabled={
                isBusy ||
                (coastalPrompt.mode === "build" && !hasResources(myResources, BUILD_COSTS.ship))
              }
              onClick={() => handleCoastalChoice("ship")}
            >
              <ShipIcon size={20} />
              <span>{t("prompts.coastal.buildShip")}</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* 8A. YEAR OF PLENTY MODAL */}
      {showYopModal ? (
        <div
          className="hex-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t("prompts.yearOfPlenty.title")}
        >
          <div className="hex-modal-card hex-surface-parchment">
            <header className="hex-sheet-header">
              <h2 className="hex-sheet-title">{t("prompts.yearOfPlenty.title")}</h2>
              <button
                type="button"
                className="hex-sheet-close"
                onClick={() => {
                  playSfx("ui_click");
                  setOpenPanel("none");
                }}
                aria-label={t("common.cancel")}
              >
                <CloseIcon size={16} />
              </button>
            </header>
            <div className="hex-modal-body">
              <p className="hex-modal-subtitle">{t("prompts.yearOfPlenty.subtitle")}</p>
              <div className="hex-choice-grid">
                {RESOURCES.map((res) => {
                  const picked = countInList(yopSelection, res);
                  const bankLeft = snapshot.bank[res] - picked;
                  const canAdd = yopSelection.length < 2 && bankLeft > 0;
                  return (
                    <button
                      key={res}
                      type="button"
                      className={`hex-choice-card-btn${picked > 0 ? " is-selected" : ""}`}
                      disabled={!canAdd}
                      onClick={() => {
                        playSfx("ui_click");
                        setYopSelection((prev) => [...prev, res]);
                      }}
                    >
                      <ResourceBadge resource={res} size={32} />
                      <span style={{ fontSize: 11, fontWeight: 700 }}>{t(`resources.${res}`)}</span>
                      <span className="hex-maritime-stock tabular-nums">
                        {bankLeft}
                        {picked > 0 ? ` (+${picked})` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="hex-selected-tray">
                {yopSelection.length > 0 ? (
                  yopSelection.map((res, idx) => (
                    <button
                      key={`${res}-${idx}`}
                      type="button"
                      className="hex-res-qty-pill"
                      onClick={() => {
                        playSfx("ui_click");
                        setYopSelection((prev) => prev.filter((_, i) => i !== idx));
                      }}
                    >
                      <ResourceBadge resource={res} size={18} />
                      <span>{t(`resources.${res}`)}</span>
                      <CloseIcon size={11} />
                    </button>
                  ))
                ) : (
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    {t("prompts.yearOfPlenty.pickTwo", { selected: yopSelection.length })}
                  </span>
                )}
              </div>

              <div className="hex-sheet-footer">
                <button
                  type="button"
                  className="hex-btn-parchment"
                  style={{ padding: "8px 13px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                  onClick={() => {
                    playSfx("ui_click");
                    setOpenPanel("none");
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className="hex-btn-brass"
                  style={{ padding: "9px 18px", borderRadius: "var(--radius-sm)", fontSize: 13 }}
                  disabled={yopSelection.length !== 2 || isBusy}
                  onClick={() => {
                    const r0 = yopSelection[0];
                    const r1 = yopSelection[1];
                    if (!r0 || !r1) {
                      return;
                    }
                    playSfx("gold_gain");
                    dispatchMatchAction({
                      type: "play_year_of_plenty",
                      resources: [r0, r1]
                    });
                    setOpenPanel("none");
                  }}
                >
                  {t("prompts.yearOfPlenty.confirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 8B. MONOPOLY MODAL */}
      {showMonopolyModal ? (
        <div
          className="hex-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t("prompts.monopoly.title")}
        >
          <div className="hex-modal-card hex-surface-parchment">
            <header className="hex-sheet-header">
              <h2 className="hex-sheet-title">{t("prompts.monopoly.title")}</h2>
              <button
                type="button"
                className="hex-sheet-close"
                onClick={() => {
                  playSfx("ui_click");
                  setOpenPanel("none");
                }}
                aria-label={t("common.cancel")}
              >
                <CloseIcon size={16} />
              </button>
            </header>
            <div className="hex-modal-body">
              <p className="hex-modal-subtitle">{t("prompts.monopoly.subtitle")}</p>
              <div className="hex-choice-grid">
                {RESOURCES.map((res) => (
                  <button
                    key={res}
                    type="button"
                    className={`hex-choice-card-btn${monopolyResource === res ? " is-selected" : ""}`}
                    onClick={() => {
                      playSfx("ui_click");
                      setMonopolyResource(res);
                    }}
                  >
                    <ResourceBadge resource={res} size={34} />
                    <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                      {t(`resources.${res}`)}
                    </span>
                  </button>
                ))}
              </div>
              <div className="hex-sheet-footer">
                <button
                  type="button"
                  className="hex-btn-parchment"
                  style={{ padding: "8px 13px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                  onClick={() => {
                    playSfx("ui_click");
                    setOpenPanel("none");
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className="hex-btn-brass"
                  style={{ padding: "9px 18px", borderRadius: "var(--radius-sm)", fontSize: 13 }}
                  disabled={isBusy}
                  onClick={() => {
                    playSfx("gold_gain");
                    dispatchMatchAction({
                      type: "play_monopoly",
                      resource: monopolyResource
                    });
                    setOpenPanel("none");
                  }}
                >
                  {t("prompts.monopoly.confirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 9. NEW WORLD INTERACTIVE WORLD BUILDER PALETTE */}
      {showNewWorldPalette && scenarioSetup ? (
        <section
          className="hex-newworld-palette hex-surface-parchment"
          role="region"
          aria-label={t("prompts.newWorld.title")}
        >
          <header className="hex-sheet-header">
            <h2 className="hex-sheet-title">
              <CompassIcon size={18} />
              <span>{t("prompts.newWorld.title")}</span>
            </h2>
            <span className="hex-crest-vp-target tabular-nums">
              {t("prompts.newWorld.playersReady", {
                ready: scenarioSetup.players.filter((p) => p.ready).length,
                total: scenarioSetup.players.length
              })}
            </span>
          </header>

          <div className="hex-newworld-stages">
            {SETUP_STAGE_ORDER.map((stage, idx) => {
              const currentIdx = SETUP_STAGE_ORDER.indexOf(scenarioSetup.stage);
              const isCurrent = stage === scenarioSetup.stage;
              const isDone = idx < currentIdx;
              return (
                <div
                  key={stage}
                  className={`hex-newworld-stage-pill${isCurrent ? " is-current" : ""}${isDone ? " is-done" : ""}`}
                >
                  {t(`prompts.newWorld.stages.${stage}`)}
                </div>
              );
            })}
          </div>

          <div className="hex-sheet-body" style={{ gap: 9 }}>
            {scenarioSetup.validationErrorCode ? (
              <div className="hex-newworld-error">
                <WarningIcon size={15} />
                <span>{formatError({ errorCode: scenarioSetup.validationErrorCode })}</span>
              </div>
            ) : null}

            {/* Stage 1: Tile Pool Brushes */}
            {scenarioSetup.stage === "tiles" ? (
              <div>
                <div className="hex-section-label">{t("prompts.newWorld.paletteTiles")}</div>
                <div className="hex-newworld-brush-row">
                  {scenarioSetup.tilePool.map((entry) => {
                    const isSelected = hud.newWorldBrush.terrain === entry.terrain;
                    const swatchColor = hexColorNumberToCss(BIOME_PALETTES[entry.terrain].baseTop);
                    return (
                      <button
                        key={entry.terrain}
                        type="button"
                        className={`hex-brush-btn tabular-nums${isSelected ? " is-selected" : ""}`}
                        disabled={entry.remaining <= 0 || !scenarioSetup.canEdit}
                        onClick={() => {
                          playSfx("ui_click");
                          hudStore.setState((prev) => ({
                            ...prev,
                            newWorldBrush: {
                              ...prev.newWorldBrush,
                              mode: "tile",
                              terrain: entry.terrain
                            }
                          }));
                        }}
                      >
                        <span
                          className="hex-terrain-swatch"
                          style={{ backgroundColor: swatchColor }}
                        />
                        <span>{t(`resources.${entry.terrain}`)}</span>
                        <strong>×{entry.remaining}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Stage 2: Number Token Pool Brushes */}
            {scenarioSetup.stage === "tokens" ? (
              <div>
                <div className="hex-section-label">{t("prompts.newWorld.paletteTokens")}</div>
                <div className="hex-newworld-brush-row">
                  {[...scenarioSetup.tokenPool]
                    .sort((a, b) => a.token - b.token)
                    .map((entry) => {
                      const isSelected = hud.newWorldBrush.token === entry.token;
                      const isRed = entry.token === 6 || entry.token === 8;
                      return (
                        <button
                          key={entry.token}
                          type="button"
                          className={`hex-brush-btn tabular-nums${isSelected ? " is-selected" : ""}`}
                          disabled={entry.remaining <= 0 || !scenarioSetup.canEdit}
                          onClick={() => {
                            playSfx("ui_click");
                            hudStore.setState((prev) => ({
                              ...prev,
                              newWorldBrush: {
                                ...prev.newWorldBrush,
                                mode: "token",
                                token: entry.token
                              }
                            }));
                          }}
                        >
                          <span
                            style={{
                              fontWeight: 900,
                              color: isSelected
                                ? "var(--brass-bright)"
                                : isRed
                                  ? "var(--status-danger)"
                                  : "inherit"
                            }}
                          >
                            {entry.token}
                          </span>
                          <span>×{entry.remaining}</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            ) : null}

            {/* Stage 3: Harbor Pool Brushes */}
            {scenarioSetup.stage === "ports" ? (
              <div>
                <div className="hex-section-label">{t("prompts.newWorld.palettePorts")}</div>
                <div className="hex-newworld-brush-row">
                  {scenarioSetup.portPool.map((entry) => {
                    const isSelected = hud.newWorldBrush.portType === entry.portType;
                    return (
                      <button
                        key={entry.portType}
                        type="button"
                        className={`hex-brush-btn tabular-nums${isSelected ? " is-selected" : ""}`}
                        disabled={entry.remaining <= 0 || !scenarioSetup.canEdit}
                        onClick={() => {
                          playSfx("ui_click");
                          hudStore.setState((prev) => ({
                            ...prev,
                            newWorldBrush: {
                              ...prev.newWorldBrush,
                              mode: "port",
                              portType: entry.portType
                            }
                          }));
                        }}
                      >
                        <HarborIcon size={13} />
                        <span>{t(`ports.${entry.portType}`)}</span>
                        <strong>×{entry.remaining}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Stage 4: Ready & Player Readiness Checkmarks */}
            <div className="hex-sheet-footer" style={{ flexWrap: "wrap" }}>
              <div className="hex-discard-status-row">
                {scenarioSetup.players.map((entry) => {
                  const p = playerById.get(entry.playerId);
                  return (
                    <span
                      key={entry.playerId}
                      className={`hex-discard-player-pill${entry.ready ? " is-done" : ""}`}
                    >
                      {p ? (
                        <span
                          className="hex-color-dot"
                          style={{ backgroundColor: PLAYER_PALETTES[p.color].cssHex }}
                        />
                      ) : null}
                      <span>{p?.username ?? t("common.unknownPlayer")}</span>
                      {entry.ready ? <CheckIcon size={12} /> : null}
                    </span>
                  );
                })}
              </div>

              <button
                type="button"
                className={scenarioSetup.isReady ? "hex-btn-parchment" : "hex-btn-brass"}
                style={{ padding: "8px 16px", borderRadius: "var(--radius-sm)", fontSize: 12.5 }}
                disabled={
                  isBusy ||
                  (!scenarioSetup.isReady &&
                    (scenarioSetup.stage !== "ready" || scenarioSetup.validationErrorCode !== null))
                }
                onClick={() => {
                  playSfx("ui_click");
                  dispatchMatchAction({
                    type: "scenario_setup_set_ready",
                    ready: !scenarioSetup.isReady
                  });
                }}
              >
                {scenarioSetup.isReady
                  ? t("prompts.newWorld.unreadyButton")
                  : t("prompts.newWorld.readyButton")}
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
