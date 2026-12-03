import { useEffect, useMemo, useState, type JSX } from "react";
import {
  BUILD_COSTS,
  RESOURCES,
  listScenarioCatalogEntries,
  type BuildCostKey,
  type Resource,
  type ScenarioId,
  type WonderId,
  type WonderRequirementId
} from "@hexagonia/shared";
import { ResourceBadge } from "../../art/CardArt";
import {
  BookIcon,
  CityIcon,
  CloseIcon,
  CompassIcon,
  DevCardIcon,
  RoadIcon,
  SettlementIcon,
  ShipIcon,
  WonderIcon
} from "../../art/PieceIcons";
import { ScenarioIllustration, WonderEmblem } from "../../art/ScenarioArt";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import "../styles/screens.css";

export interface CodexModalProps {
  onClose: () => void;
  initialScenarioId?: ScenarioId;
}

type CodexTab = "scenarios" | "wonders_costs" | "controls";

interface WonderReferenceEntry {
  readonly wonderId: WonderId;
  readonly requirementId: WonderRequirementId;
  readonly cost: Partial<Record<Resource, number>>;
  readonly extendedOnly: boolean;
}

const OFFICIAL_WONDERS: readonly WonderReferenceEntry[] = [
  {
    wonderId: "great_wall",
    requirementId: "great_wall_marker",
    cost: { brick: 3, lumber: 1, grain: 1 },
    extendedOnly: false
  },
  {
    wonderId: "great_bridge",
    requirementId: "great_bridge_marker",
    cost: { lumber: 3, wool: 1, grain: 1 },
    extendedOnly: false
  },
  {
    wonderId: "grand_monument",
    requirementId: "city_at_port_with_long_route",
    cost: { grain: 3, ore: 2 },
    extendedOnly: false
  },
  {
    wonderId: "grand_theater",
    requirementId: "two_cities",
    cost: { brick: 1, lumber: 1, wool: 3 },
    extendedOnly: false
  },
  {
    wonderId: "grand_castle",
    requirementId: "city_and_six_vp",
    cost: { brick: 1, grain: 1, ore: 3 },
    extendedOnly: false
  },
  {
    wonderId: "lighthouse",
    requirementId: "lighthouse_marker",
    cost: { lumber: 3, wool: 1, grain: 1 },
    extendedOnly: true
  },
  {
    wonderId: "great_library",
    requirementId: "two_cities",
    cost: { brick: 1, lumber: 1, wool: 3 },
    extendedOnly: true
  }
];

const BUILD_COST_ORDER: readonly BuildCostKey[] = [
  "road",
  "ship",
  "settlement",
  "city",
  "development"
];

function formatPlayerRange(playerCounts: readonly number[]): string {
  const first = playerCounts[0];
  const last = playerCounts[playerCounts.length - 1];
  if (first === undefined || last === undefined) {
    return "3–6";
  }
  return first === last ? `${first}` : `${first}–${last}`;
}

function renderBuildCostIcon(key: BuildCostKey): JSX.Element {
  switch (key) {
    case "road":
      return <RoadIcon size={18} />;
    case "ship":
      return <ShipIcon size={18} />;
    case "settlement":
      return <SettlementIcon size={18} />;
    case "city":
      return <CityIcon size={18} />;
    case "development":
      return <DevCardIcon size={18} />;
  }
}

function getBuildCostTitleKey(key: BuildCostKey): string {
  switch (key) {
    case "road":
      return "actions.buildRoad";
    case "ship":
      return "actions.buildShip";
    case "settlement":
      return "actions.buildSettlement";
    case "city":
      return "actions.buildCity";
    case "development":
      return "actions.buyDevCard";
  }
}

function formatKeyBindingAction(raw: string): string {
  const separatorIndex = raw.indexOf(" — ");
  return separatorIndex >= 0 ? raw.slice(separatorIndex + 3) : raw;
}

export function CodexModal({ onClose, initialScenarioId }: CodexModalProps): JSX.Element {
  const { t, getHighlights } = useI18n();
  const scenarios = useMemo(() => listScenarioCatalogEntries(), []);

  const [tab, setTab] = useState<CodexTab>("scenarios");
  const [selectedScenarioId, setSelectedScenarioId] = useState<ScenarioId>(
    () => initialScenarioId ?? scenarios[0]?.id ?? "base.standard"
  );

  useEffect(() => {
    if (initialScenarioId) {
      setSelectedScenarioId(initialScenarioId);
      setTab("scenarios");
    }
  }, [initialScenarioId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeScenario =
    scenarios.find((entry) => entry.id === selectedScenarioId) ?? scenarios[0];

  const renderCostChips = (cost: Partial<Record<Resource, number>>): JSX.Element => (
    <div className="hex-resource-chips">
      {RESOURCES.map((resource) => {
        const count = cost[resource] ?? 0;
        if (count <= 0) {
          return null;
        }
        const label = t(`resources.${resource}`);
        return (
          <span key={resource} className="hex-resource-chip">
            <ResourceBadge resource={resource} size={22} title={label} />
            <span>
              {count}× {label}
            </span>
          </span>
        );
      })}
    </div>
  );

  return (
    <div
      className="hex-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          playSfx("ui_click");
          onClose();
        }
      }}
    >
      <section
        className="hex-wood-panel hex-modal-dialog is-wide"
        role="dialog"
        aria-modal="true"
        aria-label={t("codex.title")}
      >
        <header className="hex-modal-header">
          <div className="hex-modal-title-group">
            <span className="hex-brand-crest-icon" aria-hidden="true">
              <BookIcon size={18} />
            </span>
            <div>
              <h2 className="hex-modal-title">{t("codex.title")}</h2>
              <p className="hex-modal-subtitle">{t("codex.subtitle")}</p>
            </div>
          </div>

          <button
            type="button"
            className="hex-icon-btn"
            onClick={() => {
              playSfx("ui_click");
              onClose();
            }}
            aria-label={t("common.close")}
            title={t("common.close")}
          >
            <CloseIcon size={17} />
          </button>
        </header>

        <nav className="hex-modal-tabs" role="tablist" aria-label={t("codex.title")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "scenarios"}
            className={`hex-tab-btn${tab === "scenarios" ? " is-active" : ""}`}
            onClick={() => {
              playSfx("ui_click");
              setTab("scenarios");
            }}
          >
            <CompassIcon size={15} />
            <span>{t("codex.tabs.scenarios")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "wonders_costs"}
            className={`hex-tab-btn${tab === "wonders_costs" ? " is-active" : ""}`}
            onClick={() => {
              playSfx("ui_click");
              setTab("wonders_costs");
            }}
          >
            <WonderIcon size={15} />
            <span>
              {t("codex.tabs.wonders")} &amp; {t("codex.tabs.costs")}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "controls"}
            className={`hex-tab-btn${tab === "controls" ? " is-active" : ""}`}
            onClick={() => {
              playSfx("ui_click");
              setTab("controls");
            }}
          >
            <BookIcon size={15} />
            <span>{t("codex.tabs.controls")}</span>
          </button>
        </nav>

        <div className="hex-modal-body">
          {/* Tab 1: Official Scenarios Guide */}
          {tab === "scenarios" && activeScenario ? (
            <div className="hex-codex-scenarios">
              <div className="hex-codex-scenario-nav" role="listbox" aria-label={t("codex.tabs.scenarios")}>
                {scenarios.map((entry) => {
                  const selected = entry.id === activeScenario.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`hex-codex-nav-btn${selected ? " is-selected" : ""}`}
                      onClick={() => {
                        playSfx("ui_click");
                        setSelectedScenarioId(entry.id);
                      }}
                    >
                      <span>{t(`scenarios.${entry.id}.title`)}</span>
                      <span className="hex-mini-tag">{formatPlayerRange(entry.playerCounts)}p</span>
                    </button>
                  );
                })}
              </div>

              <article className="hex-parchment-panel hex-codex-detail">
                <div className="hex-codex-detail-hero">
                  <ScenarioIllustration
                    scenarioId={activeScenario.id}
                    title={t(`scenarios.${activeScenario.id}.title`)}
                  />
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                      <span className="hex-pill hex-pill-parchment">
                        {activeScenario.rulesFamily === "seafarers"
                          ? t("lobby.rulesBadgeSeafarers")
                          : t("lobby.rulesBadgeBase")}
                      </span>
                      <span className="hex-pill hex-pill-parchment hex-num">
                        {formatPlayerRange(activeScenario.playerCounts)} {t("common.players")}
                      </span>
                      <span className="hex-pill hex-pill-parchment hex-num">
                        {activeScenario.defaultVictoryPointsToWin} {t("common.victoryPointsShort")}
                      </span>
                    </div>

                    <h3 className="hex-serif" style={{ margin: 0, fontSize: 22 }}>
                      {t(`scenarios.${activeScenario.id}.title`)}
                    </h3>
                    <p style={{ margin: 0, fontSize: 13.5, fontStyle: "italic", color: "var(--ink-secondary)" }}>
                      {t(`scenarios.${activeScenario.id}.tagline`)}
                    </p>
                  </div>
                </div>

                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: "var(--ink-primary)" }}>
                  {t(`scenarios.${activeScenario.id}.summary`)}
                </p>

                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: "var(--radius-sm)",
                    background: "rgba(var(--wada-ocher-rgb), 0.22)",
                    border: "1px solid rgba(var(--wada-sienna-rgb), 0.42)",
                    fontSize: 13,
                    fontWeight: 700,
                    color: "var(--ink-primary)"
                  }}
                >
                  {t("codex.victoryGoal")}: {t(`scenarios.${activeScenario.id}.victory`)}
                </div>

                <div>
                  <h4 className="hex-serif" style={{ margin: "0 0 6px", fontSize: 14, color: "var(--ink-secondary)" }}>
                    {t("codex.scenarioRulesTitle")}
                  </h4>
                  <ul className="hex-codex-highlights">
                    {getHighlights(activeScenario.id).map((highlight, idx) => (
                      <li key={idx}>{highlight}</li>
                    ))}
                  </ul>
                </div>
              </article>
            </div>
          ) : null}

          {/* Tab 2: Build Costs & All 7 Official Wonders */}
          {tab === "wonders_costs" ? (
            <>
              <div>
                <h3 className="hex-section-title" style={{ marginBottom: 10 }}>
                  {t("codex.costsTitle")}
                </h3>
                <div className="hex-costs-grid">
                  {BUILD_COST_ORDER.map((costKey) => (
                    <div key={costKey} className="hex-parchment-panel hex-cost-card">
                      <div className="hex-cost-head">
                        {renderBuildCostIcon(costKey)}
                        <span>{t(getBuildCostTitleKey(costKey))}</span>
                      </div>
                      {renderCostChips(BUILD_COSTS[costKey])}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="hex-section-title" style={{ marginBottom: 10 }}>
                  {t("codex.tabs.wonders")} (7)
                </h3>
                <div className="hex-wonders-grid">
                  {OFFICIAL_WONDERS.map((wonder) => {
                    const wonderName = t(`wonders.${wonder.wonderId}.name`);
                    return (
                      <article key={wonder.wonderId} className="hex-parchment-panel hex-wonder-card">
                        <div className="hex-wonder-head">
                          <WonderEmblem
                            wonderId={wonder.wonderId}
                            size={46}
                            title={wonderName}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <h4 className="hex-wonder-name">{wonderName}</h4>
                              {wonder.extendedOnly ? (
                                <span className="hex-pill hex-pill-parchment hex-num">5–6p</span>
                              ) : null}
                            </div>
                            <p className="hex-wonder-flavor">{t(`wonders.${wonder.wonderId}.flavor`)}</p>
                          </div>
                        </div>

                        <div className="hex-wonder-req">
                          <strong>{t("wonders.requirement")}:</strong>{" "}
                          {t(`wonders.requirements.${wonder.requirementId}`)}
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--ink-muted)" }}>
                            {t("wonders.cost")}
                          </span>
                          {renderCostChips(wonder.cost)}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}

          {/* Tab 3: Controls, Hotkeys & Tabletop Basics */}
          {tab === "controls" ? (
            <>
              <div>
                <h3 className="hex-section-title" style={{ marginBottom: 10 }}>
                  {t("codex.controlsTitle")}
                </h3>
                <div className="hex-controls-grid">
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">1</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.road"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">2</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.ship"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">3</span>
                    <span>{t("actions.moveShip")}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">4</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.settlement"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">5</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.city"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">6</span>
                    <span>{t("actions.buyDevCard")}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">T</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.trade"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">Space</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.roll"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">E</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.endTurn"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">C</span>
                    <span>{t("hud.cameraPreset")}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">Esc</span>
                    <span>{formatKeyBindingAction(t("codex.keyBindings.cancel"))}</span>
                  </div>
                  <div className="hex-keybind-row">
                    <span className="hex-keycap">3D</span>
                    <span>{t("codex.keyBindings.camera")}</span>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="hex-section-title" style={{ marginBottom: 10 }}>
                  {t("codex.tabs.basics")} &amp; {t("codex.seafarersTitle")}
                </h3>
                <div className="hex-basics-grid">
                  <div className="hex-parchment-panel hex-basic-card">{t("codex.basics.turnFlow")}</div>
                  <div className="hex-parchment-panel hex-basic-card">{t("codex.basics.routes")}</div>
                  <div className="hex-parchment-panel hex-basic-card">{t("codex.basics.shipMove")}</div>
                  <div className="hex-parchment-panel hex-basic-card">{t("codex.basics.trade")}</div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}
