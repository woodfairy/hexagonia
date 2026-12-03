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
import { WADA } from "../theme/wadaPalette";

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
 * Official Sanzo Wada (Haishoku Sōkan) 3D material palettes — synced with docs/color-ci.md
 * and apps/web/src/theme/wadaPalette.ts.
 */
export interface PlayerPalette {
  primary: number;     // Roof tiles, billowing main sail, banner cloth
  secondary: number;   // Accent trim, shield stripe, ridge beam
  emissive: number;    // Subtle hover/selection warmth
  cssHex: string;
}

export const PLAYER_PALETTES: Record<PlayerColor, PlayerPalette> = {
  red: {
    primary: WADA.scarlet.num,
    secondary: WADA.vandykeRed.num,
    emissive: WADA.paleBurntLake.num,
    cssHex: WADA.scarlet.hex
  },
  blue: {
    primary: WADA.blue.num,
    secondary: WADA.deepLyonsBlue.num,
    emissive: WADA.darkTyrianBlue.num,
    cssHex: WADA.blue.hex
  },
  white: {
    primary: WADA.sulpherYellow.num,
    secondary: WADA.ecru.num,
    emissive: WADA.paleRawUmber.num,
    cssHex: WADA.sulpherYellow.hex
  },
  orange: {
    primary: WADA.orange.num,
    secondary: WADA.burntSienna.num,
    emissive: WADA.madderBrown.num,
    cssHex: WADA.orange.hex
  },
  green: {
    primary: WADA.green.num,
    secondary: WADA.diamineGreen.num,
    emissive: WADA.deepSlateGreen.num,
    cssHex: WADA.green.hex
  },
  purple: {
    primary: WADA.aconiteViolet.num,
    secondary: WADA.violet.num,
    emissive: WADA.cotingaPurple.num,
    cssHex: WADA.aconiteViolet.hex
  }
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
    baseTop: WADA.cossackGreen.num,
    baseSlope: WADA.paleRawUmber.num,
    beachRim: WADA.ivoryBuff.num,
    accentA: WADA.deepSlateOlive.num,
    accentB: WADA.oliveGreen.num,
    roughness: 0.86
  },
  brick: {
    baseTop: WADA.burntSienna.num,
    baseSlope: WADA.haysRusset.num,
    beachRim: WADA.ecru.num,
    accentA: WADA.cinnamonRufous.num,
    accentB: WADA.madderBrown.num,
    roughness: 0.84
  },
  wool: {
    baseTop: WADA.oilGreen.num,
    baseSlope: WADA.lightBrownishOlive.num,
    beachRim: WADA.ivoryBuff.num,
    accentA: WADA.yellowGreen.num,
    accentB: WADA.sulpherYellow.num,
    roughness: 0.88
  },
  grain: {
    baseTop: WADA.yellowOcher.num,
    baseSlope: WADA.orangeCitrine.num,
    beachRim: WADA.ivoryBuff.num,
    accentA: WADA.naplesYellow.num,
    accentB: WADA.rawSienna.num,
    roughness: 0.82
  },
  ore: {
    baseTop: WADA.darkMediciBlue.num,
    baseSlope: WADA.slateColor.num,
    beachRim: WADA.ecru.num,
    accentA: WADA.salviaBlue.num,
    accentB: WADA.white.num,
    roughness: 0.78
  },
  desert: {
    baseTop: WADA.isabellaColor.num,
    baseSlope: WADA.ochraceousSalmon.num,
    beachRim: WADA.ivoryBuff.num,
    accentA: WADA.ivoryBuff.num,
    accentB: WADA.greenBlue.num,
    roughness: 0.9
  },
  gold: {
    baseTop: WADA.khaki.num,
    baseSlope: WADA.sepia.num,
    beachRim: WADA.ivoryBuff.num,
    accentA: WADA.orangeYellow.num,
    accentB: WADA.cerulianBlue.num,
    roughness: 0.56
  },
  sea: {
    baseTop: WADA.antwarpBlue.num,
    baseSlope: WADA.vandarPoelsBlue.num,
    beachRim: WADA.greenBlue.num,
    accentA: WADA.cerulianBlue.num,
    accentB: WADA.nileBlue.num,
    roughness: 0.25
  },
  fog: {
    baseTop: WADA.nileBlue.num,
    baseSlope: WADA.lightGlaucousBlue.num,
    beachRim: WADA.paleKingsBlue.num,
    accentA: WADA.white.num,
    accentB: WADA.yellowOcher.num,
    roughness: 0.94
  }
};

export const PORT_ACCENT_COLORS: Record<PortType, number> = {
  generic: WADA.ivoryBuff.num,
  brick: WADA.burntSienna.num,
  lumber: WADA.diamineGreen.num,
  wool: WADA.oilGreen.num,
  grain: WADA.yellowOcher.num,
  ore: WADA.slateColor.num
};

export interface QualityProfile {
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  softShadows: boolean;
  envMapEnabled: boolean;
  shaderDetailLevel: 0 | 1 | 2;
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
    softShadows: false,
    envMapEnabled: true,
    shaderDetailLevel: 1,
    oceanSubdivisions: 32,
    treeDensityScale: 0.65,
    ambientParticles: false,
    antialias: false
  },
  medium: {
    maxPixelRatio: 1.5,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    softShadows: true,
    envMapEnabled: true,
    shaderDetailLevel: 2,
    oceanSubdivisions: 64,
    treeDensityScale: 0.85,
    ambientParticles: true,
    antialias: true
  },
  high: {
    maxPixelRatio: 2.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    softShadows: true,
    envMapEnabled: true,
    shaderDetailLevel: 2,
    oceanSubdivisions: 96,
    treeDensityScale: 1.0,
    ambientParticles: true,
    antialias: true
  },
  ultra: {
    maxPixelRatio: 2.0,
    shadowMapSize: 4096,
    shadowsEnabled: true,
    softShadows: true,
    envMapEnabled: true,
    shaderDetailLevel: 2,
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
  edgeKindById?: ReadonlyMap<string, "road" | "ship" | "move_ship_source" | "move_ship_target" | "port" | "coastal_choice">;
  movableShipSourceIds?: ReadonlySet<string>;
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
    quality: QualityProfile,
    isScenarioSetup?: boolean
  ): BuiltTileResult;
  updateAnimations?(elapsedSec: number): void;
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
