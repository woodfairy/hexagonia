import type { ReactElement } from "react";
import {
  RESOURCES,
  getScenarioCatalogEntry,
  type ClothVillageSiteView,
  type ForgottenTribeScenarioMarkerView,
  type IslandRewardScenarioMarkerView,
  type MatchSnapshot,
  type PirateFortressSiteView,
  type PortType,
  type WonderSiteView
} from "@hexagonia/shared";
import { ResourceBadge } from "../../art/CardArt";
import {
  CheckIcon,
  ClothIcon,
  CloseIcon,
  CompassIcon,
  CrownIcon,
  DevCardIcon,
  FortressIcon,
  HarborIcon,
  WarningIcon,
  WarshipIcon
} from "../../art/PieceIcons";
import { ScenarioIllustration, WonderEmblem } from "../../art/ScenarioArt";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import { PLAYER_PALETTES } from "../../scene/artSpec";
import { hudStore, setOpenPanel } from "../../state/hudStore";
import { dispatchMatchAction, matchStore } from "../../state/matchStore";
import { useStore } from "../../state/store";

export interface ScenarioDrawerProps {
  snapshot: MatchSnapshot;
}

export function ScenarioDrawer({ snapshot }: ScenarioDrawerProps): ReactElement | null {
  const { t, getHighlights } = useI18n();
  const openPanel = useStore(hudStore, (s) => s.openPanel);
  const selectedPortTokenType = useStore(hudStore, (s) => s.selectedPortTokenType);
  const activeTool = useStore(hudStore, (s) => s.activeTool);
  const pendingActionType = useStore(matchStore, (s) => s.pendingActionType);

  if (openPanel !== "scenario") {
    return null;
  }

  const isBusy = pendingActionType !== null;
  const scenarioId = snapshot.gameConfig.scenarioId;
  const entry = getScenarioCatalogEntry(scenarioId);
  const moves = snapshot.allowedMoves;
  const me = snapshot.players.find((p) => p.id === snapshot.you) ?? null;
  const playerById = new Map(snapshot.players.map((p) => [p.id, p]));

  const sites = snapshot.board.sites ?? [];
  const markers = snapshot.board.scenarioMarkers ?? [];

  const wonderSites = sites.filter(
    (site): site is WonderSiteView => site.type === "wonder"
  );
  const fortressSites = sites.filter(
    (site): site is PirateFortressSiteView => site.type === "fortress"
  );
  const villageSites = sites
    .filter((site): site is ClothVillageSiteView => site.type === "village")
    .sort((a, b) => a.numberToken - b.numberToken);

  const tribeMarkers = markers.filter(
    (marker): marker is ForgottenTribeScenarioMarkerView =>
      marker.type === "forgotten_tribe_vp" ||
      marker.type === "forgotten_tribe_development" ||
      marker.type === "forgotten_tribe_port"
  );

  // Deduplicate island reward markers by regionId
  const islandRegionsMap = new Map<
    string,
    {
      regionId: string;
      rewardPoints: 1 | 2;
      claimantIds: string[];
    }
  >();
  for (const marker of markers) {
    if (marker.type !== "island_reward") {
      continue;
    }
    const islandMarker: IslandRewardScenarioMarkerView = marker;
    const existing = islandRegionsMap.get(islandMarker.regionId) ?? {
      regionId: islandMarker.regionId,
      rewardPoints: islandMarker.rewardPoints,
      claimantIds: []
    };
    const claimants =
      islandMarker.claimedByPlayerIds && islandMarker.claimedByPlayerIds.length > 0
        ? islandMarker.claimedByPlayerIds
        : islandMarker.claimedByPlayerId
          ? [islandMarker.claimedByPlayerId]
          : [];
    for (const id of claimants) {
      if (!existing.claimantIds.includes(id)) {
        existing.claimantIds.push(id);
      }
    }
    islandRegionsMap.set(islandMarker.regionId, existing);
  }
  const islandRegions = [...islandRegionsMap.values()];

  const stockedVillagesCount = villageSites.filter((v) => v.clothSupply > 0).length;
  const highlights = getHighlights(scenarioId);

  const handleSelectPortToken = (portType: PortType): void => {
    playSfx("ui_click");
    hudStore.setState({
      selectedPortTokenType: portType,
      activeTool: "port_token",
      openPanel: "none"
    });
  };

  return (
    <aside
      className="hex-scenario-drawer hex-surface-parchment"
      role="dialog"
      aria-label={t(entry.titleKey)}
    >
      <header className="hex-sheet-header">
        <h2 className="hex-sheet-title">
          <CompassIcon size={18} />
          <span>{t(entry.titleKey)}</span>
        </h2>
        <button
          type="button"
          className="hex-sheet-close"
          onClick={() => {
            playSfx("ui_click");
            setOpenPanel("none");
          }}
          aria-label={t("common.close")}
        >
          <CloseIcon size={16} />
        </button>
      </header>

      <div className="hex-sheet-body">
        <div className="hex-scenario-goal-box">
          <span className="hex-scenario-goal-title">{t("codex.victoryGoal")}</span>
          <span className="hex-scenario-goal-text">
            {t(`scenarios.${scenarioId}.victory`)}
          </span>
        </div>

        {/* 1. WONDERS OF CATAN */}
        {scenarioId === "seafarers.wonders_of_catan" && wonderSites.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {wonderSites.map((site) => {
              const maxProgress = site.maxProgress ?? 4;
              const owner = site.ownerId ? playerById.get(site.ownerId) ?? null : null;
              const canClaim = !owner && moves.claimableWonderIds.includes(site.wonderId);
              const canBuild =
                owner?.id === snapshot.you && moves.buildableWonderIds.includes(site.wonderId);
              const isCompleted = site.progress >= maxProgress;

              return (
                <div
                  key={site.id}
                  className={`hex-scenario-card${canClaim || canBuild ? " is-actionable" : ""}${isCompleted ? " is-complete" : ""}`}
                >
                  <div className="hex-wonder-top">
                    <WonderEmblem
                      wonderId={site.wonderId}
                      size={42}
                      completed={isCompleted}
                      title={t(`wonders.${site.wonderId}.name`)}
                    />
                    <div className="hex-wonder-info">
                      <div className="hex-wonder-name">
                        {t(`wonders.${site.wonderId}.name`)}
                      </div>
                      <div className="hex-wonder-req">
                        {t(`wonders.requirements.${site.requirementId}`)}
                      </div>
                    </div>
                  </div>

                  {/* 4-segment progress bar */}
                  <div className="hex-progress-segments" aria-label={t("wonders.progress", { progress: site.progress, max: maxProgress })}>
                    {Array.from({ length: maxProgress }, (_, segIdx) => (
                      <span
                        key={segIdx}
                        className={`hex-progress-seg${segIdx < site.progress ? " is-filled" : ""}`}
                      />
                    ))}
                  </div>

                  {/* Cost badges & owner status */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      flexWrap: "wrap"
                    }}
                  >
                    <div className="hex-trade-badge-group" title={t("wonders.cost")}>
                      {RESOURCES.filter((res) => site.buildCost[res] > 0).map((res) => (
                        <span key={res} className="hex-res-qty-pill tabular-nums">
                          <ResourceBadge resource={res} size={16} />
                          <span>{site.buildCost[res]}</span>
                        </span>
                      ))}
                    </div>

                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: owner ? "var(--ink-primary)" : "var(--ink-muted)"
                      }}
                    >
                      {owner ? (
                        <>
                          <span
                            className="hex-color-dot"
                            style={{ backgroundColor: PLAYER_PALETTES[owner.color].cssHex }}
                          />
                          <span>
                            {isCompleted
                              ? t("wonders.completed")
                              : t("wonders.claimedBy", { player: owner.username })}
                          </span>
                        </>
                      ) : (
                        <span>{t("wonders.unclaimed")}</span>
                      )}
                    </span>
                  </div>

                  {canClaim ? (
                    <button
                      type="button"
                      className="hex-btn-brass"
                      style={{ padding: "7px 12px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                      disabled={isBusy}
                      onClick={() => {
                        playSfx("ui_click");
                        dispatchMatchAction({
                          type: "claim_wonder",
                          wonderId: site.wonderId,
                          ...(site.vertexId ? { vertexId: site.vertexId } : {})
                        });
                      }}
                    >
                      {t("wonders.claim")}
                    </button>
                  ) : canBuild ? (
                    <button
                      type="button"
                      className="hex-btn-brass"
                      style={{ padding: "7px 12px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                      disabled={isBusy}
                      onClick={() => {
                        playSfx("ui_click");
                        dispatchMatchAction({
                          type: "build_wonder_level",
                          wonderId: site.wonderId,
                          ...(site.vertexId ? { vertexId: site.vertexId } : {})
                        });
                      }}
                    >
                      {t("wonders.buildLevel", { level: site.progress + 1 })}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* 2. PIRATE ISLANDS */}
        {scenarioId === "seafarers.pirate_islands" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div
              className="hex-scenario-card"
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700 }}>
                <WarshipIcon size={16} />
                {t("prompts.fortress.strengthHint", { count: me?.warshipsBuilt ?? 0 })}
              </span>
            </div>

            {fortressSites.map((site) => {
              const color = site.fortressColor ?? "red";
              const matchingPlayer = snapshot.players.find((p) => p.color === color) ?? null;
              const canAttack = moves.fortressVertexIds.includes(site.vertexId);
              const remainingLairs = Math.max(0, site.pirateLairCount);

              return (
                <div
                  key={site.id}
                  className={`hex-scenario-card${canAttack ? " is-actionable" : ""}${site.captured ? " is-complete" : ""}`}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 800, fontSize: 13 }}>
                      <span
                        className="hex-color-dot"
                        style={{
                          width: 12,
                          height: 12,
                          backgroundColor: PLAYER_PALETTES[color].cssHex
                        }}
                      />
                      <FortressIcon size={16} />
                      <span>
                        {matchingPlayer
                          ? matchingPlayer.username
                          : t(`room.colors.${color}`)}
                      </span>
                    </span>

                    {site.captured ? (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          fontSize: 11.5,
                          fontWeight: 800,
                          color: "var(--status-success-ink)"
                        }}
                      >
                        <CheckIcon size={14} />
                        {t("wonders.completed")}
                      </span>
                    ) : (
                      <span
                        className="tabular-nums"
                        style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                      >
                        {[0, 1, 2].map((idx) => (
                          <span
                            key={idx}
                            style={{
                              width: 10,
                              height: 10,
                              borderRadius: 3,
                              background:
                                idx < remainingLairs
                                  ? "var(--status-danger)"
                                  : "rgba(var(--wada-sumi-rgb), 0.16)",
                              border: "1px solid rgba(var(--wada-sumi-rgb), 0.32)"
                            }}
                          />
                        ))}
                        <span style={{ fontSize: 11.5, fontWeight: 800, marginLeft: 3 }}>
                          {remainingLairs}/3
                        </span>
                      </span>
                    )}
                  </div>

                  {canAttack ? (
                    <button
                      type="button"
                      className="hex-btn-brass"
                      style={{ padding: "7px 12px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                      disabled={isBusy}
                      onClick={() => {
                        playSfx("ui_click");
                        dispatchMatchAction({
                          type: "attack_fortress",
                          vertexId: site.vertexId
                        });
                      }}
                    >
                      {t("prompts.fortress.attackNow")}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* 3. CLOTH FOR CATAN */}
        {scenarioId === "seafarers.cloth_for_catan" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div
              className={stockedVillagesCount <= 5 ? "hex-cloth-alert" : "hex-scenario-card"}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 800 }}>
                {stockedVillagesCount <= 5 ? <WarningIcon size={16} /> : <ClothIcon size={16} />}
                <span>{t("hud.cloth")}</span>
              </span>
              <span className="tabular-nums" style={{ fontSize: 13, fontWeight: 800 }}>
                {stockedVillagesCount} / {villageSites.length}
              </span>
            </div>

            {villageSites.map((village) => {
              const pct =
                village.initialClothSupply > 0
                  ? Math.max(
                      0,
                      Math.min(100, Math.round((village.clothSupply / village.initialClothSupply) * 100))
                    )
                  : 0;
              const isRed = village.numberToken === 6 || village.numberToken === 8;

              return (
                <div key={village.id} className="hex-scenario-card">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className={`hex-token-chip tabular-nums${isRed ? " is-red" : ""}`}>
                        {village.numberToken}
                      </span>
                      <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                        {t("resources.cloth")}
                      </span>
                    </div>
                    <span className="tabular-nums" style={{ fontSize: 12, fontWeight: 800 }}>
                      {village.clothSupply} / {village.initialClothSupply}
                    </span>
                  </div>
                  <div className="hex-village-bar">
                    <div className="hex-village-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* 4. FORGOTTEN TRIBE */}
        {scenarioId === "seafarers.forgotten_tribe" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div
              className={`hex-scenario-card${(me?.harborTokens?.length ?? 0) > 0 ? " is-actionable" : ""}`}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800, fontSize: 13 }}>
                <HarborIcon size={16} />
                <span>{t("prompts.portToken.title")}</span>
              </div>
              <p className="hex-modal-subtitle" style={{ fontSize: 11.5 }}>
                {t("prompts.portToken.subtitle")}
              </p>

              {(me?.harborTokens?.length ?? 0) > 0 ? (
                <div className="hex-newworld-brush-row">
                  {(me?.harborTokens ?? []).map((portType, idx) => {
                    const isSelected =
                      activeTool === "port_token" &&
                      (selectedPortTokenType ?? me?.harborTokens?.[0]) === portType;
                    return (
                      <button
                        key={`${portType}-${idx}`}
                        type="button"
                        className={`hex-brush-btn${isSelected ? " is-selected" : ""}`}
                        onClick={() => handleSelectPortToken(portType)}
                      >
                        <HarborIcon size={14} />
                        <span>{t(`ports.${portType}`)}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                  {t("common.empty")}
                </span>
              )}
            </div>

            {tribeMarkers.length > 0 ? (
              <div className="hex-scenario-card">
                {(
                  [
                    {
                      kind: "forgotten_tribe_vp" as const,
                      label: `+1 ${t("common.victoryPointsShort")}`,
                      icon: <CrownIcon size={14} />
                    },
                    {
                      kind: "forgotten_tribe_development" as const,
                      label: t("devCards.title"),
                      icon: <DevCardIcon size={14} />
                    },
                    {
                      kind: "forgotten_tribe_port" as const,
                      label: t("hud.harborTokens"),
                      icon: <HarborIcon size={14} />
                    }
                  ] as const
                ).map((group) => {
                  const total = tribeMarkers.filter((m) => m.type === group.kind).length;
                  const claimed = tribeMarkers.filter(
                    (m) => m.type === group.kind && Boolean(m.claimedByPlayerId)
                  ).length;
                  return (
                    <div
                      key={group.kind}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: 12,
                        fontWeight: 700
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        {group.icon}
                        {group.label}
                      </span>
                      <span className="tabular-nums">
                        {claimed} / {total}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 5. ISLAND REWARD / EXPLORATION / BASE OVERVIEW */}
        {islandRegions.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {islandRegions.map((region, idx) => (
              <div key={region.regionId} className="hex-scenario-card">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 800 }}>
                    #{idx + 1} · +{region.rewardPoints} {t("common.victoryPointsShort")}
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    {region.claimantIds.length > 0 ? (
                      region.claimantIds.map((id) => {
                        const p = playerById.get(id);
                        return p ? (
                          <span
                            key={id}
                            className="hex-color-dot"
                            title={p.username}
                            style={{ backgroundColor: PLAYER_PALETTES[p.color].cssHex }}
                          />
                        ) : null;
                      })
                    ) : (
                      <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                        {t("wonders.unclaimed")}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {/* Visual Map Card & Scenario Highlights */}
        <div style={{ borderRadius: "var(--radius-md)", overflow: "hidden", lineHeight: 0 }}>
          <ScenarioIllustration
            scenarioId={scenarioId}
            title={t(entry.titleKey)}
            width="100%"
          />
        </div>

        {highlights.length > 0 ? (
          <ul
            style={{
              margin: 0,
              paddingLeft: 18,
              display: "flex",
              flexDirection: "column",
              gap: 5,
              fontSize: 12,
              lineHeight: 1.4,
              color: "var(--ink-secondary)"
            }}
          >
            {highlights.map((line, idx) => (
              <li key={idx}>{line}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </aside>
  );
}
