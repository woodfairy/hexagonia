import type { CSSProperties, ReactElement } from "react";
import {
  BUILD_COSTS,
  DEVELOPMENT_CARD_TYPES,
  RESOURCES,
  hasResources,
  totalResources,
  type BuildCostKey,
  type DevelopmentCardType,
  type MatchSnapshot,
  type Resource
} from "@hexagonia/shared";
import { DevCardArt, ResourceCardArt } from "../../art/CardArt";
import {
  CheckIcon,
  CityIcon,
  CloseIcon,
  CompassIcon,
  DevCardIcon,
  DiceIcon,
  FortressIcon,
  HarborIcon,
  RoadIcon,
  SettlementIcon,
  ShipIcon,
  TradeIcon
} from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import { PLAYER_PALETTES } from "../../scene/artSpec";
import {
  clearTransientSelection,
  hudStore,
  setBuildTool,
  setOpenPanel
} from "../../state/hudStore";
import { dispatchMatchAction, matchStore } from "../../state/matchStore";
import { settingsStore } from "../../state/settingsStore";
import { useStore } from "../../state/store";

export interface HandAndBuildDockProps {
  snapshot: MatchSnapshot;
}

type FanCardStyle = CSSProperties & {
  "--fan-rot": string;
  "--fan-y": string;
};

const RESOURCE_PIP_VAR: Record<Resource, string> = {
  brick: "var(--res-brick)",
  lumber: "var(--res-lumber)",
  wool: "var(--res-wool)",
  grain: "var(--res-grain)",
  ore: "var(--res-ore)"
};

function CostPips({ costKey }: { costKey: BuildCostKey }): ReactElement {
  const cost = BUILD_COSTS[costKey];
  const pips: Resource[] = [];
  for (const res of RESOURCES) {
    const qty = cost[res] ?? 0;
    for (let i = 0; i < qty; i += 1) {
      pips.push(res);
    }
  }
  return (
    <span className="hex-cost-pips" aria-hidden="true">
      {pips.map((res, idx) => (
        <span
          key={`${costKey}-${res}-${idx}`}
          className="hex-cost-pip"
          style={{ backgroundColor: RESOURCE_PIP_VAR[res] }}
        />
      ))}
    </span>
  );
}

interface GroupedDevStack {
  type: DevelopmentCardType;
  count: number;
  playableCount: number;
  blockedReason: "fresh" | "turn_limit" | "no_road_target" | "passive" | "scenario" | null;
}

export function HandAndBuildDock({ snapshot }: HandAndBuildDockProps): ReactElement | null {
  const { t } = useI18n();
  const activeTool = useStore(hudStore, (s) => s.activeTool);
  const selectedShipEdgeId = useStore(hudStore, (s) => s.selectedShipEdgeId);
  const openPanel = useStore(hudStore, (s) => s.openPanel);
  const showHotkeys = useStore(settingsStore, (s) => s.showHotkeys);
  const pendingActionType = useStore(matchStore, (s) => s.pendingActionType);

  if (snapshot.phase === "scenario_setup" || snapshot.phase === "room") {
    return null;
  }

  const me = snapshot.players.find((p) => p.id === snapshot.you) ?? null;
  const currentPlayer = snapshot.players.find((p) => p.id === snapshot.currentPlayerId) ?? null;
  const isSeafarers = snapshot.gameConfig.rulesFamily === "seafarers";
  const moves = snapshot.allowedMoves;

  // Build fanned resource hand
  const myResources = me?.resources;
  const totalCardCount = myResources ? totalResources(myResources) : 0;
  const useGroupedHand = totalCardCount > 10;

  const resourceCards: Array<{ key: string; resource: Resource; count?: number }> = [];
  if (myResources) {
    if (useGroupedHand) {
      for (const res of RESOURCES) {
        const qty = myResources[res];
        if (qty > 0) {
          resourceCards.push({ key: `group-${res}`, resource: res, count: qty });
        }
      }
    } else {
      for (const res of RESOURCES) {
        const qty = myResources[res];
        for (let i = 0; i < qty; i += 1) {
          resourceCards.push({ key: `${res}-${i}`, resource: res });
        }
      }
    }
  }

  // Group development cards cleanly by type
  const devStacks: GroupedDevStack[] = [];
  const myDevCards = me?.developmentCards ?? [];
  for (const cardType of DEVELOPMENT_CARD_TYPES) {
    const matching = myDevCards.filter((card) => card.type === cardType);
    if (matching.length === 0) {
      continue;
    }
    const playableCount = matching.filter((card) => card.playable).length;
    const firstBlocked = matching.find((card) => !card.playable)?.blockedReason ?? null;
    devStacks.push({
      type: cardType,
      count: matching.length,
      playableCount,
      blockedReason: playableCount > 0 ? null : firstBlocked
    });
  }

  const handlePlayDevCard = (cardType: DevelopmentCardType): void => {
    playSfx("ui_click");
    switch (cardType) {
      case "knight":
        dispatchMatchAction({ type: "play_knight" });
        return;
      case "road_building":
        dispatchMatchAction({ type: "play_road_building" });
        return;
      case "year_of_plenty":
        setOpenPanel("dev_year_of_plenty");
        return;
      case "monopoly":
        setOpenPanel("dev_monopoly");
        return;
      case "victory_point":
        return;
    }
  };

  const canAffordRoad = myResources ? hasResources(myResources, BUILD_COSTS.road) : false;
  const canAffordShip = myResources ? hasResources(myResources, BUILD_COSTS.ship) : false;
  const canAffordSettlement = myResources ? hasResources(myResources, BUILD_COSTS.settlement) : false;
  const canAffordCity = myResources ? hasResources(myResources, BUILD_COSTS.city) : false;

  const canRoad = canAffordRoad && moves.roadEdgeIds.length > 0;
  const canShip = isSeafarers && canAffordShip && moves.shipEdgeIds.length > 0;
  const canMoveShip = isSeafarers && moves.movableShipEdgeIds.length > 0;
  const canSettlement = canAffordSettlement && moves.settlementVertexIds.length > 0;
  const canCity = canAffordCity && moves.cityVertexIds.length > 0;
  const canBuyDev = moves.canBuyDevelopmentCard;
  const canTrade = moves.canCreateTradeOffer || moves.canMaritimeTrade;
  const canPlacePort =
    moves.placeablePortEdgeIds.length > 0 || moves.placeablePortVertexIds.length > 0;
  const canAttackFortress = moves.fortressVertexIds.length > 0;

  const dice = snapshot.dice;
  const diceTotal = dice ? dice[0] + dice[1] : null;
  const isActionBusy = pendingActionType !== null;

  return (
    <>
      {/* Bottom-Center Fanned Hand + Dev Stack + 1-Click Build Dock */}
      <div className="hex-bottom-center">
        <div className="hex-hand-shelf" aria-label={t("hud.hand")}>
          {resourceCards.length > 0 ? (
            <div className="hex-resource-fan">
              {resourceCards.map((item, idx) => {
                const count = resourceCards.length;
                const centerOffset = count > 1 ? idx - (count - 1) / 2 : 0;
                const maxAngle = useGroupedHand ? 7 : 12;
                const rotDeg =
                  count > 1 ? (centerOffset / Math.max(1, (count - 1) / 2)) * maxAngle : 0;
                const liftY = Math.abs(centerOffset) * (useGroupedHand ? 1.8 : 1.4);
                const fanStyle: FanCardStyle = {
                  "--fan-rot": `${rotDeg.toFixed(1)}deg`,
                  "--fan-y": `${liftY.toFixed(1)}px`
                };
                return (
                  <div
                    key={item.key}
                    className={`hex-fan-card${useGroupedHand ? " is-grouped" : ""}`}
                    style={fanStyle}
                    title={
                      item.count !== undefined
                        ? `${t(`resources.${item.resource}`)} ×${item.count}`
                        : t(`resources.${item.resource}`)
                    }
                  >
                    <ResourceCardArt
                      resource={item.resource}
                      label={t(`resources.${item.resource}`)}
                      size="sm"
                      {...(item.count !== undefined ? { count: item.count } : {})}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="hex-hand-empty hex-surface-wood">{t("common.empty")}</div>
          )}

          {devStacks.length > 0 ? (
            <div className="hex-dev-fan" aria-label={t("devCards.title")}>
              {devStacks.map((stack) => {
                const isPlayable = stack.playableCount > 0 && stack.type !== "victory_point";
                const tooltip = isPlayable
                  ? `${t(`devCards.${stack.type}.title`)} — ${t(`devCards.${stack.type}.description`)}`
                  : stack.blockedReason
                    ? `${t(`devCards.${stack.type}.title`)}: ${t(`devCards.blocked.${stack.blockedReason}`)}`
                    : t(`devCards.${stack.type}.title`);

                return (
                  <button
                    key={stack.type}
                    type="button"
                    className={`hex-dev-card-btn${isPlayable ? " is-playable" : ""}`}
                    disabled={!isPlayable || isActionBusy}
                    onClick={() => handlePlayDevCard(stack.type)}
                    title={tooltip}
                    aria-label={tooltip}
                  >
                    <DevCardArt
                      cardType={stack.type}
                      label={t(`devCards.${stack.type}.short`)}
                      size="sm"
                      playable={isPlayable}
                    />
                    {stack.count > 1 ? (
                      <span className="hex-dev-card-count tabular-nums">×{stack.count}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Carved Walnut & Brass 1-Click Build Dock */}
        <div className="hex-build-dock hex-surface-wood" role="toolbar" aria-label={t("hud.hand")}>
          <button
            type="button"
            className={`hex-dock-btn${activeTool === "road" ? " is-active" : ""}`}
            disabled={!canRoad}
            onClick={() => {
              playSfx("ui_click");
              setBuildTool("road");
            }}
            title={t("actions.buildRoad")}
            aria-pressed={activeTool === "road"}
          >
            {showHotkeys ? <span className="hex-hotkey-badge">1</span> : null}
            <RoadIcon size={18} />
            <span className="hex-dock-btn-label">{t("actions.buildRoad")}</span>
            <CostPips costKey="road" />
          </button>

          {isSeafarers ? (
            <button
              type="button"
              className={`hex-dock-btn${activeTool === "ship" ? " is-active" : ""}`}
              disabled={!canShip}
              onClick={() => {
                playSfx("ui_click");
                setBuildTool("ship");
              }}
              title={t("actions.buildShip")}
              aria-pressed={activeTool === "ship"}
            >
              {showHotkeys ? <span className="hex-hotkey-badge">2</span> : null}
              <ShipIcon size={18} />
              <span className="hex-dock-btn-label">{t("actions.buildShip")}</span>
              <CostPips costKey="ship" />
            </button>
          ) : null}

          {isSeafarers ? (
            <button
              type="button"
              className={`hex-dock-btn${activeTool === "move_ship" ? " is-active" : ""}`}
              disabled={!canMoveShip}
              onClick={() => {
                playSfx("ui_click");
                setBuildTool("move_ship");
              }}
              title={
                selectedShipEdgeId
                  ? `${t("actions.moveShip")} — ${t("actions.selectTarget")}`
                  : t("actions.moveShip")
              }
              aria-pressed={activeTool === "move_ship"}
            >
              {showHotkeys ? <span className="hex-hotkey-badge">3</span> : null}
              <CompassIcon size={18} />
              <span className="hex-dock-btn-label">{t("actions.moveShip")}</span>
            </button>
          ) : null}

          <button
            type="button"
            className={`hex-dock-btn${activeTool === "settlement" ? " is-active" : ""}`}
            disabled={!canSettlement}
            onClick={() => {
              playSfx("ui_click");
              setBuildTool("settlement");
            }}
            title={t("actions.buildSettlement")}
            aria-pressed={activeTool === "settlement"}
          >
            {showHotkeys ? <span className="hex-hotkey-badge">4</span> : null}
            <SettlementIcon size={18} />
            <span className="hex-dock-btn-label">{t("actions.buildSettlement")}</span>
            <CostPips costKey="settlement" />
          </button>

          <button
            type="button"
            className={`hex-dock-btn${activeTool === "city" ? " is-active" : ""}`}
            disabled={!canCity}
            onClick={() => {
              playSfx("ui_click");
              setBuildTool("city");
            }}
            title={t("actions.buildCity")}
            aria-pressed={activeTool === "city"}
          >
            {showHotkeys ? <span className="hex-hotkey-badge">5</span> : null}
            <CityIcon size={18} />
            <span className="hex-dock-btn-label">{t("actions.buildCity")}</span>
            <CostPips costKey="city" />
          </button>

          <button
            type="button"
            className="hex-dock-btn"
            disabled={!canBuyDev || isActionBusy}
            onClick={() => {
              playSfx("ui_click");
              dispatchMatchAction({ type: "buy_development_card" });
            }}
            title={t("devCards.buy")}
          >
            {showHotkeys ? <span className="hex-hotkey-badge">6</span> : null}
            <DevCardIcon size={18} />
            <span className="hex-dock-btn-label">{t("actions.buyDevCard")}</span>
            <CostPips costKey="development" />
          </button>

          <span className="hex-dock-divider" aria-hidden="true" />

          <button
            type="button"
            className={`hex-dock-btn${openPanel === "trade" ? " is-active" : ""}`}
            disabled={!canTrade && openPanel !== "trade"}
            onClick={() => {
              playSfx("ui_click");
              setOpenPanel("trade");
            }}
            title={t("actions.trade")}
            aria-pressed={openPanel === "trade"}
          >
            {showHotkeys ? <span className="hex-hotkey-badge">T</span> : null}
            <TradeIcon size={18} />
            <span className="hex-dock-btn-label">{t("actions.trade")}</span>
          </button>

          {canPlacePort ? (
            <button
              type="button"
              className={`hex-dock-btn is-contextual${activeTool === "port_token" ? " is-active" : ""}`}
              onClick={() => {
                playSfx("ui_click");
                setBuildTool("port_token");
              }}
              title={t("actions.placePortToken")}
              aria-pressed={activeTool === "port_token"}
            >
              <HarborIcon size={18} />
              <span className="hex-dock-btn-label">{t("actions.placePortToken")}</span>
            </button>
          ) : null}

          {canAttackFortress ? (
            <button
              type="button"
              className={`hex-dock-btn is-contextual${activeTool === "fortress" ? " is-active" : ""}`}
              onClick={() => {
                playSfx("ui_click");
                setBuildTool("fortress");
              }}
              title={t("actions.attackFortress")}
              aria-pressed={activeTool === "fortress"}
            >
              <FortressIcon size={18} />
              <span className="hex-dock-btn-label">{t("actions.attackFortress")}</span>
            </button>
          ) : null}

          {activeTool !== "none" ? (
            <button
              type="button"
              className="hex-dock-cancel-btn"
              onClick={() => {
                playSfx("ui_click");
                clearTransientSelection();
              }}
              title={t("actions.cancelMode")}
              aria-label={t("actions.cancelMode")}
            >
              <CloseIcon size={16} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Bottom-Right Burnished-Brass Primary Action Medallion + Rolled Dice Badge */}
      <div className="hex-action-medallion-wrap">
        {dice && diceTotal !== null ? (
          <div
            className="hex-dice-pill hex-surface-wood tabular-nums"
            title={t("hud.diceResult", { total: diceTotal })}
            aria-label={t("hud.diceResult", { total: diceTotal })}
          >
            <span className={`hex-die-face${diceTotal === 7 ? " is-seven" : ""}`}>{dice[0]}</span>
            <span className={`hex-die-face${diceTotal === 7 ? " is-seven" : ""}`}>{dice[1]}</span>
            <span className="hex-dice-sum">{diceTotal}</span>
          </div>
        ) : null}

        {moves.canRoll ? (
          <button
            type="button"
            className="hex-primary-medallion is-roll"
            disabled={isActionBusy}
            onClick={() => {
              playSfx("dice_roll");
              dispatchMatchAction({ type: "roll_dice" });
            }}
            aria-label={t("actions.rollDice")}
          >
            <DiceIcon size={26} />
            <span className="hex-medallion-label">{t("actions.rollDice")}</span>
            {showHotkeys ? <span className="hex-medallion-key">Space</span> : null}
          </button>
        ) : moves.canEndTurn ? (
          <button
            type="button"
            className="hex-primary-medallion is-end-turn"
            disabled={isActionBusy}
            onClick={() => {
              playSfx("ui_click");
              dispatchMatchAction({ type: "end_turn" });
            }}
            aria-label={t("actions.endTurn")}
          >
            <CheckIcon size={24} />
            <span className="hex-medallion-label">{t("actions.endTurn")}</span>
            {showHotkeys ? <span className="hex-medallion-key">Space</span> : null}
          </button>
        ) : (
          <div className="hex-primary-medallion is-waiting" role="status">
            {currentPlayer ? (
              <span
                className="hex-color-dot"
                style={{
                  width: 14,
                  height: 14,
                  backgroundColor: PLAYER_PALETTES[currentPlayer.color].cssHex
                }}
              />
            ) : null}
            <span className="hex-medallion-label">{t(`phases.${snapshot.phase}.title`)}</span>
            {currentPlayer ? (
              <span className="hex-medallion-sub" title={currentPlayer.username}>
                {currentPlayer.username}
              </span>
            ) : null}
          </div>
        )}
      </div>
    </>
  );
}
