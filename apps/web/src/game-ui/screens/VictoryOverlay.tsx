import { useEffect, useMemo, type JSX } from "react";
import {
  getScenarioVictoryPointsToWin,
  type MatchSnapshot,
  type PlayerView
} from "@hexagonia/shared";
import {
  CheckIcon,
  CityIcon,
  ClothIcon,
  CompassIcon,
  CrownIcon,
  FortressIcon,
  RouteIcon,
  SettlementIcon,
  SwordIcon,
  WonderIcon
} from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import "../styles/screens.css";

export interface VictoryOverlayProps {
  snapshot: MatchSnapshot;
  onReturnToHarbor: () => void;
}

function getPlayerTotalVp(player: PlayerView): number {
  return player.totalVictoryPoints ?? player.publicVictoryPoints + (player.hiddenVictoryPoints ?? 0);
}

export function VictoryOverlay({ snapshot, onReturnToHarbor }: VictoryOverlayProps): JSX.Element {
  const { t } = useI18n();

  useEffect(() => {
    playSfx("victory");
  }, []);

  const scenarioId = snapshot.gameConfig.scenarioId;
  const targetVp = getScenarioVictoryPointsToWin(snapshot.gameConfig);
  const sites = snapshot.board.sites ?? [];

  const sortedPlayers = useMemo(() => {
    return [...snapshot.players].sort((left, right) => {
      if (left.id === snapshot.winnerId) {
        return -1;
      }
      if (right.id === snapshot.winnerId) {
        return 1;
      }
      const vpDiff = getPlayerTotalVp(right) - getPlayerTotalVp(left);
      if (vpDiff !== 0) {
        return vpDiff;
      }
      const buildingDiff =
        right.citiesBuilt * 2 + right.settlementsBuilt - (left.citiesBuilt * 2 + left.settlementsBuilt);
      if (buildingDiff !== 0) {
        return buildingDiff;
      }
      return left.seatIndex - right.seatIndex;
    });
  }, [snapshot.players, snapshot.winnerId]);

  const winner =
    sortedPlayers.find((player) => player.id === snapshot.winnerId) ?? sortedPlayers[0] ?? null;
  const winnerTotalVp = winner ? getPlayerTotalVp(winner) : 0;
  const isViewerWinner = winner !== null && winner.id === snapshot.you;

  const isClothScenario = scenarioId === "seafarers.cloth_for_catan";
  const isWondersScenario = scenarioId === "seafarers.wonders_of_catan";
  const isPirateIslands = scenarioId === "seafarers.pirate_islands";
  const showSpecialVp =
    snapshot.gameConfig.rulesFamily === "seafarers" ||
    snapshot.players.some((player) => (player.specialVictoryPoints ?? 0) > 0);

  const capturedFortressColors = useMemo(() => {
    const colors = new Set<string>();
    for (const site of sites) {
      if (site.type === "fortress" && site.captured && site.fortressColor) {
        colors.add(site.fortressColor);
      }
    }
    return colors;
  }, [sites]);

  const clothDepleted = useMemo(() => {
    if (!isClothScenario) {
      return false;
    }
    const villages = sites.filter((site) => site.type === "village");
    if (villages.length === 0) {
      return false;
    }
    const remainingWithCloth = villages.filter((village) => village.clothSupply > 0).length;
    return remainingWithCloth < 4;
  }, [isClothScenario, sites]);

  const winnerWonderComplete = isWondersScenario && (winner?.wonderProgress ?? 0) >= 4;
  const winnerFortressCaptured =
    isPirateIslands && winner !== null && capturedFortressColors.has(winner.color);

  const victoryReasonText = t(`scenarios.${scenarioId}.victory`);
  const scenarioTitle = t(`scenarios.${scenarioId}.title`);

  return (
    <div className="hex-victory-backdrop" role="dialog" aria-modal="true" aria-label={t("victory.title")}>
      <section className="hex-wood-panel hex-victory-card">
        <header className="hex-victory-hero">
          <div className="hex-victory-crest" aria-hidden="true">
            {winner ? (
              <span
                className="hex-victory-crest-ring"
                style={{ borderColor: `var(--player-${winner.color})` }}
              />
            ) : null}
            <CrownIcon size={32} />
          </div>

          <h1 className="hex-victory-title">{t("victory.title")}</h1>

          {winner ? (
            <p className="hex-victory-banner">
              {t("victory.winnerBanner", {
                player: winner.username,
                points: winnerTotalVp
              })}
            </p>
          ) : null}

          {isViewerWinner ? (
            <span className="hex-pill hex-pill-brass" style={{ color: "var(--ink-primary)", background: "rgba(var(--wada-ocher-rgb), 0.42)" }}>
              {t("victory.youWon")}
            </span>
          ) : null}

          <div className="hex-victory-meta-row">
            <span className="hex-pill hex-pill-parchment">{scenarioTitle}</span>
            <span className="hex-pill hex-pill-parchment hex-num">
              {t("hud.turnNumber", { turn: snapshot.turn })}
            </span>
            <span className="hex-pill hex-pill-parchment">
              {t("codex.victoryGoal")}: {victoryReasonText}
            </span>
            {winnerWonderComplete ? (
              <span className="hex-pill hex-pill-parchment">
                <WonderIcon size={13} />
                <span>{t("wonders.completed")} (4/4)</span>
              </span>
            ) : null}
            {winnerFortressCaptured ? (
              <span className="hex-pill hex-pill-parchment">
                <FortressIcon size={13} />
                <span>{t("prompts.fortress.title")}</span>
              </span>
            ) : null}
            {clothDepleted ? (
              <span className="hex-pill hex-pill-parchment">
                <ClothIcon size={13} />
                <span>{t("victory.stats.cloth")}</span>
              </span>
            ) : null}
          </div>
        </header>

        <div className="hex-section-head">
          <h2 className="hex-section-title">{t("victory.standings")}</h2>
          <span className="hex-pill hex-pill-brass hex-num">
            {targetVp} {t("common.victoryPointsShort")}
          </span>
        </div>

        <div className="hex-victory-table-wrap">
          <table className="hex-victory-table">
            <thead>
              <tr>
                <th>{t("common.player")}</th>
                <th title={t("victory.stats.settlements")}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <SettlementIcon size={14} />
                    <span>{t("victory.stats.settlements")}</span>
                  </span>
                </th>
                <th title={t("victory.stats.cities")}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <CityIcon size={14} />
                    <span>{t("victory.stats.cities")}</span>
                  </span>
                </th>
                <th title={t("hud.longestRoad")}>
                  <RouteIcon size={14} title={t("hud.longestRoad")} />
                </th>
                <th title={t("hud.largestArmy")}>
                  <SwordIcon size={14} title={t("hud.largestArmy")} />
                </th>
                {showSpecialVp ? (
                  <th title={t("common.victoryPoints")}>+{t("common.victoryPointsShort")}</th>
                ) : null}
                {isClothScenario ? (
                  <th title={t("victory.stats.cloth")}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <ClothIcon size={14} />
                      <span>{t("victory.stats.cloth")}</span>
                    </span>
                  </th>
                ) : null}
                {isWondersScenario ? (
                  <th title={t("victory.stats.wonders")}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <WonderIcon size={14} />
                      <span>{t("victory.stats.wonders")}</span>
                    </span>
                  </th>
                ) : null}
                {isPirateIslands ? (
                  <th title={t("prompts.fortress.title")}>
                    <FortressIcon size={14} title={t("prompts.fortress.title")} />
                  </th>
                ) : null}
                <th title={t("devCards.victory_point.short")}>
                  {t("devCards.victory_point.short")}
                </th>
                <th>{t("victory.stats.vp")}</th>
              </tr>
            </thead>
            <tbody>
              {sortedPlayers.map((player) => {
                const isWinnerRow = winner?.id === player.id;
                const isSelf = player.id === snapshot.you;
                const totalVp = getPlayerTotalVp(player);
                const clothCount = player.clothCount ?? 0;
                const clothVp = Math.floor(clothCount / 2);
                const wonderProgress = player.wonderProgress ?? 0;
                const specialVp = player.specialVictoryPoints ?? 0;
                const hiddenVp = player.hiddenVictoryPoints ?? 0;
                const hasFortress = capturedFortressColors.has(player.color);

                return (
                  <tr
                    key={player.id}
                    {...(isWinnerRow ? { className: "is-winner" } : {})}
                  >
                    <td>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                        <span className={`hex-color-dot hex-color-${player.color}`} />
                        {isWinnerRow ? <CrownIcon size={15} /> : null}
                        <span>{player.username}</span>
                        {isSelf ? (
                          <span className="hex-pill hex-pill-parchment">{t("common.you")}</span>
                        ) : null}
                      </div>
                    </td>
                    <td>{player.settlementsBuilt}</td>
                    <td>{player.citiesBuilt}</td>
                    <td>{player.hasLongestRoad ? "+2" : "—"}</td>
                    <td>{player.hasLargestArmy ? "+2" : "—"}</td>
                    {showSpecialVp ? <td>{specialVp > 0 ? `+${specialVp}` : "0"}</td> : null}
                    {isClothScenario ? (
                      <td>
                        +{clothVp} ({clothCount})
                      </td>
                    ) : null}
                    {isWondersScenario ? <td>{wonderProgress}/4</td> : null}
                    {isPirateIslands ? (
                      <td>
                        {hasFortress ? <CheckIcon size={15} /> : "—"}
                      </td>
                    ) : null}
                    <td>{hiddenVp > 0 ? `+${hiddenVp}` : "0"}</td>
                    <td className="hex-victory-total-cell">{totalVp}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="hex-victory-footer">
          <button
            type="button"
            className="hex-btn-brass"
            style={{ minWidth: 240 }}
            onClick={() => {
              playSfx("ui_click");
              onReturnToHarbor();
            }}
          >
            <CompassIcon size={18} />
            <span>{t("victory.backToLobby")}</span>
          </button>
        </footer>
      </section>
    </div>
  );
}
