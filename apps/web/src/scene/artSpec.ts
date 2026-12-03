import type * as THREE from "three";
import type {
  BoardSiteView,
  BoardView,
  EdgeView,
  MatchEvent,
  MatchSnapshot,
  PlayerColor,
  PortType,
  PortView,
  ScenarioId,
  ScenarioMarkerView,
  TileOccupant,
  TileTerrain,
  TileView,
  VertexView,
  WonderId
} from "@hexagonia/shared";
import type { CameraPreset, QualityTier } from "../state/settingsStore";

/**
 * Hexagonia Greenfield 3D Art & Scale Specification.
 * Single source of truth shared between SceneEngine, OceanAndSky, BiomeFactory,
 * PieceFactory, WorldEntities, EffectsManager, and ShowcaseBoard.
 */

// Backend board.ts emits raw coords scaled by X_SCALE=4.8, Y_SCALE=4.2 around unit HEX_RADIUS=1.
export const BACKEND_X_SCALE = 4.8;
export const BACKEND_Y_SCALE = 4.2;

// World-space regular pointy-top hexagon geometry (true equal sides, zero distortion).
export const HEX_RADIUS = 1.65;
export const HEX_INNER_RADIUS = HEX_RADIUS * (Math.sqrt(3) / 2);
export const HEX_EDGE_LENGTH = HEX_RADIUS;
export const HEX_GAP_FACTOR = 0.992;

// Vertical elevation bands (Y-up world space)
export const WATER_LEVEL_Y = 0.0;
export const SEA_BED_Y = -0.55;
export const COAST_BEACH_Y = 0.07;
export const LAND_SURFACE_Y = 0.22;
export const LAND_SKIRT_BOTTOM_Y = -0.34;
export const ROAD_SURFACE_Y = 0.255;
export const SHIP_WATER_Y = 0.035;
export const BUILDING_BASE_Y = 0.23;
export const TOKEN_BASE_Y = 0.27;
export const FOG_CLOUD_Y = 0.42;

export interface WorldPoint2D {
  x: number;
  z: number;
}

export interface BoardOrigin {
  centerX: number;
  centerZ: number;
  radius: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function rawToUnshiftedWorld(rawX: number, rawY: number): WorldPoint2D {
  return {
    x: (rawX / BACKEND_X_SCALE) * HEX_RADIUS,
    z: (rawY / BACKEND_Y_SCALE) * HEX_RADIUS
  };
}

export function computeBoardOrigin(board: BoardView): BoardOrigin {
  if (board.tiles.length === 0) {
    return { centerX: 0, centerZ: 0, radius: 10, minX: -10, maxX: 10, minZ: -10, maxZ: 10 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const tile of board.tiles) {
    const pt = rawToUnshiftedWorld(tile.x, tile.y);
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.z < minZ) minZ = pt.z;
    if (pt.z > maxZ) maxZ = pt.z;
  }

  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  const halfW = (maxX - minX) * 0.5 + HEX_RADIUS * 1.4;
  const halfD = (maxZ - minZ) * 0.5 + HEX_RADIUS * 1.4;
  const radius = Math.max(7.5, Math.hypot(halfW, halfD));

  return {
    centerX,
    centerZ,
    radius,
    minX: minX - centerX,
    maxX: maxX - centerX,
    minZ: minZ - centerZ,
    maxZ: maxZ - centerZ
  };
}

export function boardToWorld(rawX: number, rawY: number, origin: BoardOrigin): WorldPoint2D {
  const unshifted = rawToUnshiftedWorld(rawX, rawY);
  return {
    x: unshifted.x - origin.centerX,
    z: unshifted.z - origin.centerZ
  };
}

/**
 * Rich, warm, sunlit tactile material palettes — ZERO monochrome plastic, ZERO neon purple.
 */
export interface PlayerPalette {
  primary: number;     // Roof tiles, billowing main sail, banner cloth
  secondary: number;   // Accent trim, shield stripe, ridge beam
  emissive: number;    // Subtle hover/selection warmth
  cssHex: string;
}

export const PLAYER_PALETTES: Record<PlayerColor, PlayerPalette> = {
  red: { primary: 0xc93b2b, secondary: 0x7a1c14, emissive: 0x45120c, cssHex: "#c93b2b" },
  blue: { primary: 0x2569b4, secondary: 0x123a6c, emissive: 0x0d2849, cssHex: "#2569b4" },
  white: { primary: 0xefe7d4, secondary: 0xa4947a, emissive: 0x453e31, cssHex: "#efe7d4" },
  orange: { primary: 0xe2771b, secondary: 0x8c410a, emissive: 0x4a2206, cssHex: "#e2771b" },
  green: { primary: 0x2c8b4d, secondary: 0x17522c, emissive: 0x0c3018, cssHex: "#2c8b4d" },
  purple: { primary: 0x7e46a8, secondary: 0x482366, emissive: 0x2a1440, cssHex: "#7e46a8" }
};

export interface BiomePalette {
  baseTop: number;
  baseSlope: number;
  beachRim: number;
  accentA: number;
  accentB: number;
  roughness: number;
}

export const BIOME_PALETTES: Record<TileTerrain | "fog", BiomePalette> = {
  lumber: {
    baseTop: 0x3b6e3c,
    baseSlope: 0x5c4630,
    beachRim: 0xd9c28f,
    accentA: 0x224c28,
    accentB: 0x4e8544,
    roughness: 0.86
  },
  brick: {
    baseTop: 0xb95c36,
    baseSlope: 0x863b21,
    beachRim: 0xd7b98b,
    accentA: 0xd2774b,
    accentB: 0x6f2d19,
    roughness: 0.84
  },
  wool: {
    baseTop: 0x7eb448,
    baseSlope: 0x6b5c3e,
    beachRim: 0xdec896,
    accentA: 0x99cc5f,
    accentB: 0xf6f0df,
    roughness: 0.88
  },
  grain: {
    baseTop: 0xdba832,
    baseSlope: 0x8f6b32,
    beachRim: 0xe3cb97,
    accentA: 0xf2c852,
    accentB: 0xb58120,
    roughness: 0.82
  },
  ore: {
    baseTop: 0x66707c,
    baseSlope: 0x464f5a,
    beachRim: 0xbda988,
    accentA: 0x96a3b1,
    accentB: 0xf0f4f8,
    roughness: 0.78
  },
  desert: {
    baseTop: 0xdcb975,
    baseSlope: 0xb48c4d,
    beachRim: 0xe5ca92,
    accentA: 0xe8c98a,
    accentB: 0x2f8799,
    roughness: 0.9
  },
  gold: {
    baseTop: 0x96753f,
    baseSlope: 0x6c5128,
    beachRim: 0xdec488,
    accentA: 0xf2c641,
    accentB: 0x2f9fb3,
    roughness: 0.56
  },
  sea: {
    baseTop: 0x155d80,
    baseSlope: 0x0c3d59,
    beachRim: 0x2c8ca3,
    accentA: 0x2b91a8,
    accentB: 0xdcf4f2,
    roughness: 0.25
  },
  fog: {
    baseTop: 0xe8eff2,
    baseSlope: 0xbcccd6,
    beachRim: 0xd4e2e8,
    accentA: 0xffffff,
    accentB: 0xd9a441,
    roughness: 0.94
  }
};

export const PORT_ACCENT_COLORS: Record<PortType, number> = {
  generic: 0xe5c88a,
  brick: 0xc25530,
  lumber: 0x2f703e,
  wool: 0x7eb548,
  grain: 0xdfa729,
  ore: 0x637182
};

export interface QualityProfile {
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  oceanSubdivisions: number;
  treeDensityScale: number;
  ambientParticles: boolean;
  antialias: boolean;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  low: {
    maxPixelRatio: 1.0,
    shadowMapSize: 512,
    shadowsEnabled: false,
    oceanSubdivisions: 32,
    treeDensityScale: 0.55,
    ambientParticles: false,
    antialias: false
  },
  medium: {
    maxPixelRatio: 1.5,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    oceanSubdivisions: 64,
    treeDensityScale: 0.78,
    ambientParticles: true,
    antialias: true
  },
  high: {
    maxPixelRatio: 2.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    oceanSubdivisions: 96,
    treeDensityScale: 1.0,
    ambientParticles: true,
    antialias: true
  },
  ultra: {
    maxPixelRatio: 2.0,
    shadowMapSize: 4096,
    shadowsEnabled: true,
    oceanSubdivisions: 128,
    treeDensityScale: 1.2,
    ambientParticles: true,
    antialias: true
  }
};

/**
 * Interactive picking metadata attached to Three.js meshes via `userData.pickTarget`.
 */
export interface PickTargetData {
  kind: "tile" | "vertex" | "edge" | "pirate_frame";
  id: string;
}

/**
 * Highlight sets computed from MatchSnapshot + HudState to drive 3D ghosts and pulses.
 */
export interface BoardHighlights {
  vertexIds: ReadonlySet<string>;
  vertexKind: "settlement" | "city" | "fortress" | "wonder" | "port" | "none";
  edgeIds: ReadonlySet<string>;
  edgeKind: "road" | "ship" | "move_ship_source" | "move_ship_target" | "port" | "coastal_choice" | "none";
  tileIds: ReadonlySet<string>;
  tileKind: "robber" | "pirate" | "scenario_setup" | "none";
  highlightPirateFrame: boolean;
  selectedShipEdgeId: string | null;
  activePlayerColor: PlayerColor;
}

export interface SceneInteractionCallbacks {
  onClickVertex(vertexId: string, screenX: number, screenY: number): void;
  onClickEdge(edgeId: string, screenX: number, screenY: number): void;
  onClickTile(tileId: string, screenX: number, screenY: number): void;
  onClickPirateFrame(screenX: number, screenY: number): void;
  onHoverTarget(target: PickTargetData | null, screenX: number, screenY: number): void;
}

export interface AnimatedTileUpdater {
  update(elapsedSec: number, deltaSec: number): void;
}

export interface BuiltTileResult {
  group: THREE.Group;
  updater?: AnimatedTileUpdater;
}

export interface BiomeFactoryContract {
  buildTile(
    tile: TileView,
    board: BoardView,
    origin: BoardOrigin,
    quality: QualityProfile
  ): BuiltTileResult;
  dispose(): void;
}

export interface PieceFactoryContract {
  createRoad(color: PlayerColor, length: number): THREE.Group;
  createSettlement(color: PlayerColor): THREE.Group;
  createCity(color: PlayerColor): THREE.Group;
  createShip(color: PlayerColor): THREE.Group;
  createWarship(color: PlayerColor): THREE.Group;
  createPlacementGhost(
    kind: "road" | "ship" | "settlement" | "city" | "port" | "fortress" | "wonder",
    color: PlayerColor,
    length?: number
  ): THREE.Group;
  dispose(): void;
}

export interface WorldEntitiesContract {
  createRobber(): THREE.Group;
  createPirateShip(): THREE.Group;
  createPirateBlockadeRing(): THREE.Group;
  createPirateCoveMarker(): THREE.Group;
  createHarbor(port: PortView, board: BoardView, origin: BoardOrigin): THREE.Group;
  createWonder(site: Extract<BoardSiteView, { type: "wonder" }>): THREE.Group;
  createClothVillage(site: Extract<BoardSiteView, { type: "village" }>): THREE.Group;
  createPirateFortress(site: Extract<BoardSiteView, { type: "fortress" }>): THREE.Group;
  createLandingBeacon(site: Extract<BoardSiteView, { type: "landing" }>): THREE.Group;
  createScenarioMarker(marker: ScenarioMarkerView, board: BoardView, origin: BoardOrigin): THREE.Group;
  dispose(): void;
}

export interface EffectsManagerContract {
  triggerDropIn(object: THREE.Object3D, startOffsetY?: number, durationSec?: number): void;
  triggerShipSail(
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    color: PlayerColor,
    isWarship?: boolean
  ): void;
  triggerFogReveal(worldPos: THREE.Vector3, terrain: TileTerrain): void;
  triggerResourceOrbs(worldPos: THREE.Vector3, terrain: TileTerrain, count?: number): void;
  triggerCannonFlash(worldPos: THREE.Vector3): void;
  triggerWonderSparks(worldPos: THREE.Vector3): void;
  handleMatchEvent(event: MatchEvent, board: BoardView, origin: BoardOrigin): void;
  update(elapsedSec: number, deltaSec: number): void;
  dispose(): void;
}

export interface SceneModeConfig {
  mode: "landing" | "room_preview" | "match" | "showcase";
  scenarioId?: ScenarioId;
  playerCount?: number;
  snapshot?: MatchSnapshot | null;
  highlights?: BoardHighlights | null;
  cameraPreset?: CameraPreset;
  qualityTier?: QualityTier;
}

export interface ShowcaseBoardData {
  board: BoardView;
  activeWonderIds: WonderId[];
  pirateOnFrame: boolean;
}
