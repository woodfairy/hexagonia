import * as THREE from "three";
import {
  PIRATE_FRAME_TILE_ID,
  type BoardSiteView,
  type BoardView,
  type EdgeView,
  type MatchEvent,
  type MatchSnapshot,
  type PlayerColor,
  type RouteType,
  type ScenarioId,
  type TileTerrain,
  type TileView,
  type VertexView
} from "@hexagonia/shared";
import {
  BUILDING_BASE_Y,
  HEX_RADIUS,
  LAND_SURFACE_Y,
  PLAYER_PALETTES,
  QUALITY_PROFILES,
  ROAD_SURFACE_Y,
  SHIP_WATER_Y,
  WATER_LEVEL_Y,
  boardToWorld,
  computeBoardOrigin,
  type AnimatedTileUpdater,
  type BiomeFactoryContract,
  type BoardHighlights,
  type BoardOrigin,
  type EffectsManagerContract,
  type PickTargetData,
  type PieceFactoryContract,
  type QualityProfile,
  type SceneInteractionCallbacks,
  type SceneModeConfig,
  type ShowcaseBoardData,
  type WorldEntitiesContract,
  type WorldPoint2D
} from "../artSpec";
import type { CameraRequest } from "../../state/hudStore";
import type { CameraPreset, QualityTier } from "../../state/settingsStore";
import { createBiomeFactory } from "../terrain/BiomeFactory";
import { TokenAndFrameFactory, type TokenHandle } from "../terrain/TokenAndFrame";
import { OceanAndSky } from "./OceanAndSky";
import { CameraRig } from "./CameraRig";
import { WADA } from "../../theme/wadaPalette";
import { DiceTray3D } from "./DiceTray3D";
import { createPieceFactory } from "../models/PieceFactory";
import { createWorldEntities } from "../models/WorldEntities";
import { createEffectsManager } from "../animations/EffectsManager";
import {
  buildCrossGroupStaticBatch,
  createBatchMaterialPool,
  type BatchMaterialPool
} from "./geometryBatcher";

type ShowcaseBoardModule = typeof import("../models/ShowcaseBoard");
let showcaseBoardModulePromise: Promise<ShowcaseBoardModule> | null = null;

function loadShowcaseBoardModule(): Promise<ShowcaseBoardModule> {
  if (!showcaseBoardModulePromise) {
    showcaseBoardModulePromise = import("../models/ShowcaseBoard").catch((error: unknown) => {
      showcaseBoardModulePromise = null;
      throw error;
    });
  }
  return showcaseBoardModulePromise;
}

interface TileEntry {
  terrainKey: string;
  tokenValue: number | null;
  hidden: boolean;
  group: THREE.Group;
  updater?: AnimatedTileUpdater;
  tokenHandle?: TokenHandle;
  tokenUnsettledSec: number;
  worldX: number;
  worldZ: number;
}

interface RouteEntry {
  key: string;
  group: THREE.Group;
  ownerId: string;
  color: PlayerColor;
  routeType: RouteType;
  worldPos: THREE.Vector3;
  baseY: number;
  bobPhase: number;
  unsettledSec: number;
}

interface BuildingEntry {
  key: string;
  group: THREE.Group;
  unsettledSec: number;
}

interface StaticBatchState {
  group: THREE.Group | null;
  geometries: THREE.BufferGeometry[];
  hiddenSourceMeshes: THREE.Mesh[];
}

interface SiteEntry {
  key: string;
  type: BoardSiteView["type"];
  progress: number;
  pirateLairCount: number;
  captured: boolean;
  group: THREE.Group;
}

interface MarkerEntry {
  key: string;
  group: THREE.Group;
}

interface PortEntry {
  key: string;
  group: THREE.Group;
}

interface GhostAnimEntry {
  pickKey: string;
  group: THREE.Group;
  baseY: number;
  phase: number;
  isRingOnly: boolean;
}

function extractBoard(data: BoardView | ShowcaseBoardData): BoardView {
  return "board" in data ? data.board : data;
}

function extractPirateOnFrame(data: BoardView | ShowcaseBoardData): boolean {
  return "pirateOnFrame" in data ? data.pirateOnFrame : false;
}

function disposeNonSharedTree(root: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();

  root.traverse((node) => {
    if (node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Points) {
      const geo = node.geometry;
      if (geo && !geo.userData.shared) {
        geos.add(geo);
      }
      const rawMat = node.material;
      if (Array.isArray(rawMat)) {
        for (const m of rawMat) {
          if (m && !m.userData.shared) {
            mats.add(m);
          }
        }
      } else if (rawMat && !rawMat.userData.shared) {
        mats.add(rawMat);
      }
    }
  });

  for (const geo of geos) {
    geo.dispose();
  }
  for (const mat of mats) {
    mat.dispose();
  }
}

function getEffectiveTerrain(tile: TileView): TileTerrain | null {
  if (tile.terrain === null) {
    return null;
  }
  return tile.terrain ?? tile.resource;
}

function isLandTile(tile: TileView): boolean {
  if (tile.kind === "fog" && tile.hidden) {
    return false;
  }
  const terrain = getEffectiveTerrain(tile);
  if (terrain === null || terrain === "sea") {
    return false;
  }
  if (tile.kind === "sea" && tile.terrain === undefined) {
    return false;
  }
  return true;
}

function computeTileTerrainKey(tile: TileView, isScenarioSetup: boolean): string {
  const terrainTag = tile.terrain === null ? "null" : (tile.terrain ?? tile.resource);
  return `${tile.kind ?? "land"}|${terrainTag}|${tile.hidden ? 1 : 0}|${isScenarioSetup ? 1 : 0}`;
}

function computeSiteKey(site: BoardSiteView): string {
  switch (site.type) {
    case "wonder":
      return `wonder|${site.wonderId}|${site.claimed ? 1 : 0}|${site.progress}|${site.color ?? ""}`;
    case "village":
      return `village|${site.numberToken}|${site.clothSupply}|${site.color ?? ""}`;
    case "fortress":
      return `fortress|${site.pirateLairCount}|${site.captured ? 1 : 0}|${site.fortressColor ?? ""}`;
    case "landing":
      return `landing|${site.beachheadColor ?? ""}`;
  }
}

function computeMarkerKey(marker: NonNullable<BoardView["scenarioMarkers"]>[number]): string {
  const claimedSingle = "claimedByPlayerId" in marker ? (marker.claimedByPlayerId ?? "") : "";
  const claimedMulti = "claimedByPlayerIds" in marker ? (marker.claimedByPlayerIds?.join(",") ?? "") : "";
  const extra =
    marker.type === "forgotten_tribe_port"
      ? marker.portType
      : marker.type === "wonder_block"
        ? `${marker.marker}|${marker.wonderId ?? ""}`
        : marker.type === "island_reward"
          ? `${marker.rewardPoints}`
          : "";
  return `${marker.id}|${marker.type}|${extra}|${claimedSingle}|${claimedMulti}`;
}

function createHexHighlightRingGeometry(radius: number, thickness: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i += 1) {
    const a = -Math.PI / 6 + (i * Math.PI) / 3;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const innerR = Math.max(0.1, radius - thickness);
  const hole = new THREE.Path();
  for (let i = 0; i < 6; i += 1) {
    const a = -Math.PI / 6 + (i * Math.PI) / 3;
    const x = Math.cos(a) * innerR;
    const y = Math.sin(a) * innerR;
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  hole.closePath();
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: false
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function createHexColliderGeometry(radius: number): THREE.CircleGeometry {
  const geo = new THREE.CircleGeometry(radius, 6);
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI / 6);
  return geo;
}

/**
 * Aligns an edge model (built along local +X in PieceFactory) directly along (dx, dz)
 * without traversing child geometry bounding boxes.
 */
function alignModelAlongEdge(obj: THREE.Object3D, dx: number, dz: number): void {
  obj.rotation.set(0, Math.atan2(-dz, dx), 0);
}

function detectSoftwareRenderer(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const unmasked = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "") : "";
    const basic = String(gl.getParameter(gl.RENDERER) ?? "");
    const combined = `${unmasked} ${basic}`.toLowerCase();
    return /swiftshader|llvmpipe|lavapipe|software|basic render driver/.test(combined);
  } catch {
    return false;
  }
}

function clearStaticBatch(
  batch: StaticBatchState,
  parent: THREE.Group,
  restoreVisibility = true
): void {
  if (restoreVisibility) {
    for (const mesh of batch.hiddenSourceMeshes) {
      mesh.visible = true;
    }
  }
  batch.hiddenSourceMeshes = [];
  if (batch.group) {
    parent.remove(batch.group);
    batch.group = null;
  }
  for (const geo of batch.geometries) {
    geo.dispose();
  }
  batch.geometries = [];
}

export class SceneEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneInteractionCallbacks;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly oceanAndSky: OceanAndSky;
  private readonly cameraRig: CameraRig;
  private readonly diceTray: DiceTray3D;

  private readonly biomeFactory: BiomeFactoryContract;
  private readonly pieceFactory: PieceFactoryContract;
  private readonly worldEntities: WorldEntitiesContract;
  private readonly effects: EffectsManagerContract;
  private readonly tokenAndFrame: TokenAndFrameFactory;
  private readonly batchPool: BatchMaterialPool;

  // Board-wide static draw-call batches
  private readonly tilesBatch: StaticBatchState = { group: null, geometries: [], hiddenSourceMeshes: [] };
  private readonly tokensBatch: StaticBatchState = { group: null, geometries: [], hiddenSourceMeshes: [] };
  private readonly worldStaticBatch: StaticBatchState = { group: null, geometries: [], hiddenSourceMeshes: [] };
  private readonly piecesStaticBatch: StaticBatchState = { group: null, geometries: [], hiddenSourceMeshes: [] };
  private tilesBatchDirty = false;
  private tokensBatchDirty = false;
  private worldStaticBatchDirty = false;
  private piecesBatchDirty = false;
  private hasUnsettledPieces = false;
  private hasUnsettledTokens = false;
  private highlightedTokenSig = "";

  // Scene hierarchy layers
  private readonly boardRoot = new THREE.Group();
  private readonly tilesGroup = new THREE.Group();
  private readonly portsGroup = new THREE.Group();
  private readonly routesGroup = new THREE.Group();
  private readonly buildingsGroup = new THREE.Group();
  private readonly sitesGroup = new THREE.Group();
  private readonly markersGroup = new THREE.Group();
  private readonly occupantsGroup = new THREE.Group();
  private readonly ghostsGroup = new THREE.Group();

  // Incremental entity caches
  private readonly tileEntries = new Map<string, TileEntry>();
  private readonly portEntries = new Map<string, PortEntry>();
  private readonly routeEntries = new Map<string, RouteEntry>();
  private readonly buildingEntries = new Map<string, BuildingEntry>();
  private readonly siteEntries = new Map<string, SiteEntry>();
  private readonly markerEntries = new Map<string, MarkerEntry>();

  // Occupants & nautical accents
  private robberMesh: THREE.Group | null = null;
  private robberTargetPos = new THREE.Vector3();
  private robberHasPosition = false;

  private pirateMesh: THREE.Group | null = null;
  private pirateTargetPos = new THREE.Vector3();
  private pirateHasPosition = false;
  private pirateBlockadeRing: THREE.Group | null = null;

  private pirateCoveContainer: THREE.Group | null = null;
  private pirateCoveHalo: THREE.Mesh | null = null;
  private compassRoseGroup: THREE.Group | null = null;
  private compassBaseY = WATER_LEVEL_Y + 0.02;

  // Shared engine highlight/collider assets
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly invisibleMat: THREE.MeshBasicMaterial;
  private readonly vertexColliderGeo: THREE.SphereGeometry;
  private readonly edgeColliderGeo: THREE.BoxGeometry;
  private readonly tileColliderGeo: THREE.CircleGeometry;
  private readonly pirateCoveColliderGeo: THREE.SphereGeometry;
  private readonly tileRingGeo: THREE.ExtrudeGeometry;
  private readonly vertexRingGeo: THREE.TorusGeometry;
  private readonly shipHaloGeo: THREE.TorusGeometry;
  private readonly coveHaloGeo: THREE.TorusGeometry;

  // Interactive picking state
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private activePickColliders: THREE.Object3D[] = [];
  private siteTooltipColliders: THREE.Object3D[] = [];
  private passiveTileColliders: THREE.Object3D[] = [];
  private ghostAnimEntries: GhostAnimEntry[] = [];
  private ghostBatchMaterials: THREE.Material[] = [];
  private ghostInstancedMeshes: THREE.InstancedMesh[] = [];
  private hoveredTarget: PickTargetData | null = null;
  private hoveredPickKey: string | null = null;
  private canvasRect: DOMRect | null = null;
  private pendingHoverX = 0;
  private pendingHoverY = 0;
  private hasPendingHover = false;
  private readonly activePointers = new Map<number, { startX: number; startY: number }>();
  private primaryPointerId: number | null = null;
  private gestureDragged = false;

  // Mode, board, and quality state
  private currentMode: SceneModeConfig["mode"] = "landing";
  private currentPreviewKey = "";
  private previewRequestSeq = 0;
  private currentBoardIdentity = "";
  private currentIsScenarioSetup = false;
  private currentQualityTier: QualityTier;
  private currentQualityProfile: QualityProfile;
  private currentCameraPreset: CameraPreset = "isometric";
  private currentBoard: BoardView | null = null;
  private currentOrigin: BoardOrigin = {
    centerX: 0,
    centerZ: 0,
    radius: 12,
    minX: -12,
    maxX: 12,
    minZ: -12,
    maxZ: 12
  };
  private currentLayoutSignature = "";
  private currentLandSignature = "";
  private currentHighlights: BoardHighlights | null = null;
  private currentPirateOnFrame = false;
  private activeRollTotal: number | null = null;
  private isBoardHydrated = false;
  private currentMatchId: string | null = null;

  // Animation loop, adaptive resolution, reduced-motion & WebGL context lifecycle
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private cssWidth = 1;
  private cssHeight = 1;
  private contextLost = false;
  private pageHidden = false;
  private reducedMotion = false;
  private reducedMotionMql: MediaQueryList | null = null;
  private readonly isSoftwareRenderer: boolean;
  private drsScale = 1.0;
  private emaWorkMs = 4.0;
  private drsSampleFrames = 0;
  private drsFastWindows = 0;
  private drsWarmupFrames = 24;
  private shadowFrameTick = 0;
  private disposed = false;

  constructor(
    container: HTMLElement,
    callbacks: SceneInteractionCallbacks,
    initialQuality: QualityTier = "high",
    initialPreset: CameraPreset = "isometric"
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.currentQualityTier = initialQuality;
    this.currentQualityProfile = QUALITY_PROFILES[initialQuality];
    this.currentCameraPreset = initialPreset;

    const width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, container.clientHeight || window.innerHeight || 720);
    this.cssWidth = width;
    this.cssHeight = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.currentQualityProfile.antialias,
      powerPreference: "high-performance",
      alpha: false
    });
    this.isSoftwareRenderer = detectSoftwareRenderer(this.renderer);
    if (this.isSoftwareRenderer) {
      this.drsScale = 0.55;
    }
    this.applyEffectivePixelRatio();
    this.renderer.setSize(width, height, false);
    this.renderer.toneMapping = this.isLowPowerShading()
      ? THREE.NoToneMapping
      : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.isLowPowerShading() ? 1.0 : 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled =
      this.currentQualityProfile.shadowsEnabled && !this.isSoftwareRenderer;
    this.renderer.shadowMap.type = this.currentQualityProfile.softShadows
      ? THREE.PCFSoftShadowMap
      : THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    const dom = this.renderer.domElement;
    dom.style.width = "100%";
    dom.style.height = "100%";
    dom.style.display = "block";
    dom.style.touchAction = "none";
    dom.style.cursor = "grab";
    container.appendChild(dom);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.25, 360);

    // Core world systems
    this.oceanAndSky = new OceanAndSky(
      this.scene,
      this.renderer,
      this.currentQualityProfile,
      this.isSoftwareRenderer
    );
    if (this.isSoftwareRenderer) {
      this.oceanAndSky.setShadowCasting(false);
    }
    this.syncDocumentQualityAttr(initialQuality);
    this.cameraRig = new CameraRig(this.camera, dom);
    this.diceTray = new DiceTray3D();
    this.diceTray.setLowQualityMode(this.isSoftwareRenderer);

    // Builders & effects
    this.batchPool = createBatchMaterialPool();
    this.biomeFactory = createBiomeFactory();
    this.pieceFactory = createPieceFactory();
    this.worldEntities = createWorldEntities();
    this.effects = createEffectsManager(this.scene);
    this.tokenAndFrame = new TokenAndFrameFactory();

    // Shared highlight & collider geometries (visible: false skips WebGL draw & sorting while keeping Raycaster intact)
    this.invisibleMat = this.trackSharedMat(
      new THREE.MeshBasicMaterial({
        visible: false
      })
    );
    this.vertexColliderGeo = this.trackSharedGeo(new THREE.SphereGeometry(0.50, 10, 8));
    this.edgeColliderGeo = this.trackSharedGeo(new THREE.BoxGeometry(1, 0.50, 0.56));
    this.tileColliderGeo = this.trackSharedGeo(createHexColliderGeometry(HEX_RADIUS * 0.94));
    this.pirateCoveColliderGeo = this.trackSharedGeo(new THREE.SphereGeometry(1.18, 12, 10));
    this.tileRingGeo = this.trackSharedGeo(createHexHighlightRingGeometry(HEX_RADIUS * 0.93, 0.13));
    this.vertexRingGeo = this.trackSharedGeo(new THREE.TorusGeometry(0.32, 0.042, 10, 24));
    this.vertexRingGeo.rotateX(Math.PI / 2);
    this.shipHaloGeo = this.trackSharedGeo(new THREE.TorusGeometry(0.46, 0.048, 10, 28));
    this.shipHaloGeo.rotateX(Math.PI / 2);
    this.coveHaloGeo = this.trackSharedGeo(new THREE.TorusGeometry(1.12, 0.075, 12, 36));
    this.coveHaloGeo.rotateX(Math.PI / 2);

    // Assemble board hierarchy
    this.boardRoot.name = "BoardRoot";
    this.tilesGroup.name = "TilesLayer";
    this.portsGroup.name = "PortsLayer";
    this.routesGroup.name = "RoutesLayer";
    this.buildingsGroup.name = "BuildingsLayer";
    this.sitesGroup.name = "SitesLayer";
    this.markersGroup.name = "MarkersLayer";
    this.occupantsGroup.name = "OccupantsLayer";
    this.ghostsGroup.name = "GhostsLayer";

    this.boardRoot.add(
      this.tilesGroup,
      this.portsGroup,
      this.routesGroup,
      this.buildingsGroup,
      this.sitesGroup,
      this.markersGroup,
      this.occupantsGroup,
      this.ghostsGroup
    );
    this.scene.add(this.boardRoot);

    this.bindPointerEvents();
    this.bindLifecycleEvents();
    this.startLoop();
  }

  private trackSharedGeo<T extends THREE.BufferGeometry>(geo: T): T {
    geo.userData.shared = true;
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackSharedMat<T extends THREE.Material>(mat: T): T {
    mat.userData.shared = true;
    this.sharedMats.push(mat);
    return mat;
  }

  private isLowPowerShading(): boolean {
    return this.isSoftwareRenderer;
  }

  private syncDocumentQualityAttr(tier: QualityTier): void {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.dataset.quality = this.isSoftwareRenderer ? "low" : tier;
    }
  }

  private applyEffectivePixelRatio(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, this.currentQualityProfile.maxPixelRatio);
    const maxScale = this.isSoftwareRenderer ? 0.55 : 1.0;
    const effectiveScale = Math.min(maxScale, this.drsScale);
    const nextRatio = Math.max(0.5, dpr * effectiveScale);
    this.renderer.setPixelRatio(nextRatio);
  }

  private markShadowDirty(): void {
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private markSceneMaterialsDirty(): void {
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) {
            m.needsUpdate = true;
          }
        }
      }
    });
  }

  private syncShadowPipeline(enabled: boolean, softShadows: boolean): void {
    const nextType = softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    const changed =
      this.renderer.shadowMap.enabled !== enabled ||
      this.renderer.shadowMap.type !== nextType;
    this.renderer.shadowMap.enabled = enabled;
    this.renderer.shadowMap.type = nextType;
    this.oceanAndSky.setShadowCasting(enabled);
    if (changed) {
      this.markSceneMaterialsDirty();
      this.drsWarmupFrames = Math.max(this.drsWarmupFrames, 16);
    }
    if (enabled) {
      this.markShadowDirty();
    }
  }

  private readonly invalidateCanvasRect = (): void => {
    this.canvasRect = null;
  };

  private getCanvasRect(): DOMRect {
    if (!this.canvasRect) {
      this.canvasRect = this.renderer.domElement.getBoundingClientRect();
    }
    return this.canvasRect;
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (ev.pointerType === "mouse" && ev.button !== 0) {
      return;
    }
    this.activePointers.set(ev.pointerId, { startX: ev.clientX, startY: ev.clientY });
    if (this.activePointers.size === 1) {
      this.primaryPointerId = ev.pointerId;
      this.gestureDragged = false;
    } else {
      // Multi-touch pinch/pan: suppress click dispatch until all pointers lift
      this.gestureDragged = true;
    }
    this.renderer.domElement.style.cursor = "grabbing";
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    if (this.disposed) {
      return;
    }
    const tracked = this.activePointers.get(ev.pointerId);
    const tapSlopPx = ev.pointerType === "touch" ? 12 : 6;
    if (tracked && !this.gestureDragged) {
      if (Math.hypot(ev.clientX - tracked.startX, ev.clientY - tracked.startY) >= tapSlopPx) {
        this.gestureDragged = true;
      }
    }
    if (this.cameraRig.isDragging() || this.activePointers.size > 0) {
      this.hasPendingHover = false;
      this.clearHoverState();
      this.renderer.domElement.style.cursor = "grabbing";
      return;
    }

    // Coalesce high-frequency pointermove events to at most one raycast per animation frame
    this.pendingHoverX = ev.clientX;
    this.pendingHoverY = ev.clientY;
    this.hasPendingHover = true;
  };

  private processPendingHover(): void {
    if (!this.hasPendingHover) {
      return;
    }
    this.hasPendingHover = false;
    if (this.cameraRig.isDragging() || this.activePointers.size > 0) {
      return;
    }

    const clientX = this.pendingHoverX;
    const clientY = this.pendingHoverY;
    const hit = this.pickTargetAtClient(clientX, clientY, false);
    const nextKey = hit ? `${hit.kind}:${hit.id}` : null;
    const prevKey = this.hoveredPickKey;

    const isInteractiveHit =
      hit !== null &&
      this.activePickColliders.some((c) => {
        const d = c.userData.pickTarget as PickTargetData | undefined;
        return d !== undefined && d.kind === hit.kind && d.id === hit.id;
      });
    const nextCursor = isInteractiveHit ? "pointer" : "grab";
    if (this.renderer.domElement.style.cursor !== nextCursor) {
      this.renderer.domElement.style.cursor = nextCursor;
    }

    this.hoveredTarget = hit;
    this.hoveredPickKey = nextKey;

    const needsTooltipTrack =
      hit !== null && (hit.kind === "pirate_frame" || hit.kind === "vertex");
    if (nextKey !== prevKey || needsTooltipTrack) {
      this.callbacks.onHoverTarget(hit, clientX, clientY);
    }
  }

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (ev.pointerType === "mouse" && ev.button !== 0) {
      return;
    }
    const tracked = this.activePointers.get(ev.pointerId);
    this.activePointers.delete(ev.pointerId);

    const tapSlopPx = ev.pointerType === "touch" ? 12 : 6;
    const wasCleanPrimaryTap =
      tracked !== undefined &&
      this.primaryPointerId === ev.pointerId &&
      !this.gestureDragged &&
      this.activePointers.size === 0 &&
      Math.hypot(ev.clientX - tracked.startX, ev.clientY - tracked.startY) < tapSlopPx;

    if (this.activePointers.size === 0) {
      this.primaryPointerId = null;
      this.gestureDragged = false;
    }

    if (!wasCleanPrimaryTap) {
      this.renderer.domElement.style.cursor = "grab";
      return;
    }

    const hit = this.pickTargetAtClient(ev.clientX, ev.clientY, true);
    this.renderer.domElement.style.cursor = hit ? "pointer" : "grab";
    if (!hit) {
      return;
    }

    switch (hit.kind) {
      case "vertex":
        this.callbacks.onClickVertex(hit.id, ev.clientX, ev.clientY);
        break;
      case "edge":
        this.callbacks.onClickEdge(hit.id, ev.clientX, ev.clientY);
        break;
      case "tile":
        this.callbacks.onClickTile(hit.id, ev.clientX, ev.clientY);
        break;
      case "pirate_frame":
        this.callbacks.onClickPirateFrame(ev.clientX, ev.clientY);
        break;
    }
  };

  private readonly onPointerCancel = (ev: PointerEvent): void => {
    this.activePointers.delete(ev.pointerId);
    if (this.activePointers.size === 0) {
      this.primaryPointerId = null;
      this.gestureDragged = false;
    } else {
      this.gestureDragged = true;
    }
    this.clearHoverState();
    this.renderer.domElement.style.cursor = "grab";
  };

  private readonly onPointerLeave = (): void => {
    this.activePointers.clear();
    this.primaryPointerId = null;
    this.gestureDragged = false;
    this.clearHoverState();
    this.renderer.domElement.style.cursor = "grab";
  };

  private readonly onContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.contextLost = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  };

  private readonly onContextRestored = (): void => {
    if (this.disposed) {
      return;
    }
    this.contextLost = false;
    this.oceanAndSky.rebuildEnvironment(this.renderer);
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat && "map" in mat && mat.map instanceof THREE.Texture) {
            mat.map.needsUpdate = true;
          }
        }
      }
    });
    this.resize();
    this.markShadowDirty();
    this.startLoop();
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document === "undefined") {
      return;
    }
    this.pageHidden = document.hidden;
    if (this.pageHidden) {
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else if (!this.disposed && !this.contextLost) {
      this.drsWarmupFrames = 16;
      this.startLoop();
    }
  };

  private readonly onReducedMotionChange = (ev: MediaQueryListEvent): void => {
    this.applyReducedMotion(ev.matches);
  };

  private applyReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    this.cameraRig.setReducedMotion(enabled);
    this.diceTray.setReducedMotion(enabled);
  }

  private bindPointerEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", this.onPointerDown);
    dom.addEventListener("pointermove", this.onPointerMove);
    dom.addEventListener("pointerup", this.onPointerUp);
    dom.addEventListener("pointercancel", this.onPointerCancel);
    dom.addEventListener("pointerleave", this.onPointerLeave);
  }

  private unbindPointerEvents(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener("pointerdown", this.onPointerDown);
    dom.removeEventListener("pointermove", this.onPointerMove);
    dom.removeEventListener("pointerup", this.onPointerUp);
    dom.removeEventListener("pointercancel", this.onPointerCancel);
    dom.removeEventListener("pointerleave", this.onPointerLeave);
  }

  private bindLifecycleEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("webglcontextlost", this.onContextLost);
    dom.addEventListener("webglcontextrestored", this.onContextRestored);

    if (typeof document !== "undefined") {
      this.pageHidden = document.hidden;
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("scroll", this.invalidateCanvasRect, { passive: true });
    }

    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.reducedMotionMql = window.matchMedia("(prefers-reduced-motion: reduce)");
      this.applyReducedMotion(this.reducedMotionMql.matches);
      if (typeof this.reducedMotionMql.addEventListener === "function") {
        this.reducedMotionMql.addEventListener("change", this.onReducedMotionChange);
      }
    }
  }

  private unbindLifecycleEvents(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener("webglcontextlost", this.onContextLost);
    dom.removeEventListener("webglcontextrestored", this.onContextRestored);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("scroll", this.invalidateCanvasRect);
    }
    if (this.reducedMotionMql && typeof this.reducedMotionMql.removeEventListener === "function") {
      this.reducedMotionMql.removeEventListener("change", this.onReducedMotionChange);
    }
    this.reducedMotionMql = null;
  }

  private clearHoverState(): void {
    this.hasPendingHover = false;
    if (this.hoveredTarget !== null) {
      this.hoveredTarget = null;
      this.hoveredPickKey = null;
      this.callbacks.onHoverTarget(null, 0, 0);
    }
  }

  private pickTargetAtClient(
    clientX: number,
    clientY: number,
    includePassiveTiles: boolean
  ): PickTargetData | null {
    const hasActive = this.activePickColliders.length > 0;
    const hasTooltipSites = !includePassiveTiles && this.siteTooltipColliders.length > 0;
    const hasPassive = includePassiveTiles && this.passiveTileColliders.length > 0;
    if (!hasActive && !hasTooltipSites && !hasPassive) {
      return null;
    }

    const rect = this.getCanvasRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    this.pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // 1. Prioritize active interactive colliders (vertices, edges, pirate frame, highlighted tiles)
    if (hasActive) {
      const hits = this.raycaster.intersectObjects(this.activePickColliders, false);
      const first = hits[0];
      const data = first?.object.userData.pickTarget as PickTargetData | undefined;
      if (data) {
        return data;
      }
    }

    // 2. On hover, check scenario site tooltip colliders (wonder/fortress/village) without raycasting 52 passive hexes
    if (hasTooltipSites) {
      const hits = this.raycaster.intersectObjects(this.siteTooltipColliders, false);
      const first = hits[0];
      const data = first?.object.userData.pickTarget as PickTargetData | undefined;
      if (data) {
        return data;
      }
    }

    // 3. On tap/click, fallback to passive tile hit planes
    if (hasPassive) {
      const hits = this.raycaster.intersectObjects(this.passiveTileColliders, false);
      const first = hits[0];
      const data = first?.object.userData.pickTarget as PickTargetData | undefined;
      if (data) {
        return data;
      }
    }

    return null;
  }

  public setQuality(tier: QualityTier): void {
    if (this.currentQualityTier === tier) {
      return;
    }
    const prevSoftShadows = this.currentQualityProfile.softShadows;
    const prevLowPower = this.isLowPowerShading();
    this.currentQualityTier = tier;
    this.currentQualityProfile = QUALITY_PROFILES[tier];
    this.drsScale = this.isSoftwareRenderer ? 0.55 : 1.0;
    this.drsWarmupFrames = 24;
    this.applyEffectivePixelRatio();
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);

    const nextLowPower = this.isLowPowerShading();
    this.renderer.toneMapping = nextLowPower
      ? THREE.NoToneMapping
      : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = nextLowPower ? 1.0 : 1.08;

    const nextShadowsEnabled =
      this.currentQualityProfile.shadowsEnabled && !this.isSoftwareRenderer;
    this.oceanAndSky.setQuality(this.currentQualityProfile);
    this.syncShadowPipeline(nextShadowsEnabled, this.currentQualityProfile.softShadows);
    if (prevLowPower !== nextLowPower && prevSoftShadows === this.currentQualityProfile.softShadows) {
      this.markSceneMaterialsDirty();
    }

    this.diceTray.setLowQualityMode(this.isSoftwareRenderer);
    this.syncDocumentQualityAttr(tier);

    // Rebuild land tile foliage density & static shading batches cleanly when quality tier changes
    if (this.currentBoard) {
      this.clearTileLayer();
      this.syncTiles(this.currentBoard, false, this.currentIsScenarioSetup);
      this.boardRoot.updateMatrixWorld(true);
      this.rebuildTilesStaticBatch();
      if (prevLowPower !== nextLowPower) {
        this.rebuildWorldStaticBatch();
        this.rebuildPiecesStaticBatch();
      }
      this.tokensBatchDirty = true;
      this.refreshTokenHighlights();
    }
    this.markShadowDirty();
  }

  public setMode(config: SceneModeConfig): void {
    if (this.disposed) {
      return;
    }

    if (config.qualityTier && config.qualityTier !== this.currentQualityTier) {
      this.setQuality(config.qualityTier);
    }

    if (config.cameraPreset) {
      this.currentCameraPreset = config.cameraPreset;
    }

    const modeChanged = this.currentMode !== config.mode;
    this.currentMode = config.mode;

    if (config.mode === "landing") {
      this.cameraRig.setAutoOrbit(true, 0.36);
      this.diceTray.setDice(null);
      this.activeRollTotal = null;
      this.currentMatchId = null;
      if (modeChanged || !this.currentBoard) {
        this.currentPreviewKey = "landing";
        const requestSeq = ++this.previewRequestSeq;
        void loadShowcaseBoardModule()
          .then((mod) => {
            if (this.disposed || this.previewRequestSeq !== requestSeq || this.currentMode !== "landing") {
              return;
            }
            const data = mod.createLandingArchipelagoBoard();
            this.applyBoard(extractBoard(data), extractPirateOnFrame(data), null, true, "landing", false);
          })
          .catch(() => {
            if (!this.disposed && this.previewRequestSeq === requestSeq) {
              this.currentPreviewKey = "";
            }
          });
      }
      return;
    }

    if (config.mode === "showcase") {
      this.cameraRig.setAutoOrbit(true, 0.28);
      this.diceTray.setDice(null);
      this.activeRollTotal = null;
      this.currentMatchId = null;
      if (modeChanged || !this.currentBoard) {
        this.currentPreviewKey = "showcase";
        const requestSeq = ++this.previewRequestSeq;
        void loadShowcaseBoardModule()
          .then((mod) => {
            if (this.disposed || this.previewRequestSeq !== requestSeq || this.currentMode !== "showcase") {
              return;
            }
            const data = mod.createShowcaseBoardData();
            this.applyBoard(data.board, data.pirateOnFrame, null, true, "showcase", false);
          })
          .catch(() => {
            if (!this.disposed && this.previewRequestSeq === requestSeq) {
              this.currentPreviewKey = "";
            }
          });
      }
      return;
    }

    if (config.mode === "room_preview") {
      this.cameraRig.setAutoOrbit(true, 0.22);
      this.diceTray.setDice(null);
      this.activeRollTotal = null;
      this.currentMatchId = null;
      const scenarioId: ScenarioId = config.scenarioId ?? "seafarers.heading_for_new_shores";
      const playerCount = config.playerCount ?? 4;
      const previewKey = `preview:${scenarioId}:${playerCount}`;
      if (modeChanged || this.currentPreviewKey !== previewKey) {
        this.currentPreviewKey = previewKey;
        const requestSeq = ++this.previewRequestSeq;
        void loadShowcaseBoardModule()
          .then((mod) => {
            if (
              this.disposed ||
              this.previewRequestSeq !== requestSeq ||
              this.currentMode !== "room_preview" ||
              this.currentPreviewKey !== previewKey
            ) {
              return;
            }
            const data = mod.createScenarioPreviewBoard(scenarioId, playerCount);
            this.applyBoard(extractBoard(data), extractPirateOnFrame(data), null, false, previewKey, false);
          })
          .catch(() => {
            if (!this.disposed && this.previewRequestSeq === requestSeq) {
              this.currentPreviewKey = "";
            }
          });
      }
      return;
    }

    // Live "match" mode
    this.previewRequestSeq += 1;
    this.cameraRig.setAutoOrbit(false);
    this.currentPreviewKey = "";
    const snapshot: MatchSnapshot | null = config.snapshot ?? null;
    const highlights: BoardHighlights | null = config.highlights ?? null;

    if (!snapshot) {
      this.diceTray.setDice(null);
      this.setHighlights(null);
      return;
    }

    const matchSwitched = this.currentMatchId !== snapshot.matchId;
    this.currentMatchId = snapshot.matchId;

    // Sync dice tray & active rolled token glow cleanly from snapshot
    if (snapshot.dice) {
      this.diceTray.setDice(snapshot.dice);
      this.activeRollTotal = snapshot.dice[0] + snapshot.dice[1];
    } else {
      this.diceTray.setDice(null);
      this.activeRollTotal = null;
    }

    const isScenarioSetup = snapshot.phase === "scenario_setup";
    const hasPirateTile = snapshot.board.tiles.some((t) => t.occupant === "pirate");
    const pirateSupported =
      snapshot.gameConfig.rulesFamily === "seafarers" &&
      snapshot.gameConfig.scenarioId !== "seafarers.wonders_of_catan" &&
      snapshot.gameConfig.scenarioId !== "seafarers.pirate_islands" &&
      !isScenarioSetup;
    const pirateOnFrame = pirateSupported && !hasPirateTile;

    this.applyBoard(
      snapshot.board,
      pirateOnFrame,
      highlights,
      modeChanged || matchSwitched,
      `match:${snapshot.matchId}`,
      isScenarioSetup
    );
  }

  public setHighlights(highlights: BoardHighlights | null): void {
    this.currentHighlights = highlights;
    if (this.currentBoard) {
      this.rebuildGhostsAndPickables(this.currentBoard, highlights);
      this.updatePirateCoveVisibility(this.currentPirateOnFrame, highlights);
    }
  }

  public applyCameraRequest(req: CameraRequest): void {
    if (req.preset) {
      this.currentCameraPreset = req.preset;
      this.cameraRig.frameBoard(this.currentOrigin, req.preset, false);
      return;
    }
    if (req.reset) {
      this.cameraRig.frameBoard(this.currentOrigin, this.currentCameraPreset, false);
      return;
    }
    if (req.focusTileId && this.currentBoard) {
      const tile = this.currentBoard.tiles.find((t) => t.id === req.focusTileId);
      if (tile) {
        const pt = boardToWorld(tile.x, tile.y, this.currentOrigin);
        this.cameraRig.focusPoint(pt.x, pt.z);
      }
    }
  }

  public triggerDiceRoll(dice: [number, number]): void {
    this.diceTray.triggerRoll(dice);
    this.activeRollTotal = dice[0] + dice[1];
    this.refreshTokenHighlights();
  }

  public handleMatchEvent(event: MatchEvent): void {
    if (this.currentBoard) {
      this.effects.handleMatchEvent(event, this.currentBoard, this.currentOrigin);
    }

    if (event.type === "dice_rolled") {
      this.triggerDiceRoll(event.payload.dice);
    } else if (event.type === "resources_distributed") {
      this.activeRollTotal = event.payload.roll;
      this.refreshTokenHighlights();
    } else if (event.type === "turn_ended") {
      this.activeRollTotal = null;
      this.refreshTokenHighlights();
    }
  }

  private computeLayoutSignature(board: BoardView, origin: BoardOrigin): string {
    const first = board.tiles[0];
    const last = board.tiles[board.tiles.length - 1];
    return [
      board.tiles.length,
      board.vertices.length,
      board.edges.length,
      first?.id ?? "",
      last?.id ?? "",
      origin.centerX.toFixed(2),
      origin.centerZ.toFixed(2),
      origin.radius.toFixed(2)
    ].join("|");
  }

  private applyBoard(
    board: BoardView,
    pirateOnFrame: boolean,
    highlights: BoardHighlights | null,
    forceFrameInstant: boolean,
    boardIdentity: string,
    isScenarioSetup: boolean
  ): void {
    const nextOrigin = computeBoardOrigin(board);
    const nextLayoutSig = this.computeLayoutSignature(board, nextOrigin);
    const identityChanged = boardIdentity !== this.currentBoardIdentity;
    const layoutChanged = identityChanged || nextLayoutSig !== this.currentLayoutSignature;

    this.currentBoard = board;
    this.currentOrigin = nextOrigin;
    this.currentPirateOnFrame = pirateOnFrame;
    this.currentHighlights = highlights;
    this.currentIsScenarioSetup = isScenarioSetup;

    if (layoutChanged) {
      this.clearAllBoardLayers();
      this.currentLayoutSignature = nextLayoutSig;
      this.currentBoardIdentity = boardIdentity;
      this.isBoardHydrated = false;
      this.rebuildCompassRose(nextOrigin);
    }

    const animateDiff = this.isBoardHydrated && !layoutChanged;

    this.syncTiles(board, animateDiff, isScenarioSetup);
    this.syncPorts(board);
    this.syncRoutes(board, animateDiff);
    this.syncBuildings(board, animateDiff);
    this.syncSites(board, animateDiff);
    this.syncMarkers(board);
    this.syncOccupants(board, pirateOnFrame, animateDiff);
    this.rebuildGhostsAndPickables(board, highlights);
    this.updatePirateCoveVisibility(pirateOnFrame, highlights);

    // Rebuild dirty board-wide static geometry batches so steady-state draw calls stay < 75
    this.boardRoot.updateMatrixWorld(true);
    if (this.tilesBatchDirty) {
      this.rebuildTilesStaticBatch();
    }
    if (this.worldStaticBatchDirty) {
      this.rebuildWorldStaticBatch();
    }
    if (this.piecesBatchDirty) {
      this.rebuildPiecesStaticBatch();
    }
    this.refreshTokenHighlights();
    this.markShadowDirty();

    this.isBoardHydrated = true;
    this.drsWarmupFrames = Math.max(this.drsWarmupFrames, 12);

    if (layoutChanged) {
      const preset: CameraPreset =
        this.currentMode === "landing" || this.currentMode === "showcase"
          ? "isometric"
          : this.currentCameraPreset;
      this.cameraRig.frameBoard(nextOrigin, preset, forceFrameInstant);
    }
  }

  private rebuildTilesStaticBatch(): void {
    clearStaticBatch(this.tilesBatch, this.tilesGroup, true);
    this.tilesBatchDirty = false;
    if (this.tileEntries.size === 0) {
      return;
    }
    const sources: THREE.Object3D[] = [];
    for (const entry of this.tileEntries.values()) {
      sources.push(entry.group);
    }
    const built = buildCrossGroupStaticBatch(
      sources,
      this.batchPool,
      true,
      this.isLowPowerShading()
    );
    this.tilesBatch.group = built.group;
    this.tilesBatch.geometries = built.geometries;
    this.tilesBatch.hiddenSourceMeshes = built.hiddenSourceMeshes;
    this.tilesGroup.add(built.group);
  }

  private rebuildTokensBatch(): void {
    clearStaticBatch(this.tokensBatch, this.tilesGroup, true);
    this.tokensBatchDirty = false;
    const sources: THREE.Object3D[] = [];
    let anyUnsettled = false;
    for (const entry of this.tileEntries.values()) {
      if (!entry.tokenHandle) {
        continue;
      }
      if (entry.tokenUnsettledSec > 0) {
        anyUnsettled = true;
        continue;
      }
      if (!entry.tokenHandle.isHighlighted()) {
        sources.push(entry.tokenHandle.group);
      }
    }
    this.hasUnsettledTokens = anyUnsettled;
    if (sources.length === 0) {
      return;
    }
    const built = buildCrossGroupStaticBatch(
      sources,
      this.batchPool,
      false,
      this.isLowPowerShading()
    );
    this.tokensBatch.group = built.group;
    this.tokensBatch.geometries = built.geometries;
    this.tokensBatch.hiddenSourceMeshes = built.hiddenSourceMeshes;
    this.tilesGroup.add(built.group);
  }

  private rebuildWorldStaticBatch(): void {
    clearStaticBatch(this.worldStaticBatch, this.boardRoot, true);
    this.worldStaticBatchDirty = false;
    const sources: THREE.Object3D[] = [];
    for (const p of this.portEntries.values()) {
      sources.push(p.group);
    }
    for (const s of this.siteEntries.values()) {
      sources.push(s.group);
    }
    for (const m of this.markerEntries.values()) {
      sources.push(m.group);
    }
    if (sources.length === 0) {
      return;
    }
    const built = buildCrossGroupStaticBatch(
      sources,
      this.batchPool,
      true,
      this.isLowPowerShading()
    );
    this.worldStaticBatch.group = built.group;
    this.worldStaticBatch.geometries = built.geometries;
    this.worldStaticBatch.hiddenSourceMeshes = built.hiddenSourceMeshes;
    this.boardRoot.add(built.group);
  }

  private rebuildPiecesStaticBatch(): void {
    clearStaticBatch(this.piecesStaticBatch, this.boardRoot, true);
    this.piecesBatchDirty = false;
    const sources: THREE.Object3D[] = [];
    let anyUnsettled = false;

    for (const b of this.buildingEntries.values()) {
      if (b.unsettledSec <= 0) {
        sources.push(b.group);
      } else {
        anyUnsettled = true;
      }
    }
    for (const r of this.routeEntries.values()) {
      if (r.routeType === "road") {
        if (r.unsettledSec <= 0) {
          sources.push(r.group);
        } else {
          anyUnsettled = true;
        }
      } else if (r.unsettledSec > 0) {
        anyUnsettled = true;
      }
    }
    this.hasUnsettledPieces = anyUnsettled;

    if (sources.length === 0) {
      return;
    }
    const built = buildCrossGroupStaticBatch(
      sources,
      this.batchPool,
      false,
      this.isLowPowerShading()
    );
    this.piecesStaticBatch.group = built.group;
    this.piecesStaticBatch.geometries = built.geometries;
    this.piecesStaticBatch.hiddenSourceMeshes = built.hiddenSourceMeshes;
    this.boardRoot.add(built.group);
  }

  private clearTileLayer(): void {
    clearStaticBatch(this.tilesBatch, this.tilesGroup, false);
    clearStaticBatch(this.tokensBatch, this.tilesGroup, false);
    this.tilesBatchDirty = false;
    this.tokensBatchDirty = false;
    this.hasUnsettledTokens = false;
    this.highlightedTokenSig = "";

    for (const entry of this.tileEntries.values()) {
      entry.tokenHandle?.dispose();
      this.tilesGroup.remove(entry.group);
      disposeNonSharedTree(entry.group);
    }
    this.tileEntries.clear();
    this.passiveTileColliders = [];
  }

  private clearAllBoardLayers(): void {
    this.clearTileLayer();
    clearStaticBatch(this.worldStaticBatch, this.boardRoot, false);
    clearStaticBatch(this.piecesStaticBatch, this.boardRoot, false);
    this.worldStaticBatchDirty = false;
    this.piecesBatchDirty = false;
    this.hasUnsettledPieces = false;

    for (const entry of this.portEntries.values()) {
      this.portsGroup.remove(entry.group);
      disposeNonSharedTree(entry.group);
    }
    this.portEntries.clear();

    for (const entry of this.routeEntries.values()) {
      this.routesGroup.remove(entry.group);
      disposeNonSharedTree(entry.group);
    }
    this.routeEntries.clear();

    for (const entry of this.buildingEntries.values()) {
      this.buildingsGroup.remove(entry.group);
      disposeNonSharedTree(entry.group);
    }
    this.buildingEntries.clear();

    for (const entry of this.siteEntries.values()) {
      this.sitesGroup.remove(entry.group);
      disposeNonSharedTree(entry.group);
    }
    this.siteEntries.clear();
    this.siteTooltipColliders = [];

    for (const entry of this.markerEntries.values()) {
      this.markersGroup.remove(entry.group);
      disposeNonSharedTree(entry.group);
    }
    this.markerEntries.clear();

    if (this.pirateCoveHalo && this.pirateCoveHalo.material instanceof THREE.Material) {
      this.pirateCoveHalo.material.dispose();
    }
    disposeNonSharedTree(this.occupantsGroup);
    this.occupantsGroup.clear();
    this.robberMesh = null;
    this.robberHasPosition = false;
    this.pirateMesh = null;
    this.pirateHasPosition = false;
    this.pirateBlockadeRing = null;
    this.pirateCoveContainer = null;
    this.pirateCoveHalo = null;

    this.clearGhostsLayer();

    if (this.compassRoseGroup) {
      this.boardRoot.remove(this.compassRoseGroup);
      disposeNonSharedTree(this.compassRoseGroup);
      this.compassRoseGroup = null;
    }

    this.currentLandSignature = "";
  }

  private rebuildCompassRose(origin: BoardOrigin): void {
    if (this.compassRoseGroup) {
      this.boardRoot.remove(this.compassRoseGroup);
      disposeNonSharedTree(this.compassRoseGroup);
    }
    this.compassRoseGroup = this.tokenAndFrame.createCompassRose(origin);
    this.compassBaseY = this.compassRoseGroup.position.y;
    this.boardRoot.add(this.compassRoseGroup);
  }

  private syncTiles(board: BoardView, animateDiff: boolean, isScenarioSetup: boolean): void {
    const nextTileIds = new Set<string>();
    const landCenters: WorldPoint2D[] = [];
    const landSigParts: string[] = [];

    for (const tile of board.tiles) {
      nextTileIds.add(tile.id);
      const pt = boardToWorld(tile.x, tile.y, this.currentOrigin);

      if (isLandTile(tile)) {
        landCenters.push(pt);
        landSigParts.push(tile.id);
      }

      const nextTerrainKey = computeTileTerrainKey(tile, isScenarioSetup);
      const nextHidden = !isScenarioSetup && Boolean(tile.kind === "fog" && tile.hidden);
      const nextToken = !nextHidden && tile.token !== null && tile.token > 0 ? tile.token : null;
      const existing = this.tileEntries.get(tile.id);

      if (existing && existing.terrainKey === nextTerrainKey) {
        // Static biome geometry unchanged — only diff the physical number token if edited!
        if (existing.tokenValue !== nextToken) {
          if (existing.tokenHandle) {
            existing.group.remove(existing.tokenHandle.group);
            existing.tokenHandle.dispose();
            delete existing.tokenHandle;
          }
          existing.tokenUnsettledSec = 0;
          if (nextToken !== null) {
            const handle = this.tokenAndFrame.createToken(nextToken);
            existing.group.add(handle.group);
            existing.tokenHandle = handle;
            if (animateDiff && !this.reducedMotion) {
              existing.tokenUnsettledSec = 0.38;
              this.hasUnsettledTokens = true;
              this.effects.triggerDropIn(handle.group, 0.7, 0.3);
            }
          }
          existing.tokenValue = nextToken;
          this.tokensBatchDirty = true;
        }
        continue;
      }

      this.tilesBatchDirty = true;
      this.tokensBatchDirty = true;
      const wasFogHidden = existing?.hidden === true;
      if (existing) {
        existing.tokenHandle?.dispose();
        this.tilesGroup.remove(existing.group);
        disposeNonSharedTree(existing.group);
        this.tileEntries.delete(tile.id);
      }

      const built = this.biomeFactory.buildTile(
        tile,
        board,
        this.currentOrigin,
        this.currentQualityProfile,
        isScenarioSetup
      );
      built.group.position.set(pt.x, 0, pt.z);

      let tokenHandle: TokenHandle | undefined;
      if (nextToken !== null) {
        tokenHandle = this.tokenAndFrame.createToken(nextToken);
        built.group.add(tokenHandle.group);
      }

      this.tilesGroup.add(built.group);

      const entry: TileEntry = {
        terrainKey: nextTerrainKey,
        tokenValue: nextToken,
        hidden: nextHidden,
        group: built.group,
        ...(built.updater ? { updater: built.updater } : {}),
        ...(tokenHandle ? { tokenHandle } : {}),
        tokenUnsettledSec: 0,
        worldX: pt.x,
        worldZ: pt.z
      };
      this.tileEntries.set(tile.id, entry);

      // Fog reveal burst when an unexplored fog tile flips (never during New World setup)
      if (animateDiff && !isScenarioSetup && !this.reducedMotion && wasFogHidden && !nextHidden) {
        const effTerrain = getEffectiveTerrain(tile);
        if (effTerrain) {
          this.effects.triggerFogReveal(new THREE.Vector3(pt.x, LAND_SURFACE_Y + 0.18, pt.z), effTerrain);
        }
      }
    }

    // Remove tiles no longer present
    for (const [id, entry] of this.tileEntries.entries()) {
      if (!nextTileIds.has(id)) {
        entry.tokenHandle?.dispose();
        this.tilesGroup.remove(entry.group);
        disposeNonSharedTree(entry.group);
        this.tileEntries.delete(id);
        this.tilesBatchDirty = true;
        this.tokensBatchDirty = true;
      }
    }

    // Refresh passive tile raycast cache
    const passiveHits: THREE.Object3D[] = [];
    for (const entry of this.tileEntries.values()) {
      entry.group.traverse((child) => {
        if (child.userData.passiveTileHit === true) {
          passiveHits.push(child);
        }
      });
    }
    this.passiveTileColliders = passiveHits;

    // Update ocean shoreline SDF uniforms ONLY when land hex set actually changes
    const nextLandSig = landSigParts.join(",");
    if (nextLandSig !== this.currentLandSignature) {
      this.currentLandSignature = nextLandSig;
      this.oceanAndSky.setLandCenters(landCenters, this.currentOrigin.radius);
    }
  }

  private syncPorts(board: BoardView): void {
    const nextIds = new Set<string>();
    for (const port of board.ports) {
      nextIds.add(port.id);
      const key = `${port.edgeId}|${port.type}`;
      const existing = this.portEntries.get(port.id);
      if (existing && existing.key === key) {
        continue;
      }
      if (existing) {
        this.portsGroup.remove(existing.group);
        disposeNonSharedTree(existing.group);
        this.portEntries.delete(port.id);
      }
      const group = this.worldEntities.createHarbor(port, board, this.currentOrigin);
      this.portsGroup.add(group);
      this.portEntries.set(port.id, { key, group });
      this.worldStaticBatchDirty = true;
    }

    for (const [id, entry] of this.portEntries.entries()) {
      if (!nextIds.has(id)) {
        this.portsGroup.remove(entry.group);
        disposeNonSharedTree(entry.group);
        this.portEntries.delete(id);
        this.worldStaticBatchDirty = true;
      }
    }
  }

  private computeEdgePlacement(
    edge: EdgeView,
    vertexById: Map<string, VertexView>,
    tileById: Map<string, TileView>,
    routeType: RouteType
  ): { x: number; y: number; z: number; dx: number; dz: number; length: number } | null {
    const vA = vertexById.get(edge.vertexIds[0]);
    const vB = vertexById.get(edge.vertexIds[1]);
    if (!vA || !vB) {
      return null;
    }

    const pA = boardToWorld(vA.x, vA.y, this.currentOrigin);
    const pB = boardToWorld(vB.x, vB.y, this.currentOrigin);
    const dx = pB.x - pA.x;
    const dz = pB.z - pA.z;
    const length = Math.hypot(dx, dz);
    let midX = (pA.x + pB.x) * 0.5;
    let midZ = (pA.z + pB.z) * 0.5;

    const isNaval = routeType === "ship" || routeType === "warship";
    const y = isNaval ? SHIP_WATER_Y : ROAD_SURFACE_Y;

    // On coastal edges, gently nudge ships toward adjacent sea water (or outward on board perimeter) and roads onto dry land
    if (edge.routeZone === "coast") {
      let nudged = false;
      let fallbackLandTile: TileView | null = null;
      for (const tid of edge.tileIds) {
        const tile = tileById.get(tid);
        if (!tile) {
          continue;
        }
        const tileIsLand = isLandTile(tile);
        if (tileIsLand && !fallbackLandTile) {
          fallbackLandTile = tile;
        }
        if ((isNaval && !tileIsLand) || (!isNaval && tileIsLand)) {
          const tPt = boardToWorld(tile.x, tile.y, this.currentOrigin);
          const toX = tPt.x - midX;
          const toZ = tPt.z - midZ;
          const dist = Math.hypot(toX, toZ);
          if (dist > 0.001) {
            const nudge = isNaval ? 0.22 : 0.11;
            midX += (toX / dist) * nudge;
            midZ += (toZ / dist) * nudge;
            nudged = true;
          }
          break;
        }
      }
      if (!nudged && isNaval && fallbackLandTile) {
        const landPt = boardToWorld(fallbackLandTile.x, fallbackLandTile.y, this.currentOrigin);
        const outX = midX - landPt.x;
        const outZ = midZ - landPt.z;
        const dist = Math.hypot(outX, outZ);
        if (dist > 0.001) {
          midX += (outX / dist) * 0.22;
          midZ += (outZ / dist) * 0.22;
        }
      }
    }

    return { x: midX, y, z: midZ, dx, dz, length };
  }

  private syncRoutes(board: BoardView, animateDiff: boolean): void {
    const vertexById = new Map<string, VertexView>();
    for (const v of board.vertices) {
      vertexById.set(v.id, v);
    }
    const tileById = new Map<string, TileView>();
    for (const t of board.tiles) {
      tileById.set(t.id, t);
    }

    const ownedEdgeIds = new Set<string>();
    const removedShipsByOwner = new Map<string, RouteEntry>();

    for (const edge of board.edges) {
      if (edge.ownerId && edge.color) {
        ownedEdgeIds.add(edge.id);
      }
    }

    // Detect removed edges first (so ship moves can animate sail from old -> new edge!)
    for (const [edgeId, entry] of this.routeEntries.entries()) {
      if (!ownedEdgeIds.has(edgeId)) {
        if (entry.routeType === "ship" || entry.routeType === "warship") {
          removedShipsByOwner.set(entry.ownerId, entry);
        } else {
          this.piecesBatchDirty = true;
        }
        this.routesGroup.remove(entry.group);
        disposeNonSharedTree(entry.group);
        this.routeEntries.delete(edgeId);
      }
    }

    for (const edge of board.edges) {
      if (!edge.ownerId || !edge.color) {
        continue;
      }

      const routeType: RouteType =
        edge.routeType ?? (edge.routeZone === "sea" ? "ship" : "road");
      const key = `${edge.ownerId}|${edge.color}|${routeType}`;
      const existing = this.routeEntries.get(edge.id);
      if (existing && existing.key === key) {
        continue;
      }

      const placement = this.computeEdgePlacement(edge, vertexById, tileById, routeType);
      if (!placement) {
        continue;
      }

      const wasUpgrade = existing !== undefined;
      if (existing) {
        if (existing.routeType === "road") {
          this.piecesBatchDirty = true;
        }
        this.routesGroup.remove(existing.group);
        disposeNonSharedTree(existing.group);
        this.routeEntries.delete(edge.id);
      }

      let meshGroup: THREE.Group;
      if (routeType === "warship") {
        meshGroup = this.pieceFactory.createWarship(edge.color);
      } else if (routeType === "ship") {
        meshGroup = this.pieceFactory.createShip(edge.color);
      } else {
        meshGroup = this.pieceFactory.createRoad(edge.color, Math.max(0.85, placement.length * 0.72));
      }

      alignModelAlongEdge(meshGroup, placement.dx, placement.dz);
      meshGroup.position.set(placement.x, placement.y, placement.z);
      this.routesGroup.add(meshGroup);

      const worldPos = new THREE.Vector3(placement.x, placement.y, placement.z);
      const bobPhase = placement.x * 0.7 + placement.z * 0.9;
      const unsettledSec = animateDiff && !this.reducedMotion ? 0.5 : 0;
      if (unsettledSec > 0) {
        this.hasUnsettledPieces = true;
      }
      if (routeType === "road") {
        this.piecesBatchDirty = true;
      }
      this.routeEntries.set(edge.id, {
        key,
        group: meshGroup,
        ownerId: edge.ownerId,
        color: edge.color,
        routeType,
        worldPos,
        baseY: placement.y,
        bobPhase,
        unsettledSec
      });

      if (animateDiff && !this.reducedMotion) {
        const movedFrom = !wasUpgrade ? removedShipsByOwner.get(edge.ownerId) : undefined;
        if (movedFrom && (routeType === "ship" || routeType === "warship")) {
          removedShipsByOwner.delete(edge.ownerId);
          this.effects.triggerShipSail(
            movedFrom.worldPos,
            worldPos,
            edge.color,
            routeType === "warship"
          );
        } else {
          this.effects.triggerDropIn(meshGroup, 0.85, 0.36);
        }
      }
    }
  }

  private syncBuildings(board: BoardView, animateDiff: boolean): void {
    const occupiedVertexIds = new Set<string>();

    for (const vertex of board.vertices) {
      const building = vertex.building;
      if (!building) {
        continue;
      }
      // Captured pirate fortresses already render a player-colored garrison model on this vertex;
      // suppress the overlapping base settlement until upgraded to a full city.
      if (
        building.type === "settlement" &&
        vertex.site?.type === "fortress" &&
        vertex.site.captured
      ) {
        continue;
      }
      occupiedVertexIds.add(vertex.id);

      const key = `${building.ownerId}|${building.color}|${building.type}`;
      const existing = this.buildingEntries.get(vertex.id);
      if (existing && existing.key === key) {
        continue;
      }
      if (existing) {
        this.buildingsGroup.remove(existing.group);
        disposeNonSharedTree(existing.group);
        this.buildingEntries.delete(vertex.id);
      }

      const pt = boardToWorld(vertex.x, vertex.y, this.currentOrigin);
      const meshGroup =
        building.type === "city"
          ? this.pieceFactory.createCity(building.color)
          : this.pieceFactory.createSettlement(building.color);

      // Subtle organic facing variation so villages feel handcrafted
      const yaw =
        Math.atan2(-pt.x, -pt.z) * 0.25 +
        ((vertex.id.charCodeAt(vertex.id.length - 1) % 6) * Math.PI) / 3;
      meshGroup.rotation.y = yaw;
      meshGroup.position.set(pt.x, BUILDING_BASE_Y, pt.z);
      this.buildingsGroup.add(meshGroup);

      const unsettledSec = animateDiff && !this.reducedMotion ? 0.5 : 0;
      if (unsettledSec > 0) {
        this.hasUnsettledPieces = true;
      }
      this.piecesBatchDirty = true;
      this.buildingEntries.set(vertex.id, { key, group: meshGroup, unsettledSec });

      if (animateDiff && !this.reducedMotion) {
        this.effects.triggerDropIn(meshGroup, 1.15, 0.42);
      }
    }

    for (const [id, entry] of this.buildingEntries.entries()) {
      if (!occupiedVertexIds.has(id)) {
        this.buildingsGroup.remove(entry.group);
        disposeNonSharedTree(entry.group);
        this.buildingEntries.delete(id);
        this.piecesBatchDirty = true;
      }
    }
  }

  private syncSites(board: BoardView, animateDiff: boolean): void {
    const vertexById = new Map<string, VertexView>();
    for (const v of board.vertices) {
      vertexById.set(v.id, v);
    }

    // Collect sites from board.sites + any vertex.site fallback, deduplicated by site.id
    const allSites = new Map<string, BoardSiteView>();
    for (const site of board.sites ?? []) {
      allSites.set(site.id, site);
    }
    for (const v of board.vertices) {
      if (v.site && !allSites.has(v.site.id)) {
        allSites.set(v.site.id, v.site);
      }
    }

    const offBoardWonders: Array<Extract<BoardSiteView, { type: "wonder" }>> = [];
    for (const site of allSites.values()) {
      const vertex = site.vertexId ? vertexById.get(site.vertexId) : undefined;
      if (!vertex) {
        if (site.type === "wonder") {
          offBoardWonders.push(site);
        }
        continue;
      }

      const key = computeSiteKey(site);
      const existing = this.siteEntries.get(site.id);
      if (existing && existing.key === key) {
        continue;
      }

      const pt = boardToWorld(vertex.x, vertex.y, this.currentOrigin);
      const worldPos = new THREE.Vector3(pt.x, BUILDING_BASE_Y + 0.35, pt.z);

      const prevProgress = existing?.progress ?? 0;
      const prevLairCount = existing?.pirateLairCount ?? 0;
      const prevCaptured = existing?.captured ?? false;

      if (existing) {
        this.sitesGroup.remove(existing.group);
        disposeNonSharedTree(existing.group);
        this.siteEntries.delete(site.id);
      }

      let group: THREE.Group;
      let progress = 0;
      let pirateLairCount = 0;
      let captured = false;

      switch (site.type) {
        case "wonder":
          group = this.worldEntities.createWonder(site);
          progress = site.progress;
          break;
        case "village":
          group = this.worldEntities.createClothVillage(site);
          break;
        case "fortress":
          group = this.worldEntities.createPirateFortress(site);
          pirateLairCount = site.pirateLairCount;
          captured = site.captured;
          break;
        case "landing":
          group = this.worldEntities.createLandingBeacon(site);
          break;
      }

      if (site.vertexId && (site.type === "wonder" || site.type === "village" || site.type === "fortress")) {
        const tipCol = new THREE.Mesh(this.vertexColliderGeo, this.invisibleMat);
        tipCol.position.y = 0.35;
        const pickData: PickTargetData = { kind: "vertex", id: site.vertexId };
        tipCol.userData.pickTarget = pickData;
        tipCol.userData.siteTooltipCollider = true;
        group.add(tipCol);
      }

      group.position.set(pt.x, BUILDING_BASE_Y, pt.z);
      this.sitesGroup.add(group);
      this.worldStaticBatchDirty = true;
      this.siteEntries.set(site.id, {
        key,
        type: site.type,
        progress,
        pirateLairCount,
        captured,
        group
      });

      if (animateDiff && existing && !this.reducedMotion) {
        if (site.type === "wonder" && progress > prevProgress) {
          this.effects.triggerWonderSparks(worldPos);
        } else if (
          site.type === "fortress" &&
          (pirateLairCount < prevLairCount || (captured && !prevCaptured))
        ) {
          this.effects.triggerCannonFlash(worldPos);
        }
      }
    }

    // Place off-board Wonders (e.g. Grand Monument, Grand Theater, Grand Castle, Great Library)
    // on a dedicated maritime monument plinth row along the northern board edge so all progress is visible in 3D.
    if (offBoardWonders.length > 0) {
      const spacing = HEX_RADIUS * 1.45;
      const rowSpan = (offBoardWonders.length - 1) * spacing;
      const rowZ = this.currentOrigin.minZ - HEX_RADIUS * 1.55;
      offBoardWonders.forEach((site, idx) => {
        const x = -rowSpan * 0.5 + idx * spacing;
        const key = `${computeSiteKey(site)}|offboard:${idx}:${offBoardWonders.length}`;
        const existing = this.siteEntries.get(site.id);
        if (existing && existing.key === key) {
          return;
        }
        const prevProgress = existing?.progress ?? 0;
        if (existing) {
          this.sitesGroup.remove(existing.group);
          disposeNonSharedTree(existing.group);
          this.siteEntries.delete(site.id);
        }
        const group = this.worldEntities.createWonder(site);
        group.position.set(x, WATER_LEVEL_Y + 0.14, rowZ);
        this.sitesGroup.add(group);
        this.worldStaticBatchDirty = true;
        this.siteEntries.set(site.id, {
          key,
          type: "wonder",
          progress: site.progress,
          pirateLairCount: 0,
          captured: false,
          group
        });
        if (animateDiff && existing && !this.reducedMotion && site.progress > prevProgress) {
          this.effects.triggerWonderSparks(new THREE.Vector3(x, WATER_LEVEL_Y + 0.48, rowZ));
        }
      });
    }

    for (const [id, entry] of this.siteEntries.entries()) {
      if (!allSites.has(id)) {
        this.sitesGroup.remove(entry.group);
        disposeNonSharedTree(entry.group);
        this.siteEntries.delete(id);
        this.worldStaticBatchDirty = true;
      }
    }

    const tooltipCols: THREE.Object3D[] = [];
    for (const entry of this.siteEntries.values()) {
      entry.group.traverse((child) => {
        if (child.userData.siteTooltipCollider === true) {
          tooltipCols.push(child);
        }
      });
    }
    this.siteTooltipColliders = tooltipCols;
  }

  private syncMarkers(board: BoardView): void {
    const markers = board.scenarioMarkers ?? [];
    const nextIds = new Set<string>();
    const occupiedBuildingVertices = new Set<string>();
    for (const v of board.vertices) {
      if (v.building) {
        occupiedBuildingVertices.add(v.id);
      }
    }
    const wonderSiteVertexIds = new Set<string>();
    const claimedWonderIds = new Set<string>();
    for (const site of board.sites ?? []) {
      if (site.type === "wonder") {
        if (site.vertexId) {
          wonderSiteVertexIds.add(site.vertexId);
        }
        if (site.claimed) {
          claimedWonderIds.add(site.wonderId);
        }
      }
    }

    for (const marker of markers) {
      // Avoid clipping wonder '!' pillars against an already rendered wonder plinth, claimed wonder, or settlement/city
      if (
        marker.type === "wonder_block" &&
        (occupiedBuildingVertices.has(marker.vertexId) ||
          wonderSiteVertexIds.has(marker.vertexId) ||
          (marker.wonderId !== undefined && claimedWonderIds.has(marker.wonderId)))
      ) {
        continue;
      }
      nextIds.add(marker.id);
      const key = computeMarkerKey(marker);
      const existing = this.markerEntries.get(marker.id);
      if (existing && existing.key === key) {
        continue;
      }
      if (existing) {
        this.markersGroup.remove(existing.group);
        disposeNonSharedTree(existing.group);
        this.markerEntries.delete(marker.id);
      }
      const group = this.worldEntities.createScenarioMarker(marker, board, this.currentOrigin);
      this.markersGroup.add(group);
      this.markerEntries.set(marker.id, { key, group });
      this.worldStaticBatchDirty = true;
    }

    for (const [id, entry] of this.markerEntries.entries()) {
      if (!nextIds.has(id)) {
        this.markersGroup.remove(entry.group);
        disposeNonSharedTree(entry.group);
        this.markerEntries.delete(id);
        this.worldStaticBatchDirty = true;
      }
    }
  }

  private getPirateCovePosition(): THREE.Vector3 {
    return new THREE.Vector3(
      this.currentOrigin.maxX + HEX_RADIUS * 1.62,
      WATER_LEVEL_Y,
      this.currentOrigin.minZ + HEX_RADIUS * 0.32
    );
  }

  private ensurePirateCove(): THREE.Group {
    if (this.pirateCoveContainer) {
      return this.pirateCoveContainer;
    }

    const container = new THREE.Group();
    container.name = "OffBoardPirateCove";

    const coveModel = this.worldEntities.createPirateCoveMarker();
    container.add(coveModel);

    // Pulsing amber-crimson highlight ring when clickable as pirate move target
    const haloMat = new THREE.MeshStandardMaterial({
      color: WADA.yellowOrange.num,
      emissive: WADA.carmineRed.num,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.5,
      transparent: true,
      opacity: 0.85
    });
    const halo = new THREE.Mesh(this.coveHaloGeo, haloMat);
    halo.position.y = 0.08;
    halo.visible = false;
    container.add(halo);
    this.pirateCoveHalo = halo;

    // Generous invisible collider for clicking the Pirate Cove directly in 3D
    const collider = new THREE.Mesh(this.pirateCoveColliderGeo, this.invisibleMat);
    collider.position.y = 0.45;
    const pickData: PickTargetData = { kind: "pirate_frame", id: PIRATE_FRAME_TILE_ID };
    collider.userData.pickTarget = pickData;
    collider.userData.pirateCoveCollider = true;
    container.add(collider);

    container.position.copy(this.getPirateCovePosition());
    this.occupantsGroup.add(container);
    this.pirateCoveContainer = container;
    return container;
  }

  private updatePirateCoveVisibility(
    pirateOnFrame: boolean,
    highlights: BoardHighlights | null
  ): void {
    const showCove = pirateOnFrame || Boolean(highlights?.highlightPirateFrame);
    if (!showCove) {
      if (this.pirateCoveContainer) {
        this.pirateCoveContainer.visible = false;
      }
      return;
    }

    const container = this.ensurePirateCove();
    container.visible = true;
    container.position.copy(this.getPirateCovePosition());

    if (this.pirateCoveHalo) {
      this.pirateCoveHalo.visible = Boolean(highlights?.highlightPirateFrame);
    }
  }

  private syncOccupants(
    board: BoardView,
    pirateOnFrame: boolean,
    animateDiff: boolean
  ): void {
    const robberTile = board.tiles.find((t) => t.robber || t.occupant === "robber") ?? null;
    const pirateTile = board.tiles.find((t) => t.occupant === "pirate") ?? null;
    const anyPirateBlockade = board.edges.some((e) => e.blockedByPirate === true);

    // 1. Robber figure
    if (robberTile) {
      if (!this.robberMesh) {
        this.robberMesh = this.worldEntities.createRobber();
        this.occupantsGroup.add(this.robberMesh);
      }
      this.robberMesh.visible = true;
      const pt = boardToWorld(robberTile.x, robberTile.y, this.currentOrigin);
      // Offset subtly beside center so number token remains legible
      const offsetX = robberTile.token !== null ? 0.46 : 0;
      const offsetZ = robberTile.token !== null ? 0.34 : 0;
      this.robberTargetPos.set(pt.x + offsetX, LAND_SURFACE_Y + 0.01, pt.z + offsetZ);
      if (!this.robberHasPosition || !animateDiff) {
        this.robberMesh.position.copy(this.robberTargetPos);
        this.robberHasPosition = true;
      }
    } else if (this.robberMesh) {
      this.robberMesh.visible = false;
    }

    // 2. Pirate Ship & Pirate Blockade Storm Ring
    if (pirateTile) {
      if (!this.pirateMesh) {
        this.pirateMesh = this.worldEntities.createPirateShip();
        this.occupantsGroup.add(this.pirateMesh);
      }
      this.pirateMesh.visible = true;
      const pt = boardToWorld(pirateTile.x, pirateTile.y, this.currentOrigin);
      this.pirateTargetPos.set(pt.x, SHIP_WATER_Y + 0.02, pt.z);
      if (!this.pirateHasPosition || !animateDiff) {
        this.pirateMesh.position.copy(this.pirateTargetPos);
        this.pirateHasPosition = true;
      }

      // Show blockade storm ring whenever pirate occupies a hex or blocks adjacent shipping routes
      if (anyPirateBlockade || pirateTile.occupant === "pirate") {
        if (!this.pirateBlockadeRing) {
          this.pirateBlockadeRing = this.worldEntities.createPirateBlockadeRing();
          this.occupantsGroup.add(this.pirateBlockadeRing);
        }
        this.pirateBlockadeRing.visible = true;
        this.pirateBlockadeRing.position.set(pt.x, WATER_LEVEL_Y + 0.04, pt.z);
      }
    } else if (pirateOnFrame) {
      // Dock pirate ship gracefully at the Off-Board Pirate Cove
      if (!this.pirateMesh) {
        this.pirateMesh = this.worldEntities.createPirateShip();
        this.occupantsGroup.add(this.pirateMesh);
      }
      this.pirateMesh.visible = true;
      const covePos = this.getPirateCovePosition();
      this.pirateTargetPos.set(covePos.x - 0.35, SHIP_WATER_Y + 0.02, covePos.z + 0.52);
      if (!this.pirateHasPosition || !animateDiff) {
        this.pirateMesh.position.copy(this.pirateTargetPos);
        this.pirateHasPosition = true;
      }
      if (this.pirateBlockadeRing) {
        this.pirateBlockadeRing.visible = false;
      }
    } else {
      if (this.pirateMesh) {
        this.pirateMesh.visible = false;
      }
      if (this.pirateBlockadeRing) {
        this.pirateBlockadeRing.visible = false;
      }
    }
  }

  private clearGhostsLayer(): void {
    this.ghostsGroup.clear();
    for (const im of this.ghostInstancedMeshes) {
      im.dispose();
    }
    this.ghostInstancedMeshes = [];
    for (const mat of this.ghostBatchMaterials) {
      mat.dispose();
    }
    this.ghostBatchMaterials = [];
    this.ghostAnimEntries = [];
    this.activePickColliders = [];
  }

  private rebuildGhostsAndPickables(
    board: BoardView,
    highlights: BoardHighlights | null
  ): void {
    this.clearGhostsLayer();

    const colliders: THREE.Object3D[] = [];

    // Include Pirate Cove collider when highlightPirateFrame is active
    if (highlights?.highlightPirateFrame) {
      const cove = this.ensurePirateCove();
      cove.traverse((node) => {
        if (node.userData.pirateCoveCollider === true) {
          colliders.push(node);
        }
      });
    }

    if (!highlights) {
      this.activePickColliders = colliders;
      return;
    }

    const vertexById = new Map<string, VertexView>();
    for (const v of board.vertices) {
      vertexById.set(v.id, v);
    }
    const tileById = new Map<string, TileView>();
    for (const t of board.tiles) {
      tileById.set(t.id, t);
    }
    const edgeById = new Map<string, EdgeView>();
    for (const e of board.edges) {
      edgeById.set(e.id, e);
    }

    const playerPalette = PLAYER_PALETTES[highlights.activePlayerColor];

    // 1. Highlighted Vertices (settlement, city, fortress, wonder, port)
    if (highlights.vertexKind !== "none" && highlights.vertexIds.size > 0) {
      const ghostKind = highlights.vertexKind;
      const ringMat = new THREE.MeshStandardMaterial({
        color:
          ghostKind === "fortress"
            ? WADA.eugeniaRedB.num
            : ghostKind === "wonder"
              ? WADA.yellowOcher.num
              : playerPalette.primary,
        emissive:
          ghostKind === "fortress"
            ? WADA.vandykeRed.num
            : ghostKind === "wonder"
              ? WADA.rawSienna.num
              : playerPalette.primary,
        emissiveIntensity: 0.72,
        roughness: 0.3,
        metalness: 0.4,
        transparent: true,
        opacity: 0.85
      });
      this.ghostBatchMaterials.push(ringMat);

      const validVertices: VertexView[] = [];
      for (const vertexId of highlights.vertexIds) {
        const v = vertexById.get(vertexId);
        if (v) {
          validVertices.push(v);
        }
      }

      if (validVertices.length > 0) {
        const ringInstanced = new THREE.InstancedMesh(
          this.vertexRingGeo,
          ringMat,
          validVertices.length
        );
        ringInstanced.frustumCulled = false;
        const dummy = new THREE.Matrix4();
        validVertices.forEach((vertex, idx) => {
          const pt = boardToWorld(vertex.x, vertex.y, this.currentOrigin);
          const pickKey = `vertex:${vertex.id}`;

          dummy.makeTranslation(pt.x, BUILDING_BASE_Y + 0.04, pt.z);
          ringInstanced.setMatrixAt(idx, dummy);

          // 3D translucent placement ghost from PieceFactory
          const ghost = this.pieceFactory.createPlacementGhost(
            ghostKind,
            highlights.activePlayerColor
          );
          const baseY = BUILDING_BASE_Y + 0.05;
          ghost.position.set(pt.x, baseY, pt.z);
          this.ghostsGroup.add(ghost);

          this.ghostAnimEntries.push({
            pickKey,
            group: ghost,
            baseY,
            phase: idx * 0.45,
            isRingOnly: false
          });

          // Generous invisible collider
          const colMesh = new THREE.Mesh(this.vertexColliderGeo, this.invisibleMat);
          colMesh.position.set(pt.x, BUILDING_BASE_Y + 0.28, pt.z);
          const pickData: PickTargetData = { kind: "vertex", id: vertex.id };
          colMesh.userData.pickTarget = pickData;
          this.ghostsGroup.add(colMesh);
          colliders.push(colMesh);
        });
        ringInstanced.instanceMatrix.needsUpdate = true;
        this.ghostsGroup.add(ringInstanced);
        this.ghostInstancedMeshes.push(ringInstanced);
      }
    }

    // 2. Highlighted Edges (road, ship, move_ship_source, move_ship_target, port, coastal_choice)
    const moveSourceHaloMat = new THREE.MeshStandardMaterial({
      color: WADA.calamineBlue.num,
      emissive: WADA.antwarpBlue.num,
      emissiveIntensity: 0.78,
      roughness: 0.28,
      metalness: 0.45,
      transparent: true,
      opacity: 0.88
    });
    const coastalHaloMat = new THREE.MeshStandardMaterial({
      color: WADA.yellowOcher.num,
      emissive: WADA.rawSienna.num,
      emissiveIntensity: 0.78,
      roughness: 0.28,
      metalness: 0.45,
      transparent: true,
      opacity: 0.88
    });
    this.ghostBatchMaterials.push(moveSourceHaloMat, coastalHaloMat);

    const addEdgeCollider = (
      edgeId: string,
      placement: { x: number; y: number; z: number; dx: number; dz: number; length: number }
    ): void => {
      const colHolder = new THREE.Group();
      colHolder.userData.engineOwned = true;
      const colMesh = new THREE.Mesh(this.edgeColliderGeo, this.invisibleMat);
      colMesh.scale.set(Math.max(0.95, placement.length * 0.85), 1, 1);
      colMesh.position.set(placement.x, placement.y + 0.22, placement.z);
      colMesh.rotation.y = Math.atan2(-placement.dz, placement.dx);
      const pickData: PickTargetData = { kind: "edge", id: edgeId };
      colMesh.userData.pickTarget = pickData;
      colHolder.add(colMesh);
      this.ghostsGroup.add(colHolder);
      colliders.push(colMesh);
    };

    if (highlights.edgeKind !== "none" && highlights.edgeIds.size > 0) {
      let idx = 0;
      for (const edgeId of highlights.edgeIds) {
        const edge = edgeById.get(edgeId);
        if (!edge) {
          continue;
        }
        const perEdgeKind = highlights.edgeKindById?.get(edgeId) ?? highlights.edgeKind;
        const isMoveSource = perEdgeKind === "move_ship_source";
        const isCoastal = perEdgeKind === "coastal_choice";
        const ghostKind: "road" | "ship" | "port" =
          perEdgeKind === "road"
            ? "road"
            : perEdgeKind === "port"
              ? "port"
              : "ship";

        const effectiveRouteType: RouteType =
          perEdgeKind === "road" || perEdgeKind === "coastal_choice" ? "road" : "ship";
        const placement = this.computeEdgePlacement(edge, vertexById, tileById, effectiveRouteType);
        if (!placement) {
          continue;
        }
        const pickKey = `edge:${edgeId}`;

        if (isMoveSource || isCoastal) {
          const ringGroup = new THREE.Group();
          ringGroup.userData.engineOwned = true;
          const halo = new THREE.Mesh(
            this.shipHaloGeo,
            isMoveSource ? moveSourceHaloMat : coastalHaloMat
          );
          ringGroup.add(halo);
          const baseY = isCoastal ? ROAD_SURFACE_Y + 0.06 : SHIP_WATER_Y + 0.09;
          ringGroup.position.set(placement.x, baseY, placement.z);
          this.ghostsGroup.add(ringGroup);

          this.ghostAnimEntries.push({
            pickKey,
            group: ringGroup,
            baseY,
            phase: idx * 0.4,
            isRingOnly: true
          });
        } else {
          const ghost = this.pieceFactory.createPlacementGhost(
            ghostKind,
            highlights.activePlayerColor,
            Math.max(0.85, placement.length * 0.72)
          );
          alignModelAlongEdge(ghost, placement.dx, placement.dz);
          const baseY = placement.y + 0.06;
          ghost.position.set(placement.x, baseY, placement.z);
          this.ghostsGroup.add(ghost);

          this.ghostAnimEntries.push({
            pickKey,
            group: ghost,
            baseY,
            phase: idx * 0.4,
            isRingOnly: false
          });
        }

        addEdgeCollider(edgeId, placement);
        idx += 1;
      }
    }

    // Extra bright halo + click collider under currently selected ship source (allows click-to-deselect)
    if (highlights.selectedShipEdgeId) {
      const selectedEdge = edgeById.get(highlights.selectedShipEdgeId);
      if (selectedEdge) {
        const placement = this.computeEdgePlacement(selectedEdge, vertexById, tileById, "ship");
        if (placement) {
          const selGroup = new THREE.Group();
          selGroup.userData.engineOwned = true;
          const selMat = new THREE.MeshStandardMaterial({
            color: WADA.naplesYellow.num,
            emissive: WADA.orangeYellow.num,
            emissiveIntensity: 1.0,
            roughness: 0.25,
            metalness: 0.6,
            transparent: true,
            opacity: 0.92
          });
          this.ghostBatchMaterials.push(selMat);
          const halo = new THREE.Mesh(this.shipHaloGeo, selMat);
          halo.scale.setScalar(1.15);
          selGroup.add(halo);
          selGroup.position.set(placement.x, SHIP_WATER_Y + 0.10, placement.z);
          this.ghostsGroup.add(selGroup);
          addEdgeCollider(highlights.selectedShipEdgeId, placement);
        }
      }
    }

    // Subtle source halos + click colliders on other movable ships so the player can switch source ship directly on the board
    if (highlights.movableShipSourceIds && highlights.movableShipSourceIds.size > 0) {
      let srcIdx = 0;
      for (const sourceEdgeId of highlights.movableShipSourceIds) {
        const sourceEdge = edgeById.get(sourceEdgeId);
        if (!sourceEdge) {
          continue;
        }
        const placement = this.computeEdgePlacement(sourceEdge, vertexById, tileById, "ship");
        if (!placement) {
          continue;
        }
        const ringGroup = new THREE.Group();
        ringGroup.userData.engineOwned = true;
        const halo = new THREE.Mesh(this.shipHaloGeo, moveSourceHaloMat);
        halo.scale.setScalar(0.92);
        ringGroup.add(halo);
        const baseY = SHIP_WATER_Y + 0.08;
        ringGroup.position.set(placement.x, baseY, placement.z);
        this.ghostsGroup.add(ringGroup);

        this.ghostAnimEntries.push({
          pickKey: `edge:${sourceEdgeId}`,
          group: ringGroup,
          baseY,
          phase: srcIdx * 0.4,
          isRingOnly: true
        });
        addEdgeCollider(sourceEdgeId, placement);
        srcIdx += 1;
      }
    }

    // 3. Highlighted Tiles (robber, pirate, scenario_setup)
    if (highlights.tileKind !== "none" && highlights.tileIds.size > 0) {
      const ringColor =
        highlights.tileKind === "robber"
          ? WADA.scarlet.num
          : highlights.tileKind === "pirate"
            ? WADA.veniceGreen.num
            : WADA.yellowOcher.num;
      const ringEmissive =
        highlights.tileKind === "robber"
          ? WADA.vandykeRed.num
          : highlights.tileKind === "pirate"
            ? WADA.vandarPoelsBlue.num
            : WADA.rawSienna.num;

      const tileRingMat = new THREE.MeshStandardMaterial({
        color: ringColor,
        emissive: ringEmissive,
        emissiveIntensity: 0.85,
        roughness: 0.32,
        metalness: 0.35,
        transparent: true,
        opacity: 0.82
      });
      this.ghostBatchMaterials.push(tileRingMat);

      let idx = 0;
      for (const tileId of highlights.tileIds) {
        const tile = tileById.get(tileId);
        if (!tile) {
          continue;
        }
        const pt = boardToWorld(tile.x, tile.y, this.currentOrigin);
        const baseY = isLandTile(tile) ? LAND_SURFACE_Y + 0.045 : WATER_LEVEL_Y + 0.06;
        const pickKey = `tile:${tileId}`;

        const ringGroup = new THREE.Group();
        ringGroup.userData.engineOwned = true;
        const ringMesh = new THREE.Mesh(this.tileRingGeo, tileRingMat);
        ringGroup.add(ringMesh);
        ringGroup.position.set(pt.x, baseY, pt.z);
        this.ghostsGroup.add(ringGroup);

        this.ghostAnimEntries.push({
          pickKey,
          group: ringGroup,
          baseY,
          phase: idx * 0.28,
          isRingOnly: true
        });

        const colHolder = new THREE.Group();
        colHolder.userData.engineOwned = true;
        const colMesh = new THREE.Mesh(this.tileColliderGeo, this.invisibleMat);
        colMesh.position.set(pt.x, baseY + 0.06, pt.z);
        const pickData: PickTargetData = { kind: "tile", id: tileId };
        colMesh.userData.pickTarget = pickData;
        colHolder.add(colMesh);
        this.ghostsGroup.add(colHolder);
        colliders.push(colMesh);
        idx += 1;
      }
    }

    this.activePickColliders = colliders;
  }

  private refreshTokenHighlights(): void {
    const roll = this.activeRollTotal;
    const robberTileIds = new Set<string>();
    if (this.currentBoard) {
      for (const t of this.currentBoard.tiles) {
        if (t.robber || t.occupant === "robber") {
          robberTileIds.add(t.id);
        }
      }
    }

    const activeIds: string[] = [];
    for (const [tileId, entry] of this.tileEntries.entries()) {
      if (!entry.tokenHandle) {
        continue;
      }
      const active =
        roll !== null &&
        entry.tokenHandle.value === roll &&
        !robberTileIds.has(tileId);
      entry.tokenHandle.setHighlighted(active);
      if (active) {
        activeIds.push(tileId);
      }
    }

    const nextSig = activeIds.join(",");
    if (this.tokensBatchDirty || nextSig !== this.highlightedTokenSig) {
      this.highlightedTokenSig = nextSig;
      this.boardRoot.updateMatrixWorld(true);
      this.rebuildTokensBatch();
    }
  }

  public resize(): void {
    if (this.disposed) {
      return;
    }
    this.canvasRect = null;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    if (width === this.cssWidth && height === this.cssHeight) {
      return;
    }
    this.cssWidth = width;
    this.cssHeight = height;

    this.applyEffectivePixelRatio();
    this.renderer.setSize(width, height, false);
    this.cameraRig.setAspect(width / height);
  }

  private updateDynamicResolution(workMs: number): void {
    if (this.isSoftwareRenderer) {
      return;
    }
    if (this.drsWarmupFrames > 0) {
      this.drsWarmupFrames -= 1;
      return;
    }
    if (workMs <= 0 || workMs > 140) {
      return;
    }

    this.emaWorkMs = this.emaWorkMs * 0.9 + workMs * 0.1;
    this.drsSampleFrames += 1;
    if (this.drsSampleFrames < 90) {
      return;
    }
    this.drsSampleFrames = 0;

    if (this.emaWorkMs > 22.0) {
      this.drsFastWindows = 0;
      if (this.drsScale > 0.85) {
        this.drsScale = Math.max(0.85, this.drsScale - 0.08);
        this.applyEffectivePixelRatio();
        this.renderer.setSize(this.cssWidth, this.cssHeight, false);
      }
      return;
    }

    if (this.emaWorkMs < 11.0 && this.drsScale < 1.0) {
      this.drsFastWindows += 1;
      if (this.drsFastWindows >= 2) {
        this.drsFastWindows = 0;
        this.drsScale = Math.min(1.0, this.drsScale + 0.08);
        this.applyEffectivePixelRatio();
        this.renderer.setSize(this.cssWidth, this.cssHeight, false);
      }
    } else {
      this.drsFastWindows = 0;
    }
  }

  private startLoop(): void {
    if (this.rafId !== null || this.disposed || this.contextLost || this.pageHidden) {
      return;
    }
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number): void => {
      if (this.disposed || this.contextLost || this.pageHidden) {
        this.rafId = null;
        return;
      }
      this.rafId = window.requestAnimationFrame(tick);

      const rawFrameMs = nowMs - this.lastFrameMs;
      const deltaSec = Math.min(0.05, Math.max(0.0001, rawFrameMs / 1000));
      this.lastFrameMs = nowMs;
      if (!this.reducedMotion) {
        this.elapsedSec += deltaSec;
      }

      const workStartMs = performance.now();
      this.updateFrame(this.elapsedSec, deltaSec);
      this.renderFrame();
      this.updateDynamicResolution(performance.now() - workStartMs);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private updateFrame(elapsedSec: number, deltaSec: number): void {
    this.processPendingHover();

    const rm = this.reducedMotion;
    this.oceanAndSky.update(rm ? 0 : elapsedSec);
    this.biomeFactory.updateAnimations?.(rm ? 0 : elapsedSec);
    this.cameraRig.update(deltaSec);
    this.effects.update(elapsedSec, deltaSec);
    this.diceTray.update(deltaSec);

    if (!rm && this.renderer.shadowMap.enabled) {
      this.shadowFrameTick = (this.shadowFrameTick + 1) % 3;
      if (this.shadowFrameTick === 0) {
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    // Fold newly dropped-in roads/settlements/cities into the static pieces batch once their spring settles
    if (this.hasUnsettledPieces) {
      this.markShadowDirty();
      let stillUnsettled = false;
      let anyJustSettled = false;
      for (const b of this.buildingEntries.values()) {
        if (b.unsettledSec > 0) {
          b.unsettledSec = Math.max(0, b.unsettledSec - deltaSec);
          if (b.unsettledSec > 0) {
            stillUnsettled = true;
          } else {
            anyJustSettled = true;
          }
        }
      }
      for (const r of this.routeEntries.values()) {
        if (r.unsettledSec > 0) {
          r.unsettledSec = Math.max(0, r.unsettledSec - deltaSec);
          if (r.unsettledSec > 0) {
            stillUnsettled = true;
          } else if (r.routeType === "road") {
            anyJustSettled = true;
          }
        }
      }
      this.hasUnsettledPieces = stillUnsettled;
      if (anyJustSettled) {
        this.boardRoot.updateMatrixWorld(true);
        this.rebuildPiecesStaticBatch();
        this.markShadowDirty();
      }
    }

    // Fold newly dropped-in number tokens into tokensBatch once their drop-in finishes
    if (this.hasUnsettledTokens) {
      let stillUnsettledTokens = false;
      let anyTokenJustSettled = false;
      for (const entry of this.tileEntries.values()) {
        if (entry.tokenUnsettledSec > 0) {
          entry.tokenUnsettledSec = Math.max(0, entry.tokenUnsettledSec - deltaSec);
          if (entry.tokenUnsettledSec > 0) {
            stillUnsettledTokens = true;
          } else {
            anyTokenJustSettled = true;
          }
        }
      }
      this.hasUnsettledTokens = stillUnsettledTokens;
      if (anyTokenJustSettled) {
        this.boardRoot.updateMatrixWorld(true);
        this.rebuildTokensBatch();
      }
    }

    // Per-tile biome animations (frozen under prefers-reduced-motion) & rolled token pulse
    if (!rm) {
      for (const entry of this.tileEntries.values()) {
        entry.updater?.update(elapsedSec, deltaSec);
        entry.tokenHandle?.update(elapsedSec);
      }
    }

    // Gentle ocean wave bob on ships & warships
    for (const route of this.routeEntries.values()) {
      if (route.routeType === "ship" || route.routeType === "warship") {
        if (rm) {
          route.group.position.y = route.baseY;
          route.group.rotation.z = 0;
        } else {
          route.group.position.y = route.baseY + Math.sin(elapsedSec * 2.1 + route.bobPhase) * 0.022;
          route.group.rotation.z = Math.sin(elapsedSec * 1.65 + route.bobPhase) * 0.045;
        }
      }
    }

    // Smooth occupant glide (snaps instantly under prefers-reduced-motion)
    const glideAlpha = rm ? 1 : 1 - Math.exp(-8.5 * deltaSec);
    if (this.robberMesh && this.robberMesh.visible) {
      if (this.robberMesh.position.distanceToSquared(this.robberTargetPos) > 0.0004) {
        this.robberMesh.position.lerp(this.robberTargetPos, glideAlpha);
        this.markShadowDirty();
      }
    }
    if (this.pirateMesh && this.pirateMesh.visible) {
      const dx = this.pirateTargetPos.x - this.pirateMesh.position.x;
      const dz = this.pirateTargetPos.z - this.pirateMesh.position.z;
      if (dx * dx + dz * dz > 0.0004) {
        this.pirateMesh.position.x += dx * glideAlpha;
        this.pirateMesh.position.z += dz * glideAlpha;
        this.markShadowDirty();
      }
      this.pirateMesh.position.y = rm ? this.pirateTargetPos.y : this.pirateTargetPos.y + Math.sin(elapsedSec * 2.2) * 0.028;
      this.pirateMesh.rotation.z = rm ? 0 : Math.sin(elapsedSec * 1.7) * 0.055;
    }

    if (this.pirateBlockadeRing && this.pirateBlockadeRing.visible && !rm) {
      this.pirateBlockadeRing.rotation.y = elapsedSec * 0.45;
    }

    if (this.pirateCoveHalo && this.pirateCoveHalo.visible) {
      const hoverBoost = this.hoveredPickKey === `pirate_frame:${PIRATE_FRAME_TILE_ID}` ? 1.12 : 1.0;
      const pulse = (rm ? 1.0 : 1.0 + Math.sin(elapsedSec * 4.2) * 0.07) * hoverBoost;
      this.pirateCoveHalo.scale.set(pulse, 1, pulse);
    }

    if (this.compassRoseGroup) {
      this.compassRoseGroup.position.y = rm
        ? this.compassBaseY
        : this.compassBaseY + Math.sin(elapsedSec * 1.35) * 0.022;
    }

    // Placement ghost breathing pulse + crisp hover levitation
    for (const ghost of this.ghostAnimEntries) {
      const isHovered = this.hoveredPickKey === ghost.pickKey;
      const pulse = rm ? 0 : Math.sin(elapsedSec * 3.6 + ghost.phase);
      const lift = isHovered ? 0.14 : rm ? 0.04 : 0.03 + (pulse * 0.5 + 0.5) * 0.045;
      const lerpAlpha = rm ? 1 : 1 - Math.exp(-14 * deltaSec);
      ghost.group.position.y = THREE.MathUtils.lerp(
        ghost.group.position.y,
        ghost.baseY + lift,
        lerpAlpha
      );
      const targetScale = isHovered
        ? ghost.isRingOnly
          ? 1.06
          : 1.14
        : 1.0 + pulse * 0.025;
      const nextScale = THREE.MathUtils.lerp(
        ghost.group.scale.x,
        targetScale,
        lerpAlpha
      );
      ghost.group.scale.set(nextScale, ghost.isRingOnly ? 1 : nextScale, nextScale);
    }
  }

  private renderFrame(): void {
    if (this.contextLost) {
      return;
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.cssWidth, this.cssHeight);
    this.renderer.render(this.scene, this.camera);

    // Render physical 3D wooden & felt dice tray cleanly in bottom-right inset (zero board clipping)
    this.diceTray.render(this.renderer, this.cssWidth, this.cssHeight);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.unbindPointerEvents();
    this.unbindLifecycleEvents();
    this.clearAllBoardLayers();

    for (const geo of this.sharedGeos) {
      geo.dispose();
    }
    for (const mat of this.sharedMats) {
      mat.dispose();
    }
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;

    this.biomeFactory.dispose();
    this.pieceFactory.dispose();
    this.worldEntities.dispose();
    this.effects.dispose();
    this.tokenAndFrame.dispose();
    this.oceanAndSky.dispose();
    this.cameraRig.dispose();
    this.diceTray.dispose();
    this.batchPool.dispose();

    this.scene.clear();
    this.renderer.dispose();

    const dom = this.renderer.domElement;
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
