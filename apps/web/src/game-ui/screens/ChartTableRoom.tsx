import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  getScenarioAllowedLayoutModes,
  getScenarioCatalogEntry,
  getScenarioDefaultLayoutMode,
  getScenarioDefaultTurnRule,
  getScenarioVictoryPointsToWin,
  isFriendlyRobberEnabled,
  isNewWorldScenarioSetupEnabled,
  listScenarioCatalogEntries,
  resolveScenarioIdForPlayerCount,
  type BoardSize,
  type LayoutMode,
  type RoomGameConfigPatch,
  type RulesFamily,
  type RulesPreset,
  type ScenarioCatalogEntry,
  type ScenarioId,
  type TurnRule
} from "@hexagonia/shared";
import {
  BookIcon,
  CheckIcon,
  CloseIcon,
  CompassIcon,
  CopyIcon,
  CrownIcon,
  SettingsIcon,
  ShipIcon,
  SoundOffIcon,
  SoundOnIcon,
  UsersIcon,
  WarningIcon
} from "../../art/PieceIcons";
import { ScenarioIllustration } from "../../art/ScenarioArt";
import { playSfx } from "../../audio/soundEngine";
import { MusicPlayerPill } from "../components/MusicPlayerPill";
import { useI18n } from "../../i18n";
import { setOpenPanel, setPreviewScenario } from "../../state/hudStore";
import {
  clearRoomError,
  joinSeat,
  kickPlayer,
  launchActiveRoomMatch,
  leaveActiveRoom,
  patchRoomSettings,
  roomStore,
  toggleRoomReady
} from "../../state/roomStore";
import { sessionStore } from "../../state/sessionStore";
import { settingsStore, toggleMute } from "../../state/settingsStore";
import { useStore } from "../../state/store";
import { useMediaQuery } from "../useMediaQuery";
import "../styles/screens.css";

export interface ChartTableRoomProps {
  onEnterMatch: (matchId: string) => void;
}

type MobileRoomTab = "crew" | "config";

function formatPlayerCountBadge(playerCounts: readonly number[]): string {
  const first = playerCounts[0];
  const last = playerCounts[playerCounts.length - 1];
  if (first === undefined || last === undefined) {
    return "3–6p";
  }
  return first === last ? `${first}p` : `${first}–${last}p`;
}

export function ChartTableRoom({ onEnterMatch }: ChartTableRoomProps): JSX.Element {
  const { t, formatError } = useI18n();
  const user = useStore(sessionStore, (state) => state.user);
  const room = useStore(roomStore, (state) => state.activeRoom);
  const onlineUserIds = useStore(roomStore, (state) => state.onlineUserIds);
  const busy = useStore(roomStore, (state) => state.busy);
  const roomError = useStore(roomStore, (state) => state.error);
  const muted = useStore(settingsStore, (state) => state.muted);
  const isCompactRoom = useMediaQuery("(max-width: 1020px), (max-height: 500px)");

  const [familyTab, setFamilyTab] = useState<RulesFamily>(
    () => room?.gameConfig.rulesFamily ?? "seafarers"
  );
  const [mobileTab, setMobileTab] = useState<MobileRoomTab>("crew");
  const [copiedToast, setCopiedToast] = useState(false);
  const [launching, setLaunching] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const occupiedSeats = useMemo(
    () => (room ? room.seats.filter((seat) => seat.userId !== null) : []),
    [room]
  );
  const occupiedCount = occupiedSeats.length;
  const previewPlayerCount = room
    ? Math.max(room.gameConfig.boardSize === "extended" ? 5 : 3, occupiedCount)
    : 4;

  // Keep live 3D archipelago behind the chart table in sync with scenario & table size
  useEffect(() => {
    if (!room) {
      return;
    }
    setPreviewScenario(room.gameConfig.scenarioId, previewPlayerCount);
  }, [room?.gameConfig.scenarioId, previewPlayerCount]);

  // Sync family tab whenever the room's configured rules family changes
  useEffect(() => {
    if (room) {
      setFamilyTab(room.gameConfig.rulesFamily);
    }
  }, [room?.gameConfig.rulesFamily]);

  // Reset mobile tab to crew whenever switching rooms
  useEffect(() => {
    setMobileTab("crew");
  }, [room?.id]);

  // Automatically enter the match for all seated players once the room starts
  useEffect(() => {
    if (room?.status === "in_match" && room.matchId) {
      onEnterMatch(room.matchId);
    }
  }, [room?.status, room?.matchId, onEnterMatch]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const baseScenarios = useMemo(() => listScenarioCatalogEntries("base"), []);
  const seafarersScenarios = useMemo(() => listScenarioCatalogEntries("seafarers"), []);

  if (!room) {
    return (
      <div className="hex-screen-layer">
        <div className="hex-wood-panel hex-top-bar hex-interactive">
          <span>{t("common.loading")}</span>
        </div>
      </div>
    );
  }

  const config = room.gameConfig;
  const isHost = user !== null && room.ownerUserId === user.id;
  const canEditSettings = isHost && room.status === "open" && !busy;
  const mySeat = user ? room.seats.find((seat) => seat.userId === user.id) ?? null : null;
  const activeScenario = getScenarioCatalogEntry(config.scenarioId);
  const effectivePlayerCount = Math.max(config.boardSize === "extended" ? 5 : 3, occupiedCount);
  const allowedLayoutModes = getScenarioAllowedLayoutModes(config.scenarioId, effectivePlayerCount);
  const vpTarget = getScenarioVictoryPointsToWin(config);
  const friendlyRobber = isFriendlyRobberEnabled(config);
  const newWorldBuilder = isNewWorldScenarioSetupEnabled(config);

  const hasExtendedSeatOccupied = room.seats.some((seat) => seat.index >= 4 && seat.userId !== null);
  const seatSlotCount = config.boardSize === "extended" || hasExtendedSeatOccupied ? 6 : 4;
  const visibleSeats = room.seats.slice(0, seatSlotCount);
  const firstOpenSeat = visibleSeats.find((seat) => seat.userId === null) ?? null;

  const allSeatedReady = occupiedCount >= 3 && occupiedSeats.every((seat) => seat.ready);
  const canStartMatch = isHost && room.status === "open" && allSeatedReady && !busy && !launching;

  const displayedScenarios: readonly ScenarioCatalogEntry[] =
    familyTab === "base" ? baseScenarios : seafarersScenarios;

  const sendPatch = (patch: RoomGameConfigPatch): void => {
    if (!canEditSettings) {
      return;
    }
    playSfx("ui_click");
    void patchRoomSettings(patch);
  };

  const handleCopyCode = async (): Promise<void> => {
    playSfx("ui_click");
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(room.code);
      }
    } catch {
      // Clipboard API may be unavailable on non-secure origins; still show feedback
    }
    setCopiedToast(true);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setCopiedToast(false);
    }, 2400);
  };

  const handleSelectScenario = (entry: ScenarioCatalogEntry): void => {
    if (!canEditSettings || entry.id === config.scenarioId) {
      return;
    }
    const targetBoardSize: BoardSize =
      occupiedCount >= 5
        ? "extended"
        : entry.id === "seafarers.six_islands"
          ? "extended"
          : entry.id === "seafarers.four_islands"
            ? "standard"
            : config.boardSize;
    const targetPlayers = Math.max(targetBoardSize === "extended" ? 5 : 3, occupiedCount);
    const nextLayout = getScenarioDefaultLayoutMode(entry.id, targetPlayers);
    const nextTurnRule =
      targetBoardSize === "extended"
        ? config.turnRule === "standard"
          ? getScenarioDefaultTurnRule(entry.id, targetPlayers)
          : config.turnRule
        : "standard";

    sendPatch({
      rulesFamily: entry.rulesFamily,
      scenarioId: entry.id,
      boardSize: targetBoardSize,
      layoutMode: nextLayout,
      turnRule: nextTurnRule,
      scenarioOptions: {
        victoryPointsToWin: entry.defaultVictoryPointsToWin,
        ...(entry.id === "seafarers.new_world"
          ? {}
          : { newWorldScenarioSetupEnabled: false })
      }
    });
  };

  const handleBoardSizeChange = (nextBoardSize: BoardSize): void => {
    if (!canEditSettings || nextBoardSize === config.boardSize) {
      return;
    }
    if (nextBoardSize === "standard" && occupiedCount >= 5) {
      return;
    }
    const targetPlayers = nextBoardSize === "extended" ? Math.max(5, occupiedCount) : Math.max(3, occupiedCount);
    const resolvedScenarioId: ScenarioId = resolveScenarioIdForPlayerCount(
      config.scenarioId,
      targetPlayers
    );
    const nextTurnRule: TurnRule =
      nextBoardSize === "extended"
        ? config.turnRule === "standard"
          ? "paired_players"
          : config.turnRule
        : "standard";
    const resolvedEntry = getScenarioCatalogEntry(resolvedScenarioId);
    const nextLayoutModes = getScenarioAllowedLayoutModes(resolvedScenarioId, targetPlayers);
    const nextLayout = nextLayoutModes.includes(config.layoutMode)
      ? config.layoutMode
      : getScenarioDefaultLayoutMode(resolvedScenarioId, targetPlayers);

    sendPatch({
      boardSize: nextBoardSize,
      scenarioId: resolvedScenarioId,
      layoutMode: nextLayout,
      turnRule: nextTurnRule,
      ...(resolvedScenarioId !== config.scenarioId
        ? { scenarioOptions: { victoryPointsToWin: resolvedEntry.defaultVictoryPointsToWin } }
        : {})
    });
  };

  const handleLayoutModeChange = (nextLayoutMode: LayoutMode): void => {
    if (!canEditSettings || nextLayoutMode === config.layoutMode) {
      return;
    }
    if (!allowedLayoutModes.includes(nextLayoutMode)) {
      return;
    }
    const defaultLayout = getScenarioDefaultLayoutMode(config.scenarioId, effectivePlayerCount);
    const needsCustom = config.rulesPreset === "standard" && nextLayoutMode !== defaultLayout;
    sendPatch({
      layoutMode: nextLayoutMode,
      ...(needsCustom ? { rulesPreset: "custom" } : {})
    });
  };

  const handleRulesPresetChange = (nextPreset: RulesPreset): void => {
    if (!canEditSettings || nextPreset === config.rulesPreset) {
      return;
    }
    if (nextPreset === "standard") {
      sendPatch({
        rulesPreset: "standard",
        layoutMode: getScenarioDefaultLayoutMode(config.scenarioId, effectivePlayerCount),
        turnRule: getScenarioDefaultTurnRule(config.scenarioId, effectivePlayerCount),
        scenarioOptions: {
          victoryPointsToWin: activeScenario.defaultVictoryPointsToWin,
          friendlyRobber: false,
          newWorldScenarioSetupEnabled: false
        }
      });
      return;
    }
    sendPatch({ rulesPreset: "custom" });
  };

  const handleVpStep = (delta: number): void => {
    if (!canEditSettings || config.rulesPreset !== "custom") {
      return;
    }
    const nextVp = Math.max(6, Math.min(25, vpTarget + delta));
    if (nextVp === vpTarget) {
      return;
    }
    sendPatch({
      rulesPreset: "custom",
      scenarioOptions: { victoryPointsToWin: nextVp }
    });
  };

  const handleTurnRuleChange = (nextTurnRule: TurnRule): void => {
    if (!canEditSettings || nextTurnRule === config.turnRule) {
      return;
    }
    const defaultRule = getScenarioDefaultTurnRule(config.scenarioId, effectivePlayerCount);
    const needsCustom = config.rulesPreset === "standard" && nextTurnRule !== defaultRule;
    sendPatch({
      turnRule: nextTurnRule,
      ...(needsCustom ? { rulesPreset: "custom" } : {})
    });
  };

  const handleFriendlyRobberToggle = (): void => {
    if (!canEditSettings) {
      return;
    }
    const nextValue = !friendlyRobber;
    sendPatch({
      ...(nextValue && config.rulesPreset === "standard" ? { rulesPreset: "custom" } : {}),
      scenarioOptions: { friendlyRobber: nextValue }
    });
  };

  const handleNewWorldBuilderToggle = (): void => {
    if (!canEditSettings || config.scenarioId !== "seafarers.new_world") {
      return;
    }
    const nextValue = !newWorldBuilder;
    sendPatch({
      ...(nextValue && config.rulesPreset === "standard" ? { rulesPreset: "custom" } : {}),
      scenarioOptions: { newWorldScenarioSetupEnabled: nextValue }
    });
  };

  const handleLaunchMatch = async (): Promise<void> => {
    if (!canStartMatch) {
      return;
    }
    setLaunching(true);
    playSfx("turn_start");
    try {
      const result = await launchActiveRoomMatch();
      onEnterMatch(result.matchId);
    } catch {
      playSfx("error");
    } finally {
      setLaunching(false);
    }
  };

  const showTurnRuleControl =
    config.boardSize === "extended" || occupiedCount >= 5 || config.rulesPreset === "custom";

  const startBlockerText = !isHost
    ? t("room.waitingForHost")
    : occupiedCount < 3
      ? t("room.needMinPlayers")
      : !allSeatedReady
        ? t("room.needAllReady")
        : null;

  const activeScenarioTitle = t(`scenarios.${config.scenarioId}.title`);

  const renderErrorBanner = (): JSX.Element | null =>
    roomError ? (
      <div className="hex-error-banner" role="alert">
        <WarningIcon size={16} />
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
    ) : null;

  const renderScenarioAndConfig = (): JSX.Element => (
    <>
      <div className="hex-section-head">
        <h2 className="hex-section-title">{t("room.scenarioLabel")}</h2>
        <span className="hex-pill hex-pill-brass hex-num">{activeScenarioTitle}</span>
      </div>

      {!isHost ? (
        <div className="hex-room-guest-hint">{t("room.hostControlsHint")}</div>
      ) : null}

      {/* Family Tabs: Base Game vs Seafarers */}
      <div className="hex-segmented" role="tablist" aria-label={t("room.rulesFamily")}>
        <button
          type="button"
          role="tab"
          aria-selected={familyTab === "base"}
          className={`hex-segmented-btn${familyTab === "base" ? " is-selected" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            setFamilyTab("base");
          }}
        >
          {t("room.familyBase")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={familyTab === "seafarers"}
          className={`hex-segmented-btn${familyTab === "seafarers" ? " is-selected" : ""}`}
          onClick={() => {
            playSfx("ui_click");
            setFamilyTab("seafarers");
          }}
        >
          {t("room.familySeafarers")} ({seafarersScenarios.length})
        </button>
      </div>

      {/* Visual Scenario Gallery */}
      <div className={`hex-scenario-grid${displayedScenarios.length === 1 ? " is-single" : ""}`}>
        {displayedScenarios.map((entry) => {
          const selected = entry.id === config.scenarioId;
          const title = t(`scenarios.${entry.id}.title`);
          const tagline = t(`scenarios.${entry.id}.tagline`);
          const playersBadge = formatPlayerCountBadge(entry.playerCounts);

          return (
            <button
              key={entry.id}
              type="button"
              className={`hex-scenario-card${selected ? " is-selected" : ""}`}
              onClick={() => handleSelectScenario(entry)}
              disabled={!canEditSettings && !selected}
              aria-pressed={selected}
            >
              <div className="hex-scenario-card-art">
                <ScenarioIllustration scenarioId={entry.id} title={title} />
                {selected ? (
                  <span className="hex-scenario-selected-mark" aria-hidden="true">
                    <CheckIcon size={13} />
                  </span>
                ) : null}
              </div>
              <span className="hex-scenario-card-title">{title}</span>
              <span className="hex-scenario-card-tagline">{tagline}</span>
              <div className="hex-scenario-card-meta">
                <span className="hex-mini-tag">{playersBadge}</span>
                <span className="hex-mini-tag">
                  {entry.defaultVictoryPointsToWin} {t("common.victoryPointsShort")}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Explicit Game Configuration Controls */}
      <div className="hex-config-section">
        <div className="hex-section-head">
          <h3 className="hex-section-title">{t("room.settingsTitle")}</h3>
        </div>

        {/* Table Size / Player Mode: 3-4 vs 5-6 */}
        <div className="hex-config-row">
          <div className="hex-config-label-bar">
            <span className="hex-config-label">{t("room.boardSize")}</span>
          </div>
          <div className="hex-segmented">
            <button
              type="button"
              className={`hex-segmented-btn${config.boardSize === "standard" ? " is-selected" : ""}`}
              onClick={() => handleBoardSizeChange("standard")}
              disabled={!canEditSettings || occupiedCount >= 5}
            >
              {t("room.boardStandard")}
            </button>
            <button
              type="button"
              className={`hex-segmented-btn${config.boardSize === "extended" ? " is-selected" : ""}`}
              onClick={() => handleBoardSizeChange("extended")}
              disabled={!canEditSettings}
            >
              {t("room.boardExtended")}
            </button>
          </div>
        </div>

        {/* Map Layout Mode */}
        <div className="hex-config-row">
          <div className="hex-config-label-bar">
            <span className="hex-config-label">{t("room.layoutMode")}</span>
          </div>
          <div className="hex-segmented">
            <button
              type="button"
              className={`hex-segmented-btn${config.layoutMode === "official_fixed" ? " is-selected" : ""}`}
              onClick={() => handleLayoutModeChange("official_fixed")}
              disabled={!canEditSettings || !allowedLayoutModes.includes("official_fixed")}
            >
              {t("room.layoutFixed")}
            </button>
            <button
              type="button"
              className={`hex-segmented-btn${config.layoutMode === "official_variable" ? " is-selected" : ""}`}
              onClick={() => handleLayoutModeChange("official_variable")}
              disabled={!canEditSettings || !allowedLayoutModes.includes("official_variable")}
            >
              {t("room.layoutVariable")}
            </button>
          </div>
        </div>

        {/* Rules Preset */}
        <div className="hex-config-row">
          <div className="hex-config-label-bar">
            <span className="hex-config-label">{t("room.rulesPreset")}</span>
          </div>
          <div className="hex-segmented">
            <button
              type="button"
              className={`hex-segmented-btn${config.rulesPreset === "standard" ? " is-selected" : ""}`}
              onClick={() => handleRulesPresetChange("standard")}
              disabled={!canEditSettings}
            >
              {t("room.presetStandard")}
            </button>
            <button
              type="button"
              className={`hex-segmented-btn${config.rulesPreset === "custom" ? " is-selected" : ""}`}
              onClick={() => handleRulesPresetChange("custom")}
              disabled={!canEditSettings}
            >
              {t("room.presetCustom")}
            </button>
          </div>
        </div>

        {/* Victory Points Target Stepper */}
        <div className="hex-toggle-row">
          <div>
            <div className="hex-config-label">{t("room.victoryPointsTarget")}</div>
            {config.rulesPreset === "standard" ? (
              <div className="hex-config-hint">{t("room.presetStandard")}</div>
            ) : null}
          </div>
          <div className="hex-stepper">
            <button
              type="button"
              className="hex-stepper-btn"
              onClick={() => handleVpStep(-1)}
              disabled={!canEditSettings || config.rulesPreset !== "custom" || vpTarget <= 6}
              aria-label="-1"
            >
              −
            </button>
            <span className="hex-stepper-val">
              {vpTarget} {t("common.victoryPointsShort")}
            </span>
            <button
              type="button"
              className="hex-stepper-btn"
              onClick={() => handleVpStep(1)}
              disabled={!canEditSettings || config.rulesPreset !== "custom" || vpTarget >= 25}
              aria-label="+1"
            >
              +
            </button>
          </div>
        </div>

        {/* 5-6p Turn Rule */}
        {showTurnRuleControl ? (
          <div className="hex-config-row">
            <div className="hex-config-label-bar">
              <span className="hex-config-label">{t("room.turnRule")}</span>
            </div>
            <div className="hex-segmented">
              {config.boardSize === "standard" && occupiedCount < 5 ? (
                <button
                  type="button"
                  className={`hex-segmented-btn${config.turnRule === "standard" ? " is-selected" : ""}`}
                  onClick={() => handleTurnRuleChange("standard")}
                  disabled={!canEditSettings}
                >
                  {t("room.turnStandard")}
                </button>
              ) : null}
              <button
                type="button"
                className={`hex-segmented-btn${config.turnRule === "paired_players" ? " is-selected" : ""}`}
                onClick={() => handleTurnRuleChange("paired_players")}
                disabled={!canEditSettings}
              >
                {t("room.turnPaired")}
              </button>
              <button
                type="button"
                className={`hex-segmented-btn${config.turnRule === "special_build_phase" ? " is-selected" : ""}`}
                onClick={() => handleTurnRuleChange("special_build_phase")}
                disabled={!canEditSettings}
              >
                {t("room.turnSpecialBuild")}
              </button>
            </div>
          </div>
        ) : null}

        {/* Friendly Robber Tactical Toggle */}
        <div className="hex-toggle-row">
          <div>
            <div className="hex-config-label">{t("room.friendlyRobber")}</div>
            <div className="hex-config-hint">{t("room.friendlyRobberHint")}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={friendlyRobber}
            aria-label={t("room.friendlyRobber")}
            className={`hex-switch${friendlyRobber ? " is-on" : ""}`}
            onClick={handleFriendlyRobberToggle}
            disabled={!canEditSettings}
          />
        </div>

        {/* Interactive World Builder Toggle (New World Scenario) */}
        {config.scenarioId === "seafarers.new_world" ? (
          <div className="hex-toggle-row">
            <div>
              <div className="hex-config-label">{t("room.newWorldSetup")}</div>
              <div className="hex-config-hint">{t("room.newWorldSetupHint")}</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={newWorldBuilder}
              aria-label={t("room.newWorldSetup")}
              className={`hex-switch${newWorldBuilder ? " is-on" : ""}`}
              onClick={handleNewWorldBuilderToggle}
              disabled={!canEditSettings}
            />
          </div>
        ) : null}
      </div>
    </>
  );

  const renderSeatsList = (): JSX.Element => (
    <div className="hex-seats-list">
      {visibleSeats.map((seat) => {
        const colorLabel = t(`room.colors.${seat.color}`);

        if (!seat.userId) {
          if (!mySeat && room.status === "open") {
            return (
              <button
                key={seat.index}
                type="button"
                className="hex-seat-card is-empty hex-seat-card-btn"
                onClick={() => {
                  playSfx("ui_click");
                  void joinSeat(room.id, seat.index);
                }}
                disabled={busy}
              >
                <span className={`hex-color-dot hex-color-${seat.color}`} title={colorLabel} />
                <div className="hex-seat-info">
                  <span className="hex-seat-name">{t("room.seatEmpty")}</span>
                  <span className="hex-seat-status-row">{t("room.seatJoin")}</span>
                </div>
              </button>
            );
          }

          return (
            <div key={seat.index} className="hex-seat-card is-empty">
              <span className={`hex-color-dot hex-color-${seat.color}`} title={colorLabel} />
              <div className="hex-seat-info">
                <span className="hex-seat-name" style={{ opacity: 0.65 }}>
                  {t("room.seatEmpty")}
                </span>
                <span className="hex-seat-status-row">{colorLabel}</span>
              </div>
            </div>
          );
        }

        const seatUserId = seat.userId;
        const isSelf = user?.id === seatUserId;
        const isSeatHost = room.ownerUserId === seatUserId;
        const isOnline = isSelf || onlineUserIds.includes(seatUserId);

        return (
          <div
            key={seat.index}
            className={`hex-seat-card${isSelf ? " is-self" : ""}${seat.ready ? " is-ready" : ""}`}
          >
            <span className={`hex-color-dot hex-color-${seat.color}`} title={colorLabel} />
            <div className="hex-seat-info">
              <div className="hex-seat-name-row">
                {isSeatHost ? <CrownIcon size={14} title={t("room.hostBadge")} /> : null}
                <span className="hex-seat-name">{seat.username ?? t("common.unknownPlayer")}</span>
                {isSelf ? <span className="hex-mini-tag">{t("common.you")}</span> : null}
              </div>
              <div className="hex-seat-status-row">
                <span
                  className={`hex-presence-dot ${isOnline ? "is-online" : "is-offline"}`}
                  title={isOnline ? t("common.online") : t("common.offline")}
                />
                <span
                  style={{
                    color: seat.ready ? "var(--status-success-light)" : "var(--text-subtle)",
                    fontWeight: seat.ready ? 700 : 500
                  }}
                >
                  {seat.ready ? t("common.ready") : t("common.notReady")}
                </span>
              </div>
            </div>

            {isHost && !isSelf && room.status === "open" ? (
              <button
                type="button"
                className="hex-seat-kick-btn"
                onClick={() => {
                  playSfx("ui_click");
                  void kickPlayer(seatUserId);
                }}
                disabled={busy}
                aria-label={t("room.kick")}
                title={t("room.kick")}
              >
                <CloseIcon size={14} />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );

  const renderDockActions = (sticky = false): JSX.Element => {
    const readyPrimary = !isHost && mySeat !== null && !mySeat.ready;
    return (
      <div className={`hex-dock-actions${sticky ? " is-sticky" : ""}`}>
        {startBlockerText ? (
          <div className="hex-dock-status-hint">{startBlockerText}</div>
        ) : null}

        <div className="hex-dock-buttons">
          {!mySeat && room.status === "open" && firstOpenSeat ? (
            <button
              type="button"
              className="hex-btn-brass"
              onClick={() => {
                playSfx("ui_click");
                void joinSeat(room.id, firstOpenSeat.index);
              }}
              disabled={busy}
            >
              <UsersIcon size={16} />
              <span>{t("room.seatJoin")}</span>
            </button>
          ) : null}

          {mySeat && room.status === "open" ? (
            <button
              type="button"
              className={
                readyPrimary
                  ? "hex-btn-brass hex-room-ready-btn"
                  : `hex-btn-wood hex-room-ready-btn${mySeat.ready ? " is-active is-ready-sealed" : ""}`
              }
              onClick={() => {
                playSfx("ui_click");
                void toggleRoomReady(!mySeat.ready);
              }}
              disabled={busy}
            >
              <CheckIcon size={16} />
              <span>{mySeat.ready ? t("room.readyDone") : t("room.readyToggle")}</span>
            </button>
          ) : null}

          {isHost ? (
            <button
              type="button"
              className="hex-btn-brass"
              onClick={() => void handleLaunchMatch()}
              disabled={!canStartMatch}
              title={startBlockerText ?? t("room.startMatch")}
            >
              <ShipIcon size={18} />
              <span>{launching ? t("room.starting") : t("room.startMatch")}</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="hex-screen-layer">
      {copiedToast ? (
        <div className="hex-toast" role="status" aria-live="polite">
          <CheckIcon size={16} />
          <span>{t("room.codeCopied")}</span>
        </div>
      ) : null}

      <header className="hex-wood-panel hex-top-bar hex-room-topbar hex-interactive">
        <div className="hex-top-bar-group hex-top-bar-left">
          <button
            type="button"
            className="hex-btn-wood hex-room-leave-btn"
            onClick={() => {
              playSfx("ui_click");
              void leaveActiveRoom();
            }}
            disabled={busy}
            aria-label={t("room.leave")}
            title={t("room.leave")}
          >
            <span aria-hidden="true">←</span>
            <span className="hex-hide-mobile">{t("room.leave")}</span>
          </button>

          <div className="hex-brand-crest hex-hide-mobile-flex">
            <span className="hex-brand-crest-icon" aria-hidden="true">
              <CompassIcon size={17} />
            </span>
            <span className="hex-brand-crest-title hex-hide-mobile">{t("room.title")}</span>
          </div>
        </div>

        <button
          type="button"
          className="hex-chart-code-plaque"
          onClick={() => void handleCopyCode()}
          aria-label={`${t("room.copyCode")}: ${room.code}`}
          title={t("room.shareHint")}
        >
          <span className="hex-chart-code-label hex-hide-mobile">{t("room.codeLabel")}</span>
          <span className="hex-chart-code-value">{room.code}</span>
          <span className="hex-chart-code-copy-icon" aria-hidden="true">
            {copiedToast ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          </span>
        </button>

        <div className="hex-top-bar-group hex-top-bar-right">
          <MusicPlayerPill compact={isCompactRoom} />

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
            {muted ? <SoundOffIcon size={16} /> : <SoundOnIcon size={16} />}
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
        </div>
      </header>

      {isCompactRoom ? (
        <div className="hex-room-mobile-shell">
          <section
            className="hex-wood-panel hex-room-mobile-sheet hex-interactive"
            aria-label={t("room.title")}
          >
            <div className="hex-room-mobile-tabs" role="tablist" aria-label={t("room.title")}>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === "crew"}
                className={`hex-room-mobile-tab${mobileTab === "crew" ? " is-active" : ""}`}
                onClick={() => {
                  playSfx("ui_click");
                  setMobileTab("crew");
                }}
              >
                <UsersIcon size={15} />
                <span className="hex-num">
                  {t("room.seatsTitle", { count: occupiedCount, max: seatSlotCount })}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === "config"}
                className={`hex-room-mobile-tab${mobileTab === "config" ? " is-active" : ""}`}
                onClick={() => {
                  playSfx("ui_click");
                  setMobileTab("config");
                }}
              >
                <CompassIcon size={15} />
                <span>{isHost ? t("room.settingsTitle") : t("room.scenarioLabel")}</span>
              </button>
            </div>

            <div className="hex-room-mobile-body">
              {renderErrorBanner()}

              {mobileTab === "crew" ? (
                <>
                  <button
                    type="button"
                    className="hex-mobile-scenario-summary"
                    onClick={() => {
                      playSfx("ui_click");
                      setMobileTab("config");
                    }}
                  >
                    <div className="hex-mobile-scenario-thumb" aria-hidden="true">
                      <ScenarioIllustration
                        scenarioId={config.scenarioId}
                        title={activeScenarioTitle}
                      />
                    </div>
                    <div className="hex-mobile-scenario-info">
                      <span className="hex-mobile-scenario-title">{activeScenarioTitle}</span>
                      <div className="hex-mobile-scenario-tags">
                        <span className="hex-mini-tag">
                          {config.rulesFamily === "seafarers"
                            ? t("room.familySeafarers")
                            : t("room.familyBase")}
                        </span>
                        <span className="hex-mini-tag hex-num">
                          {vpTarget} {t("common.victoryPointsShort")}
                        </span>
                        <span className="hex-mini-tag hex-num">
                          {config.boardSize === "extended" ? "5–6p" : "3–4p"}
                        </span>
                      </div>
                    </div>
                    <span className="hex-mobile-scenario-cta">
                      {isHost ? t("room.changeScenario") : t("room.viewRules")} →
                    </span>
                  </button>

                  {renderSeatsList()}
                </>
              ) : (
                renderScenarioAndConfig()
              )}
            </div>

            {renderDockActions(true)}
          </section>
        </div>
      ) : (
        <div className="hex-chart-workspace">
          {/* Left Floating Chart Table: Visual Scenario Gallery + Explicit Game Config */}
          <aside
            className="hex-wood-panel hex-chart-left hex-interactive"
            aria-label={t("room.settingsTitle")}
          >
            {renderErrorBanner()}
            {renderScenarioAndConfig()}
          </aside>

          {/* Bottom-Right Floating Crew Seats & Launch Dock */}
          <div className="hex-chart-right">
            <section
              className="hex-wood-panel hex-chart-dock hex-interactive"
              aria-label={t("room.seatsTitle", { count: occupiedCount, max: seatSlotCount })}
            >
              <div className="hex-section-head">
                <h2
                  className="hex-section-title"
                  style={{ display: "inline-flex", alignItems: "center", gap: 7 }}
                >
                  <UsersIcon size={16} />
                  <span className="hex-num">
                    {t("room.seatsTitle", { count: occupiedCount, max: seatSlotCount })}
                  </span>
                </h2>
                <span className="hex-pill hex-pill-brass hex-num">
                  {seatSlotCount} {t("common.players")}
                </span>
              </div>

              {renderSeatsList()}
              {renderDockActions(false)}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
