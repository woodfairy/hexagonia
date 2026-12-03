import type {
  PortType,
  ScenarioId,
  TileOccupant,
  TileTerrain
} from "@hexagonia/shared";
import type { CameraPreset } from "./settingsStore";
import { createStore } from "./store";

export type BuildTool =
  | "none"
  | "road"
  | "ship"
  | "move_ship"
  | "settlement"
  | "city"
  | "port_token"
  | "fortress";

export type OpenHudPanel =
  | "none"
  | "trade"
  | "scenario"
  | "settings"
  | "codex"
  | "admin"
  | "dev_year_of_plenty"
  | "dev_monopoly";

export interface HoveredBoardTarget {
  kind: "tile" | "vertex" | "edge" | "pirate_frame";
  id: string;
  screenX: number;
  screenY: number;
}

export interface CoastalRoutePrompt {
  edgeId: string;
  mode: "initial" | "free" | "build";
  screenX: number;
  screenY: number;
}

export interface StealTargetPrompt {
  occupant: TileOccupant;
  tileId: string;
  targetPlayerIds: string[];
  pirateStealTypes?: ("resource" | "cloth")[];
}

export interface NewWorldBrushState {
  mode: "tile" | "token" | "port";
  terrain: TileTerrain;
  token: number;
  portType: PortType;
}

export interface CameraRequest {
  seq: number;
  preset?: CameraPreset;
  focusTileId?: string;
  reset?: boolean;
}

export interface HudState {
  activeTool: BuildTool;
  selectedShipEdgeId: string | null;
  selectedPortTokenType: PortType | null;
  robberMoveMode: TileOccupant;
  stealPrompt: StealTargetPrompt | null;
  coastalPrompt: CoastalRoutePrompt | null;
  hoveredTarget: HoveredBoardTarget | null;
  openPanel: OpenHudPanel;
  cameraRequest: CameraRequest | null;
  showcaseMode: boolean;
  previewScenarioId: ScenarioId;
  previewPlayerCount: number;
  newWorldBrush: NewWorldBrushState;
}

function isShowcaseUrl(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get("showcase") === "3d";
}

export const hudStore = createStore<HudState>({
  activeTool: "none",
  selectedShipEdgeId: null,
  selectedPortTokenType: null,
  robberMoveMode: "robber",
  stealPrompt: null,
  coastalPrompt: null,
  hoveredTarget: null,
  openPanel: "none",
  cameraRequest: null,
  showcaseMode: isShowcaseUrl(),
  previewScenarioId: "seafarers.heading_for_new_shores",
  previewPlayerCount: 4,
  newWorldBrush: {
    mode: "tile",
    terrain: "lumber",
    token: 6,
    portType: "generic"
  }
});

let cameraSeq = 0;

export function setBuildTool(tool: BuildTool): void {
  hudStore.setState((prev) => ({
    ...prev,
    activeTool: prev.activeTool === tool ? "none" : tool,
    selectedShipEdgeId: null,
    coastalPrompt: null
  }));
}

export function clearTransientSelection(): void {
  hudStore.setState({
    activeTool: "none",
    selectedShipEdgeId: null,
    selectedPortTokenType: null,
    coastalPrompt: null,
    stealPrompt: null
  });
}

export function setOpenPanel(panel: OpenHudPanel): void {
  hudStore.setState((prev) => ({
    ...prev,
    openPanel: prev.openPanel === panel ? "none" : panel
  }));
}

export function requestCamera(req: Omit<CameraRequest, "seq">): void {
  cameraSeq += 1;
  hudStore.setState({
    cameraRequest: {
      seq: cameraSeq,
      ...req
    }
  });
}

export function setPreviewScenario(scenarioId: ScenarioId, playerCount?: number): void {
  hudStore.setState((prev) => ({
    ...prev,
    previewScenarioId: scenarioId,
    ...(playerCount !== undefined ? { previewPlayerCount: playerCount } : {})
  }));
}

export function setShowcaseMode(enabled: boolean): void {
  hudStore.setState({ showcaseMode: enabled });
}
