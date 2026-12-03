import {
  useEffect,
  useState,
  type Dispatch,
  type ReactElement,
  type SetStateAction
} from "react";
import {
  RESOURCES,
  createEmptyResourceMap,
  isEmptyResourceMap,
  type MatchSnapshot,
  type Resource,
  type ResourceMap,
  type TradeOfferView
} from "@hexagonia/shared";
import { ResourceBadge } from "../../art/CardArt";
import { CloseIcon, TradeIcon } from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import { PLAYER_PALETTES } from "../../scene/artSpec";
import { hudStore, setOpenPanel } from "../../state/hudStore";
import { dispatchMatchAction, matchStore } from "../../state/matchStore";
import { useStore } from "../../state/store";

export interface TradePopoverProps {
  snapshot: MatchSnapshot;
}

type TradeTab = "maritime" | "players";

function ResourceQtyRow({ resources }: { resources: ResourceMap }): ReactElement {
  const { t } = useI18n();
  const entries = RESOURCES.filter((res) => resources[res] > 0);
  if (entries.length === 0) {
    return <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>{t("common.none")}</span>;
  }
  return (
    <span className="hex-trade-badge-group">
      {entries.map((res) => (
        <span
          key={res}
          className="hex-res-qty-pill tabular-nums"
          title={`${resources[res]} ${t(`resources.${res}`)}`}
        >
          <ResourceBadge resource={res} size={18} />
          <span>{resources[res]}</span>
        </span>
      ))}
    </span>
  );
}

function OfferRow({
  offer,
  snapshot,
  isBusy
}: {
  offer: TradeOfferView;
  snapshot: MatchSnapshot;
  isBusy: boolean;
}): ReactElement {
  const { t } = useI18n();
  const moves = snapshot.allowedMoves;
  const fromPlayer = snapshot.players.find((p) => p.id === offer.fromPlayerId) ?? null;
  const targetId = offer.toPlayerId ?? offer.targetPlayerId ?? null;
  const targetPlayer = targetId ? snapshot.players.find((p) => p.id === targetId) ?? null : null;

  const canAccept = moves.acceptableTradeOfferIds.includes(offer.id);
  const canDecline = moves.declineableTradeOfferIds.includes(offer.id);
  const canWithdraw = moves.withdrawableTradeOfferIds.includes(offer.id);

  const fromName = fromPlayer?.username ?? t("common.unknownPlayer");
  const targetLabel = targetPlayer ? targetPlayer.username : t("trade.openToAll");

  return (
    <div className="hex-trade-ribbon hex-surface-parchment">
      <div className="hex-trade-ribbon-info">
        <span className="hex-trade-ribbon-who">
          {fromPlayer ? (
            <span
              className="hex-color-dot"
              style={{ backgroundColor: PLAYER_PALETTES[fromPlayer.color].cssHex }}
            />
          ) : null}
          <span>{t("trade.fromTo", { from: fromName, to: targetLabel })}</span>
        </span>

        <span className="hex-trade-ribbon-flow">
          <ResourceQtyRow resources={offer.give} />
          <span className="hex-trade-arrow" aria-hidden="true">
            →
          </span>
          <ResourceQtyRow resources={offer.want} />
        </span>
      </div>

      <div className="hex-trade-ribbon-actions">
        {canAccept ? (
          <button
            type="button"
            className="hex-mini-btn is-accept"
            disabled={isBusy}
            onClick={() => {
              playSfx("ui_click");
              dispatchMatchAction({ type: "accept_trade_offer", tradeId: offer.id });
            }}
          >
            {t("trade.accept")}
          </button>
        ) : null}
        {canDecline ? (
          <button
            type="button"
            className="hex-mini-btn is-decline"
            disabled={isBusy}
            onClick={() => {
              playSfx("ui_click");
              dispatchMatchAction({ type: "decline_trade_offer", tradeId: offer.id });
            }}
          >
            {t("trade.decline")}
          </button>
        ) : null}
        {canWithdraw ? (
          <button
            type="button"
            className="hex-mini-btn is-neutral"
            disabled={isBusy}
            onClick={() => {
              playSfx("ui_click");
              dispatchMatchAction({ type: "withdraw_trade_offer", tradeId: offer.id });
            }}
          >
            {t("trade.withdraw")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function TradePopover({ snapshot }: TradePopoverProps): ReactElement | null {
  const { t } = useI18n();
  const openPanel = useStore(hudStore, (s) => s.openPanel);
  const pendingActionType = useStore(matchStore, (s) => s.pendingActionType);
  const isOpen = openPanel === "trade";
  const isBusy = pendingActionType !== null;

  const moves = snapshot.allowedMoves;
  const me = snapshot.players.find((p) => p.id === snapshot.you) ?? null;
  const myResources: ResourceMap = me?.resources ?? createEmptyResourceMap();
  const isCurrentPlayer = snapshot.you === snapshot.currentPlayerId;

  const [activeTab, setActiveTab] = useState<TradeTab>("maritime");
  const [maritimeGive, setMaritimeGive] = useState<Resource | null>(null);
  const [maritimeReceive, setMaritimeReceive] = useState<Resource | null>(null);

  const [offerGive, setOfferGive] = useState<ResourceMap>(() => createEmptyResourceMap());
  const [offerWant, setOfferWant] = useState<ResourceMap>(() => createEmptyResourceMap());
  const [targetPlayerId, setTargetPlayerId] = useState<string | null>(null);

  // Map resource -> maritime ratio (fallback 4)
  const rateByResource = new Map<Resource, number>();
  for (const res of RESOURCES) {
    rateByResource.set(res, 4);
  }
  for (const rate of moves.maritimeRates) {
    rateByResource.set(rate.resource, rate.ratio);
  }

  // Keep selected tab & maritime selections sensible as state changes
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    if (activeTab === "maritime" && !moves.canMaritimeTrade && moves.canCreateTradeOffer) {
      setActiveTab("players");
    } else if (activeTab === "players" && !moves.canCreateTradeOffer && moves.canMaritimeTrade) {
      setActiveTab("maritime");
    }
  }, [isOpen, activeTab, moves.canMaritimeTrade, moves.canCreateTradeOffer]);

  useEffect(() => {
    if (!isCurrentPlayer) {
      setTargetPlayerId(snapshot.currentPlayerId);
    }
  }, [isCurrentPlayer, snapshot.currentPlayerId]);

  // Clamp offerGive against latest hand counts
  useEffect(() => {
    setOfferGive((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const res of RESOURCES) {
        const clamped = Math.min(prev[res], myResources[res]);
        if (clamped !== prev[res]) {
          next[res] = clamped;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [myResources.brick, myResources.lumber, myResources.ore, myResources.grain, myResources.wool]);

  const effectiveGive: Resource | null = (() => {
    if (maritimeGive) {
      const r = rateByResource.get(maritimeGive) ?? 4;
      if (myResources[maritimeGive] >= r) {
        return maritimeGive;
      }
    }
    for (const res of RESOURCES) {
      const r = rateByResource.get(res) ?? 4;
      if (myResources[res] >= r) {
        return res;
      }
    }
    return null;
  })();

  const effectiveReceive: Resource | null = (() => {
    if (
      maritimeReceive &&
      maritimeReceive !== effectiveGive &&
      snapshot.bank[maritimeReceive] > 0
    ) {
      return maritimeReceive;
    }
    for (const res of RESOURCES) {
      if (res !== effectiveGive && snapshot.bank[res] > 0) {
        return res;
      }
    }
    return null;
  })();

  const effectiveGiveRatio = effectiveGive ? (rateByResource.get(effectiveGive) ?? 4) : 4;
  const canExecuteMaritime =
    moves.canMaritimeTrade &&
    effectiveGive !== null &&
    effectiveReceive !== null &&
    myResources[effectiveGive] >= effectiveGiveRatio &&
    snapshot.bank[effectiveReceive] > 0;

  const handleExecuteMaritime = (): void => {
    if (!canExecuteMaritime || !effectiveGive || !effectiveReceive) {
      return;
    }
    playSfx("ui_click");
    const receiveMap = createEmptyResourceMap();
    receiveMap[effectiveReceive] = 1;
    dispatchMatchAction({
      type: "maritime_trade",
      give: effectiveGive,
      giveCount: effectiveGiveRatio,
      receive: receiveMap
    });
  };

  const adjustStepper = (
    setter: Dispatch<SetStateAction<ResourceMap>>,
    res: Resource,
    delta: number,
    max: number
  ): void => {
    playSfx("ui_click");
    setter((prev) => ({
      ...prev,
      [res]: Math.max(0, Math.min(max, prev[res] + delta))
    }));
  };

  const canSendPlayerOffer =
    moves.canCreateTradeOffer &&
    (!isEmptyResourceMap(offerGive) || !isEmptyResourceMap(offerWant));

  const handleSendPlayerOffer = (): void => {
    if (!canSendPlayerOffer) {
      return;
    }
    playSfx("ui_click");
    const effectiveTarget = isCurrentPlayer ? targetPlayerId : snapshot.currentPlayerId;
    dispatchMatchAction({
      type: "create_trade_offer",
      toPlayerId: effectiveTarget,
      give: offerGive,
      want: offerWant
    });
    setOfferGive(createEmptyResourceMap());
    setOfferWant(createEmptyResourceMap());
  };

  const opponents = snapshot.players.filter((p) => p.id !== snapshot.you);

  return (
    <>
      {/* Always-visible Floating Trade Offer Ribbons when Trade Popover is closed */}
      {!isOpen && snapshot.tradeOffers.length > 0 ? (
        <div className="hex-trade-ribbons" role="region" aria-label={t("trade.activeOffers")}>
          {snapshot.tradeOffers.map((offer) => (
            <OfferRow key={offer.id} offer={offer} snapshot={snapshot} isBusy={isBusy} />
          ))}
        </div>
      ) : null}

      {/* Trade Popover Sheet */}
      {isOpen ? (
        <section
          className="hex-trade-popover hex-surface-parchment"
          role="dialog"
          aria-label={t("trade.title")}
        >
          <header className="hex-sheet-header">
            <h2 className="hex-sheet-title">
              <TradeIcon size={18} />
              <span>{t("trade.title")}</span>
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

          <div className="hex-tabs-bar" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "maritime"}
              className={`hex-tab-btn${activeTab === "maritime" ? " is-active" : ""}`}
              onClick={() => {
                playSfx("ui_click");
                setActiveTab("maritime");
              }}
            >
              {t("trade.tabMaritime")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "players"}
              className={`hex-tab-btn${activeTab === "players" ? " is-active" : ""}`}
              onClick={() => {
                playSfx("ui_click");
                setActiveTab("players");
              }}
            >
              {t("trade.tabPlayers")}
              {snapshot.tradeOffers.length > 0 ? ` (${snapshot.tradeOffers.length})` : ""}
            </button>
          </div>

          <div className="hex-sheet-body">
            {snapshot.tradeOffers.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="hex-section-label">{t("trade.activeOffers")}</div>
                {snapshot.tradeOffers.map((offer) => (
                  <OfferRow key={offer.id} offer={offer} snapshot={snapshot} isBusy={isBusy} />
                ))}
              </div>
            ) : null}

            {activeTab === "maritime" ? (
              <>
                <div>
                  <div className="hex-section-label">{t("trade.giveResource")}</div>
                  <div className="hex-maritime-grid">
                    {RESOURCES.map((res) => {
                      const ratio = rateByResource.get(res) ?? 4;
                      const owned = myResources[res];
                      const affordable = moves.canMaritimeTrade && owned >= ratio;
                      const selected = effectiveGive === res;
                      return (
                        <button
                          key={res}
                          type="button"
                          className={`hex-maritime-tile${selected ? " is-selected" : ""}`}
                          disabled={!affordable}
                          onClick={() => {
                            playSfx("ui_click");
                            setMaritimeGive(res);
                          }}
                          title={`${t(`resources.${res}`)} (${t("trade.maritimeRate", { ratio })})`}
                        >
                          <ResourceBadge resource={res} size={28} />
                          <span
                            className={`hex-maritime-ratio tabular-nums${ratio < 4 ? " is-harbor" : ""}`}
                          >
                            {t("ports.rate", { ratio })}
                          </span>
                          <span className="hex-maritime-stock tabular-nums">
                            {owned}/{ratio}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="hex-section-label">{t("trade.receiveResource")}</div>
                  <div className="hex-maritime-grid">
                    {RESOURCES.map((res) => {
                      const bankQty = snapshot.bank[res];
                      const selectable =
                        moves.canMaritimeTrade && res !== effectiveGive && bankQty > 0;
                      const selected = effectiveReceive === res;
                      return (
                        <button
                          key={res}
                          type="button"
                          className={`hex-maritime-tile${selected ? " is-selected" : ""}`}
                          disabled={!selectable}
                          onClick={() => {
                            playSfx("ui_click");
                            setMaritimeReceive(res);
                          }}
                          title={t("trade.bankStock", { count: bankQty })}
                        >
                          <ResourceBadge resource={res} size={28} />
                          <span style={{ fontSize: 10.5, fontWeight: 700 }}>
                            {t(`resources.${res}`)}
                          </span>
                          <span className="hex-maritime-stock tabular-nums">{bankQty}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="hex-sheet-footer">
                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-secondary)" }}>
                    {effectiveGive && effectiveReceive
                      ? `${effectiveGiveRatio} ${t(`resources.${effectiveGive}`)} → 1 ${t(`resources.${effectiveReceive}`)}`
                      : t("trade.maritimeTitle")}
                  </span>
                  <button
                    type="button"
                    className="hex-btn-brass"
                    style={{ padding: "8px 16px", borderRadius: "var(--radius-sm)", fontSize: 12.5 }}
                    disabled={!canExecuteMaritime || isBusy}
                    onClick={handleExecuteMaritime}
                  >
                    {t("trade.executeMaritime")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="hex-section-label">{t("trade.give")}</div>
                  <div className="hex-stepper-grid">
                    {RESOURCES.map((res) => {
                      const qty = offerGive[res];
                      const maxOwned = myResources[res];
                      return (
                        <div
                          key={res}
                          className={`hex-stepper-card${qty > 0 ? " has-value" : ""}`}
                        >
                          <ResourceBadge resource={res} size={24} title={t(`resources.${res}`)} />
                          <div className="hex-stepper-controls tabular-nums">
                            <button
                              type="button"
                              className="hex-step-btn"
                              disabled={qty <= 0}
                              onClick={() => adjustStepper(setOfferGive, res, -1, maxOwned)}
                              aria-label={`- ${t(`resources.${res}`)}`}
                            >
                              −
                            </button>
                            <span className="hex-step-val">{qty}</span>
                            <button
                              type="button"
                              className="hex-step-btn"
                              disabled={qty >= maxOwned}
                              onClick={() => adjustStepper(setOfferGive, res, 1, maxOwned)}
                              aria-label={`+ ${t(`resources.${res}`)}`}
                            >
                              +
                            </button>
                          </div>
                          <span className="hex-maritime-stock tabular-nums">/ {maxOwned}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="hex-section-label">{t("trade.want")}</div>
                  <div className="hex-stepper-grid">
                    {RESOURCES.map((res) => {
                      const qty = offerWant[res];
                      return (
                        <div
                          key={res}
                          className={`hex-stepper-card${qty > 0 ? " has-value" : ""}`}
                        >
                          <ResourceBadge resource={res} size={24} title={t(`resources.${res}`)} />
                          <div className="hex-stepper-controls tabular-nums">
                            <button
                              type="button"
                              className="hex-step-btn"
                              disabled={qty <= 0}
                              onClick={() => adjustStepper(setOfferWant, res, -1, 9)}
                              aria-label={`- ${t(`resources.${res}`)}`}
                            >
                              −
                            </button>
                            <span className="hex-step-val">{qty}</span>
                            <button
                              type="button"
                              className="hex-step-btn"
                              disabled={qty >= 9}
                              onClick={() => adjustStepper(setOfferWant, res, 1, 9)}
                              aria-label={`+ ${t(`resources.${res}`)}`}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="hex-target-pills">
                  {isCurrentPlayer ? (
                    <>
                      <button
                        type="button"
                        className={`hex-target-pill${targetPlayerId === null ? " is-selected" : ""}`}
                        onClick={() => {
                          playSfx("ui_click");
                          setTargetPlayerId(null);
                        }}
                      >
                        {t("trade.targetAll")}
                      </button>
                      {opponents.map((opp) => (
                        <button
                          key={opp.id}
                          type="button"
                          className={`hex-target-pill${targetPlayerId === opp.id ? " is-selected" : ""}`}
                          onClick={() => {
                            playSfx("ui_click");
                            setTargetPlayerId(opp.id);
                          }}
                        >
                          <span
                            className="hex-color-dot"
                            style={{ backgroundColor: PLAYER_PALETTES[opp.color].cssHex }}
                          />
                          <span>{t("trade.targetPlayer", { player: opp.username })}</span>
                        </button>
                      ))}
                    </>
                  ) : (
                    (() => {
                      const active = snapshot.players.find(
                        (p) => p.id === snapshot.currentPlayerId
                      );
                      return active ? (
                        <span className="hex-target-pill is-selected">
                          <span
                            className="hex-color-dot"
                            style={{ backgroundColor: PLAYER_PALETTES[active.color].cssHex }}
                          />
                          <span>{t("trade.targetPlayer", { player: active.username })}</span>
                        </span>
                      ) : null;
                    })()
                  )}
                </div>

                <div className="hex-sheet-footer">
                  <button
                    type="button"
                    className="hex-btn-parchment"
                    style={{ padding: "7px 12px", borderRadius: "var(--radius-sm)", fontSize: 12 }}
                    onClick={() => {
                      playSfx("ui_click");
                      setOfferGive(createEmptyResourceMap());
                      setOfferWant(createEmptyResourceMap());
                    }}
                  >
                    {t("common.reset")}
                  </button>
                  <button
                    type="button"
                    className="hex-btn-brass"
                    style={{ padding: "8px 16px", borderRadius: "var(--radius-sm)", fontSize: 12.5 }}
                    disabled={!canSendPlayerOffer || isBusy}
                    onClick={handleSendPlayerOffer}
                  >
                    {t("trade.sendOffer")}
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
