import { useMemo } from "react";
import { SCENARIO_IDS, type ScenarioId } from "@hexagonia/shared";
import { GameCanvas } from "../scene/GameCanvas";
import type { SceneInteractionCallbacks } from "../scene/artSpec";
import { hudStore, requestCamera, setPreviewScenario, setShowcaseMode } from "../state/hudStore";
import { useStore } from "../state/store";

export function GameShell() {
  const showcaseMode = useStore(hudStore, (s) => s.showcaseMode);
  const previewScenarioId = useStore(hudStore, (s) => s.previewScenarioId);

  const callbacks = useMemo<SceneInteractionCallbacks>(
    () => ({
      onClickVertex: () => {},
      onClickEdge: () => {},
      onClickTile: () => {},
      onClickPirateFrame: () => {},
      onHoverTarget: () => {}
    }),
    []
  );

  const mode = showcaseMode ? "showcase" : "room_preview";

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <GameCanvas mode={mode} callbacks={callbacks} />
      <div
        style={{
          position: "fixed",
          top: 16,
          left: 16,
          zIndex: 20,
          display: "flex",
          gap: 8,
          alignItems: "center",
          padding: "8px 14px",
          borderRadius: "var(--radius-md)",
          background: "var(--wood-glass)",
          border: "var(--border-brass)",
          boxShadow: "var(--shadow-panel)",
          backdropFilter: "blur(10px)"
        }}
      >
        <strong style={{ fontFamily: "var(--font-display)", color: "var(--brass-bright)", letterSpacing: "0.04em" }}>
          HEXAGONIA 3D
        </strong>
        <button
          type="button"
          onClick={() => setShowcaseMode(!showcaseMode)}
          style={{
            padding: "5px 10px",
            borderRadius: "var(--radius-xs)",
            background: showcaseMode ? "var(--brass-base)" : "var(--wood-mid)",
            color: showcaseMode ? "var(--ink-primary)" : "var(--text-light)",
            fontWeight: 600,
            fontSize: 12
          }}
        >
          {showcaseMode ? "3D Showcase" : "Scenario Preview"}
        </button>
        {!showcaseMode && (
          <select
            value={previewScenarioId}
            onChange={(e) => setPreviewScenario(e.target.value as ScenarioId, 4)}
            style={{
              padding: "4px 8px",
              borderRadius: "var(--radius-xs)",
              background: "var(--wood-dark)",
              color: "var(--text-light)",
              border: "var(--border-brass)",
              fontSize: 12
            }}
          >
            {SCENARIO_IDS.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={() => requestCamera({ preset: "isometric" })}
          style={{ padding: "4px 8px", fontSize: 12, color: "var(--text-warm)" }}
        >
          Iso
        </button>
        <button
          type="button"
          onClick={() => requestCamera({ preset: "tactical" })}
          style={{ padding: "4px 8px", fontSize: 12, color: "var(--text-warm)" }}
        >
          Top
        </button>
        <button
          type="button"
          onClick={() => requestCamera({ preset: "dramatic" })}
          style={{ padding: "4px 8px", fontSize: 12, color: "var(--text-warm)" }}
        >
          Low
        </button>
      </div>
    </div>
  );
}
