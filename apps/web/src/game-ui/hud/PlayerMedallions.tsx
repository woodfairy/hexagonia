import { memo, useEffect, useState, type ReactElement } from "react";
import type { MatchSnapshot, PirateFortressSiteView } from "@hexagonia/shared";
import {
  ClothIcon,
  CompassIcon,
  CrownIcon,
  DevCardIcon,
  FortressIcon,
  HarborIcon,
  RouteIcon,
  SwordIcon,
  WarshipIcon,
  WonderIcon
} from "../../art/PieceIcons";
import { useI18n } from "../../i18n";
import { PLAYER_PALETTES } from "../../scene/artSpec";
import { matchStore } from "../../state/matchStore";
import { useStore } from "../../state/store";

export interface PlayerMedallionsProps {
  snapshot: MatchSnapshot;
}

export const PlayerMedallions = memo(function PlayerMedallions({ snapshot }: PlayerMedallionsProps): ReactElement {
  const { t } = useI18n();
  const onlineUserIds = useStore(matchStore, (s) => s.onlineUserIds);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const hasCountdown = snapshot.players.some(
    (player) => !player.connected && player.disconnectDeadlineAt !== null
  );

  useEffect(() => {
    if (!hasCountdown) {
      return;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasCountdown]);

  const scenarioId = snapshot.gameConfig.scenarioId;
  const isSpecialTurnPhase =
    snapshot.phase === "paired_player_action" || snapshot.phase === "special_build";

  const fortressesByColor = new Map<string, PirateFortressSiteView>();
  if (scenarioId === "seafarers.pirate_islands") {
    for (const site of snapshot.board.sites ?? []) {
      if (site.type === "fortress" && site.fortressColor) {
        fortressesByColor.set(site.fortressColor, site);
      }
    }
  }

  return (
    <aside className="hex-players-column" aria-label={t("common.players")}>
      {snapshot.players.map((player) => {
        const isCurrent = player.id === snapshot.currentPlayerId;
        const isYou = player.id === snapshot.you;
        const isOnline =
          player.connected || (onlineUserIds.length > 0 && onlineUserIds.includes(player.id));
        const graceSeconds =
          !isOnline && player.disconnectDeadlineAt !== null
            ? Math.max(0, Math.ceil((player.disconnectDeadlineAt - nowMs) / 1000))
            : null;

        const hiddenVp = isYou ? (player.hiddenVictoryPoints ?? 0) : 0;
        const totalVp =
          isYou && player.totalVictoryPoints !== undefined
            ? player.totalVictoryPoints
            : player.publicVictoryPoints + hiddenVp;

        const routeLen = player.routeLength ?? player.roadsBuilt;
        const palette = PLAYER_PALETTES[player.color];
        const initial = player.username.slice(0, 1).toUpperCase() || "?";
        const fortressSite =
          scenarioId === "seafarers.pirate_islands"
            ? fortressesByColor.get(player.color) ?? null
            : null;
        const harborCount = player.harborTokens?.length ?? player.harborTokenCount ?? 0;

        return (
          <div
            key={player.id}
            className={`hex-player-card${isCurrent ? " is-active" : ""}${isYou ? " is-you" : ""}${!isOnline ? " is-offline" : ""}`}
          >
            <div className="hex-player-header">
              <div
                className={`hex-player-crest${player.color === "white" ? " is-white" : ""}`}
                style={{ backgroundColor: palette.cssHex }}
              >
                {initial}
                <span
                  className={`hex-player-online-dot${isOnline ? "" : " is-offline"}`}
                  title={isOnline ? t("common.online") : t("common.offline")}
                />
                {isCurrent && isSpecialTurnPhase ? (
                  <span
                    className="hex-paired-compass"
                    title={t(`phases.${snapshot.phase}.title`)}
                  >
                    <CompassIcon size={11} />
                  </span>
                ) : null}
              </div>

              <div className="hex-player-identity">
                <div className="hex-player-name-row">
                  <span className="hex-player-name" title={player.username}>
                    {player.username}
                  </span>
                  {isYou ? <span className="hex-player-you-tag">{t("common.you")}</span> : null}
                </div>

                {graceSeconds !== null ? (
                  <span className="hex-player-status-line tabular-nums">
                    {t("hud.disconnectCountdown", { seconds: graceSeconds })}
                  </span>
                ) : !isOnline ? (
                  <span className="hex-player-status-line">{t("common.offline")}</span>
                ) : isCurrent && isSpecialTurnPhase ? (
                  <span className="hex-player-paired-tag">
                    {t(`phases.${snapshot.phase}.title`)}
                  </span>
                ) : null}
              </div>

              <div className="hex-player-vp tabular-nums">
                <span className="hex-player-vp-val">
                  {player.publicVictoryPoints}
                  <span style={{ fontSize: 10, marginLeft: 2, opacity: 0.78 }}>
                    {t("common.victoryPointsShort")}
                  </span>
                </span>
                {isYou && hiddenVp > 0 ? (
                  <span className="hex-player-vp-sub">
                    ({totalVp} {t("common.victoryPointsShort")})
                  </span>
                ) : null}
              </div>
            </div>

            <div className="hex-player-stats tabular-nums">
              <span
                className="hex-stat-chip"
                title={t("hud.cardsInHand", { count: player.resourceCount })}
              >
                <svg
                  viewBox="0 0 16 16"
                  width={12}
                  height={12}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <rect x="3" y="2" width="10" height="12" rx="1.8" fill="currentColor" fillOpacity="0.2" />
                  <line x1="6" y1="6" x2="10" y2="6" />
                  <line x1="6" y1="9.5" x2="10" y2="9.5" />
                </svg>
                <span>{player.resourceCount}</span>
              </span>

              <span
                className="hex-stat-chip"
                title={t("hud.devCardCount", { count: player.developmentCardCount })}
              >
                <DevCardIcon size={12} />
                <span>{player.developmentCardCount}</span>
              </span>

              <span
                className={`hex-stat-chip${player.hasLargestArmy ? " is-award" : ""}`}
                title={
                  player.hasLargestArmy
                    ? `${t("hud.largestArmy")} (${player.playedKnightCount})`
                    : `${t("devCards.knight.short")}: ${player.playedKnightCount}`
                }
              >
                {player.hasLargestArmy ? <CrownIcon size={12} /> : <SwordIcon size={12} />}
                <span>{player.playedKnightCount}</span>
              </span>

              <span
                className={`hex-stat-chip${player.hasLongestRoad ? " is-award" : ""}`}
                title={
                  player.hasLongestRoad
                    ? `${t("hud.longestRoad")} (${routeLen})`
                    : t("hud.routeLength", { length: routeLen })
                }
              >
                <RouteIcon size={12} />
                <span>{routeLen}</span>
              </span>

              {scenarioId === "seafarers.cloth_for_catan" ? (
                <span className="hex-stat-chip is-scenario" title={t("hud.cloth")}>
                  <ClothIcon size={12} />
                  <span>{player.clothCount ?? 0}</span>
                </span>
              ) : null}

              {scenarioId === "seafarers.wonders_of_catan" ? (
                <span
                  className="hex-stat-chip is-scenario"
                  title={t("hud.wonderProgress", { progress: player.wonderProgress ?? 0 })}
                >
                  <WonderIcon size={12} />
                  <span>{player.wonderProgress ?? 0}/4</span>
                </span>
              ) : null}

              {scenarioId === "seafarers.pirate_islands" ? (
                <>
                  <span className="hex-stat-chip is-scenario" title={t("hud.warships")}>
                    <WarshipIcon size={12} />
                    <span>{player.warshipsBuilt ?? 0}</span>
                  </span>
                  {fortressSite ? (
                    <span
                      className={`hex-stat-chip${fortressSite.captured ? " is-award" : " is-scenario"}`}
                      title={
                        fortressSite.captured
                          ? t("wonders.completed")
                          : `${t("prompts.fortress.title")}: ${fortressSite.pirateLairCount}`
                      }
                    >
                      <FortressIcon size={12} />
                      <span>{fortressSite.captured ? "✓" : fortressSite.pirateLairCount}</span>
                    </span>
                  ) : null}
                </>
              ) : null}

              {scenarioId === "seafarers.forgotten_tribe" && harborCount > 0 ? (
                <span className="hex-stat-chip is-scenario" title={t("hud.harborTokens")}>
                  <HarborIcon size={12} />
                  <span>{harborCount}</span>
                </span>
              ) : null}
            </div>
          </div>
        );
      })}
    </aside>
  );
});
