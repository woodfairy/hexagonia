import {
  PLAYER_COLORS,
  WONDER_IDS,
  type BoardSiteView,
  type BoardView,
  type BuildingType,
  type EdgeView,
  type PlayerColor,
  type PortType,
  type PortView,
  type Resource,
  type ResourceMap,
  type RouteType,
  type RouteZone,
  type ScenarioId,
  type ScenarioMarkerView,
  type TileKind,
  type TileOccupant,
  type TileTerrain,
  type TileView,
  type VertexView,
  type WonderId,
  type WonderRequirementId
} from "@hexagonia/shared";
import {
  BACKEND_X_SCALE,
  BACKEND_Y_SCALE,
  type ShowcaseBoardData
} from "../artSpec";

const UNIT_HEX_RADIUS = 1;
const HEX_WIDTH = Math.sqrt(3) * UNIT_HEX_RADIUS;
const HEX_HEIGHT = 2 * UNIT_HEX_RADIUS;

const CORNER_OFFSETS: readonly (readonly [number, number])[] = [
  [Math.cos(-Math.PI / 6), Math.sin(-Math.PI / 6)],
  [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)],
  [Math.cos(Math.PI / 2), Math.sin(Math.PI / 2)],
  [Math.cos((5 * Math.PI) / 6), Math.sin((5 * Math.PI) / 6)],
  [Math.cos((7 * Math.PI) / 6), Math.sin((7 * Math.PI) / 6)],
  [Math.cos((3 * Math.PI) / 2), Math.sin((3 * Math.PI) / 2)]
];

interface TileSpec {
  q: number;
  r: number;
  terrain: TileTerrain;
  token?: number | null;
  kind?: TileKind;
  hidden?: boolean;
  robber?: boolean;
  occupant?: TileOccupant | null;
}

const DEFAULT_WONDER_COST: ResourceMap = {
  brick: 1,
  lumber: 1,
  ore: 2,
  grain: 1,
  wool: 1
};

const WONDER_REQUIREMENTS: Record<WonderId, WonderRequirementId> = {
  great_wall: "great_wall_marker",
  great_bridge: "great_bridge_marker",
  grand_monument: "city_and_six_vp",
  grand_theater: "two_cities",
  grand_castle: "two_cities",
  lighthouse: "lighthouse_marker",
  great_library: "city_at_port_with_long_route"
};

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function axialToUnit(q: number, r: number): [number, number] {
  return [HEX_WIDTH * (q + r / 2), HEX_HEIGHT * 0.75 * r];
}

function coordKey(q: number, r: number): string {
  return `${q}:${r}`;
}

function terrainToResource(terrain: TileTerrain): Resource | "desert" {
  if (terrain === "sea" || terrain === "gold" || terrain === "desert") {
    return "desert";
  }
  return terrain;
}

function isSeaLike(tile: TileView): boolean {
  return tile.kind === "sea" || tile.terrain === "sea";
}

class DeterministicBoardBuilder {
  private readonly tiles: TileView[] = [];
  private readonly tilesByCoord = new Map<string, TileView>();
  private readonly tilesById = new Map<string, TileView>();
  private readonly verticesById = new Map<string, VertexView>();
  private readonly edgesById = new Map<string, EdgeView>();
  private readonly ports: PortView[] = [];
  private readonly portEdgeIds = new Set<string>();
  private readonly sites: BoardSiteView[] = [];
  private readonly scenarioMarkers: ScenarioMarkerView[] = [];

  constructor(specs: readonly TileSpec[]) {
    const vertexByPosKey = new Map<string, VertexView>();
    const edgeByVertKey = new Map<string, EdgeView>();

    for (let index = 0; index < specs.length; index += 1) {
      const spec = specs[index];
      if (!spec) continue;
      const key = coordKey(spec.q, spec.r);
      if (this.tilesByCoord.has(key)) continue;

      const tileId = `tile-${this.tiles.length}`;
      const [cx, cy] = axialToUnit(spec.q, spec.r);
      const vertexIds: string[] = [];
      const edgeIds: string[] = [];

      for (let corner = 0; corner < 6; corner += 1) {
        const offset = CORNER_OFFSETS[corner];
        if (!offset) continue;
        const vx = round4(cx + offset[0] * UNIT_HEX_RADIUS);
        const vy = round4(cy + offset[1] * UNIT_HEX_RADIUS);
        const posKey = `${vx}:${vy}`;

        let vertex = vertexByPosKey.get(posKey);
        if (!vertex) {
          vertex = {
            id: `vertex-${vertexByPosKey.size}`,
            x: round4(vx * BACKEND_X_SCALE),
            y: round4(vy * BACKEND_Y_SCALE),
            tileIds: [],
            edgeIds: [],
            adjacentVertexIds: [],
            building: null,
            portType: null,
            site: null,
            islandId: null,
            coastal: false
          };
          vertexByPosKey.set(posKey, vertex);
          this.verticesById.set(vertex.id, vertex);
        }

        vertex.tileIds.push(tileId);
        vertexIds.push(vertex.id);
      }

      for (let side = 0; side < vertexIds.length; side += 1) {
        const a = vertexIds[side];
        const b = vertexIds[(side + 1) % vertexIds.length];
        if (!a || !b) continue;
        const edgeKey = a < b ? `${a}|${b}` : `${b}|${a}`;

        let edge = edgeByVertKey.get(edgeKey);
        if (!edge) {
          edge = {
            id: `edge-${edgeByVertKey.size}`,
            vertexIds: [a, b],
            tileIds: [],
            ownerId: null,
            color: null,
            routeType: null,
            routeZone: "land",
            roadAllowed: true,
            shipAllowed: false,
            movable: false,
            blockedByPirate: false,
            placedOnTurn: null
          };
          edgeByVertKey.set(edgeKey, edge);
          this.edgesById.set(edge.id, edge);
        }

        edge.tileIds.push(tileId);
        edgeIds.push(edge.id);
      }

      const isFog = spec.kind === "fog" || spec.hidden === true;
      const isSea = !isFog && (spec.kind === "sea" || spec.terrain === "sea");
      const kind: TileKind = isFog ? "fog" : isSea ? "sea" : "land";
      const occupant: TileOccupant | null =
        spec.occupant ?? (spec.robber ? "robber" : null);

      const tile: TileView = {
        id: tileId,
        q: spec.q,
        r: spec.r,
        x: round4(cx * BACKEND_X_SCALE),
        y: round4(cy * BACKEND_Y_SCALE),
        resource: terrainToResource(spec.terrain),
        kind,
        terrain: spec.terrain,
        token: isSea || isFog || spec.terrain === "desert" ? null : (spec.token ?? null),
        robber: Boolean(spec.robber) || occupant === "robber",
        occupant,
        hidden: isFog,
        discovered: !isFog,
        vertexIds,
        edgeIds
      };

      this.tiles.push(tile);
      this.tilesByCoord.set(key, tile);
      this.tilesById.set(tile.id, tile);
    }

    // Wire vertex adjacency and edge route zones
    for (const edge of this.edgesById.values()) {
      const [a, b] = edge.vertexIds;
      const vA = this.verticesById.get(a);
      const vB = this.verticesById.get(b);
      if (vA && vB) {
        vA.edgeIds.push(edge.id);
        vB.edgeIds.push(edge.id);
        if (!vA.adjacentVertexIds.includes(vB.id)) {
          vA.adjacentVertexIds.push(vB.id);
        }
        if (!vB.adjacentVertexIds.includes(vA.id)) {
          vB.adjacentVertexIds.push(vA.id);
        }
      }

      let hasLand = false;
      let hasSea = false;
      for (const tid of edge.tileIds) {
        const tile = this.tilesById.get(tid);
        if (!tile) continue;
        if (isSeaLike(tile)) {
          hasSea = true;
        } else {
          hasLand = true;
        }
      }

      let routeZone: RouteZone = "land";
      if (!hasLand) {
        routeZone = "sea";
      } else if (hasSea || edge.tileIds.length === 1) {
        routeZone = "coast";
      }
      edge.routeZone = routeZone;
      edge.roadAllowed = routeZone === "land" || routeZone === "coast";
      edge.shipAllowed = routeZone === "sea" || routeZone === "coast";
    }

    for (const vertex of this.verticesById.values()) {
      let hasLand = false;
      let hasSea = false;
      for (const tid of vertex.tileIds) {
        const tile = this.tilesById.get(tid);
        if (!tile) continue;
        if (isSeaLike(tile)) {
          hasSea = true;
        } else {
          hasLand = true;
        }
      }
      vertex.coastal = hasLand && (hasSea || vertex.tileIds.length < 3);
    }
  }

  getVertexId(q: number, r: number, corner: number): string | null {
    const tile = this.tilesByCoord.get(coordKey(q, r));
    if (!tile) return null;
    const vid = tile.vertexIds[((corner % 6) + 6) % 6];
    return vid ?? null;
  }

  getEdgeId(q: number, r: number, side: number): string | null {
    const tile = this.tilesByCoord.get(coordKey(q, r));
    if (!tile) return null;
    const eid = tile.edgeIds[((side % 6) + 6) % 6];
    return eid ?? null;
  }

  placeBuilding(
    q: number,
    r: number,
    corner: number,
    color: PlayerColor,
    type: BuildingType
  ): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    const vertex = this.verticesById.get(vid);
    if (!vertex || vertex.building || vertex.site) return;
    vertex.building = {
      ownerId: `showcase-${color}`,
      color,
      type
    };
  }

  placeRoute(
    q: number,
    r: number,
    side: number,
    color: PlayerColor,
    routeType: RouteType
  ): void {
    const eid = this.getEdgeId(q, r, side);
    if (!eid) return;
    const edge = this.edgesById.get(eid);
    if (!edge || edge.ownerId) return;
    edge.ownerId = `showcase-${color}`;
    edge.color = color;
    edge.routeType = routeType;
  }

  placePort(q: number, r: number, side: number, type: PortType): void {
    const eid = this.getEdgeId(q, r, side);
    if (!eid || this.portEdgeIds.has(eid)) return;
    const edge = this.edgesById.get(eid);
    if (!edge) return;

    this.portEdgeIds.add(eid);
    const port: PortView = {
      id: `port-${this.ports.length}`,
      edgeId: eid,
      vertexIds: [edge.vertexIds[0], edge.vertexIds[1]],
      type
    };
    this.ports.push(port);

    for (const vid of port.vertexIds) {
      const vertex = this.verticesById.get(vid);
      if (vertex) {
        vertex.portType = type;
        vertex.coastal = true;
      }
    }
  }

  placeWonder(
    q: number,
    r: number,
    corner: number,
    wonderId: WonderId,
    progress: number,
    claimedColor: PlayerColor | null
  ): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    const vertex = this.verticesById.get(vid);
    if (!vertex || vertex.building || vertex.site) return;

    const site: BoardSiteView = {
      id: `site-wonder-${this.sites.length}`,
      vertexId: vid,
      type: "wonder",
      scenarioId: "seafarers.wonders_of_catan",
      wonderId,
      requirementId: WONDER_REQUIREMENTS[wonderId],
      buildCost: { ...DEFAULT_WONDER_COST },
      progress,
      maxProgress: 4,
      claimed: claimedColor !== null,
      ownerId: claimedColor ? `showcase-${claimedColor}` : null,
      color: claimedColor
    };
    vertex.site = site;
    this.sites.push(site);
  }

  placeClothVillage(
    q: number,
    r: number,
    corner: number,
    numberToken: number,
    clothSupply = 5,
    initialClothSupply = 5
  ): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    const vertex = this.verticesById.get(vid);
    if (!vertex || vertex.building || vertex.site) return;

    const site: BoardSiteView = {
      id: `site-village-${this.sites.length}`,
      vertexId: vid,
      type: "village",
      scenarioId: "seafarers.cloth_for_catan",
      numberToken,
      clothSupply,
      initialClothSupply,
      ownerId: null,
      color: null
    };
    vertex.site = site;
    this.sites.push(site);
  }

  placePirateFortress(
    q: number,
    r: number,
    corner: number,
    fortressColor: PlayerColor,
    pirateLairCount: number,
    captured = false
  ): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    const vertex = this.verticesById.get(vid);
    if (!vertex || vertex.building || vertex.site) return;

    const site: BoardSiteView = {
      id: `site-fortress-${this.sites.length}`,
      vertexId: vid,
      type: "fortress",
      scenarioId: "seafarers.pirate_islands",
      pirateLairCount,
      fortressColor,
      captured,
      ownerId: captured ? `showcase-${fortressColor}` : null,
      color: captured ? fortressColor : null
    };
    vertex.site = site;
    this.sites.push(site);
  }

  placeLandingBeacon(q: number, r: number, corner: number, beachheadColor: PlayerColor): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    const vertex = this.verticesById.get(vid);
    if (!vertex || vertex.building || vertex.site) return;

    const site: BoardSiteView = {
      id: `site-landing-${this.sites.length}`,
      vertexId: vid,
      type: "landing",
      scenarioId: "seafarers.pirate_islands",
      beachheadColor,
      color: beachheadColor
    };
    vertex.site = site;
    this.sites.push(site);
  }

  placeForgottenTribeMarker(
    q: number,
    r: number,
    side: number,
    kind: "forgotten_tribe_vp" | "forgotten_tribe_development" | "forgotten_tribe_port",
    portType?: PortType
  ): void {
    const eid = this.getEdgeId(q, r, side);
    if (!eid) return;

    if (kind === "forgotten_tribe_port") {
      this.scenarioMarkers.push({
        id: `marker-ft-${this.scenarioMarkers.length}`,
        type: "forgotten_tribe_port",
        edgeId: eid,
        portType: portType ?? "generic",
        claimedByPlayerId: null
      });
    } else {
      this.scenarioMarkers.push({
        id: `marker-ft-${this.scenarioMarkers.length}`,
        type: kind,
        edgeId: eid,
        claimedByPlayerId: null
      });
    }
  }

  placeIslandRewardMarker(
    q: number,
    r: number,
    corner: number,
    scenarioId: Exclude<
      ScenarioId,
      "base.standard" | "seafarers.cloth_for_catan" | "seafarers.pirate_islands"
    >,
    rewardPoints: 1 | 2,
    regionId: string
  ): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    this.scenarioMarkers.push({
      id: `marker-island-${this.scenarioMarkers.length}`,
      type: "island_reward",
      vertexId: vid,
      scenarioId,
      regionId,
      rewardPoints,
      claimedByPlayerId: null
    });
  }

  placeWonderBlockMarker(
    q: number,
    r: number,
    corner: number,
    marker: "x" | "!",
    wonderId?: WonderId
  ): void {
    const vid = this.getVertexId(q, r, corner);
    if (!vid) return;
    this.scenarioMarkers.push({
      id: `marker-wonder-${this.scenarioMarkers.length}`,
      type: "wonder_block",
      vertexId: vid,
      scenarioId: "seafarers.wonders_of_catan",
      marker,
      ...(wonderId ? { wonderId } : {})
    });
  }

  /**
   * Automatically attaches nicely spaced outer coastal harbors around land hexes.
   */
  addAutoCoastalPorts(portTypes: readonly PortType[]): void {
    const coastalEdges: EdgeView[] = [];
    for (const edge of this.edgesById.values()) {
      if (edge.tileIds.length !== 1) continue;
      const tid = edge.tileIds[0];
      if (!tid) continue;
      const tile = this.tilesById.get(tid);
      if (!tile || isSeaLike(tile) || tile.kind === "fog") continue;
      coastalEdges.push(edge);
    }

    if (coastalEdges.length === 0 || portTypes.length === 0) return;

    // Sort angularly around board center for balanced perimeter spacing
    const sorted = coastalEdges
      .map((edge) => {
        const vA = this.verticesById.get(edge.vertexIds[0]);
        const vB = this.verticesById.get(edge.vertexIds[1]);
        const mx = vA && vB ? (vA.x + vB.x) * 0.5 : 0;
        const my = vA && vB ? (vA.y + vB.y) * 0.5 : 0;
        return { edge, angle: Math.atan2(my, mx) };
      })
      .sort((a, b) => a.angle - b.angle);

    const step = sorted.length / portTypes.length;
    for (let i = 0; i < portTypes.length; i += 1) {
      const pType = portTypes[i];
      const entry = sorted[Math.floor(i * step + step * 0.5) % sorted.length];
      if (!pType || !entry || this.portEdgeIds.has(entry.edge.id)) continue;

      this.portEdgeIds.add(entry.edge.id);
      const port: PortView = {
        id: `port-${this.ports.length}`,
        edgeId: entry.edge.id,
        vertexIds: [entry.edge.vertexIds[0], entry.edge.vertexIds[1]],
        type: pType
      };
      this.ports.push(port);
      for (const vid of port.vertexIds) {
        const vertex = this.verticesById.get(vid);
        if (vertex) {
          vertex.portType = pType;
          vertex.coastal = true;
        }
      }
    }
  }

  build(): BoardView {
    return {
      tiles: this.tiles,
      vertices: [...this.verticesById.values()],
      edges: [...this.edgesById.values()],
      ports: this.ports,
      sites: this.sites,
      scenarioMarkers: this.scenarioMarkers
    };
  }
}

// ============================================================================
// Helper grids for classic Catan & Seafarers previews
// ============================================================================

function createHexCluster(radius: number): Array<{ q: number; r: number }> {
  const coords: Array<{ q: number; r: number }> = [];
  for (let r = -radius; r <= radius; r += 1) {
    for (let q = -radius; q <= radius; q += 1) {
      const s = -q - r;
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(s)) <= radius) {
        coords.push({ q, r });
      }
    }
  }
  return coords;
}

function createExtendedBaseCoords(): Array<{ q: number; r: number }> {
  const rows = [
    { r: -3, qStart: 0, qEnd: 2 },
    { r: -2, qStart: -1, qEnd: 2 },
    { r: -1, qStart: -2, qEnd: 2 },
    { r: 0, qStart: -3, qEnd: 2 },
    { r: 1, qStart: -3, qEnd: 1 },
    { r: 2, qStart: -3, qEnd: 0 },
    { r: 3, qStart: -3, qEnd: -1 }
  ] as const;
  const coords: Array<{ q: number; r: number }> = [];
  for (const row of rows) {
    for (let q = row.qStart; q <= row.qEnd; q += 1) {
      coords.push({ q, r: row.r });
    }
  }
  return coords;
}

function createRectHexGrid(
  rows: number,
  cols: number,
  rStart: number,
  qOrigin: number
): Array<{ q: number; r: number }> {
  const coords: Array<{ q: number; r: number }> = [];
  for (let ri = 0; ri < rows; ri += 1) {
    const r = rStart + ri;
    const qShift = -Math.floor((r - rStart) / 2);
    for (let ci = 0; ci < cols; ci += 1) {
      coords.push({ q: qOrigin + ci + qShift, r });
    }
  }
  return coords;
}

const LAND_CYCLE: readonly TileTerrain[] = [
  "lumber",
  "grain",
  "wool",
  "brick",
  "ore",
  "lumber",
  "wool",
  "grain",
  "brick",
  "ore",
  "grain",
  "lumber",
  "wool"
];
const TOKEN_CYCLE: readonly number[] = [5, 9, 4, 6, 8, 10, 3, 11, 6, 5, 9, 4, 8, 2, 12, 10, 3, 11];

function pickBiome(index: number): TileTerrain {
  return LAND_CYCLE[((index % LAND_CYCLE.length) + LAND_CYCLE.length) % LAND_CYCLE.length] ?? "lumber";
}

function pickToken(index: number): number {
  return TOKEN_CYCLE[((index % TOKEN_CYCLE.length) + TOKEN_CYCLE.length) % TOKEN_CYCLE.length] ?? 6;
}

// ============================================================================
// 1. LANDING ARCHIPELAGO BOARD — Sunlit 30-Hex Seafarers Diorama
// ============================================================================

export function createLandingArchipelagoBoard(): BoardView {
  const specs: TileSpec[] = [
    // Row r = -2
    { q: -1, r: -2, terrain: "sea", kind: "sea" },
    { q: 0, r: -2, terrain: "lumber", token: 5 },
    { q: 1, r: -2, terrain: "grain", token: 9 },
    { q: 2, r: -2, terrain: "wool", kind: "fog", hidden: true },
    { q: 3, r: -2, terrain: "ore", kind: "fog", hidden: true },
    { q: 4, r: -2, terrain: "gold", kind: "fog", hidden: true },
    // Row r = -1
    { q: -2, r: -1, terrain: "ore", token: 8 },
    { q: -1, r: -1, terrain: "wool", token: 4 },
    { q: 0, r: -1, terrain: "brick", token: 6 },
    { q: 1, r: -1, terrain: "sea", kind: "sea" },
    { q: 2, r: -1, terrain: "sea", kind: "sea" },
    { q: 3, r: -1, terrain: "lumber", kind: "fog", hidden: true },
    // Row r = 0
    { q: -2, r: 0, terrain: "grain", token: 10 },
    { q: -1, r: 0, terrain: "desert", robber: true, occupant: "robber" },
    { q: 0, r: 0, terrain: "lumber", token: 3 },
    { q: 1, r: 0, terrain: "sea", kind: "sea", occupant: "pirate" },
    { q: 2, r: 0, terrain: "gold", token: 6 },
    { q: 3, r: 0, terrain: "wool", token: 11 },
    // Row r = 1
    { q: -3, r: 1, terrain: "wool", token: 11 },
    { q: -2, r: 1, terrain: "brick", token: 5 },
    { q: -1, r: 1, terrain: "ore", token: 9 },
    { q: 0, r: 1, terrain: "sea", kind: "sea" },
    { q: 1, r: 1, terrain: "grain", token: 8 },
    { q: 2, r: 1, terrain: "lumber", token: 4 },
    // Row r = 2
    { q: -3, r: 2, terrain: "sea", kind: "sea" },
    { q: -2, r: 2, terrain: "lumber", token: 12 },
    { q: -1, r: 2, terrain: "sea", kind: "sea" },
    { q: 0, r: 2, terrain: "sea", kind: "sea" },
    { q: 1, r: 2, terrain: "ore", token: 3 },
    { q: 2, r: 2, terrain: "sea", kind: "sea" }
  ];

  const b = new DeterministicBoardBuilder(specs);

  // Handcrafted coastal & interior strait harbors
  b.placePort(-2, -1, 4, "generic");
  b.placePort(-3, 1, 3, "brick");
  b.placePort(0, 0, 0, "lumber");
  b.placePort(1, 1, 3, "grain");
  b.placePort(1, 2, 1, "ore");

  // Lively settlements, cities, cobblestone roads, billowing caravels & warship
  b.placeBuilding(0, -1, 1, "red", "city");
  b.placeBuilding(-1, -1, 4, "red", "settlement");
  b.placeRoute(-1, -1, 5, "red", "road");
  b.placeRoute(0, -1, 3, "red", "road");
  b.placeRoute(0, -1, 0, "red", "ship");
  b.placeRoute(1, -1, 1, "red", "ship");

  b.placeBuilding(-2, 1, 0, "blue", "city");
  b.placeBuilding(1, 1, 4, "blue", "settlement");
  b.placeRoute(-2, 1, 5, "blue", "road");
  b.placeRoute(-1, 1, 0, "blue", "ship");
  b.placeRoute(0, 1, 1, "blue", "warship");

  b.placeBuilding(2, 0, 1, "orange", "city");
  b.placeRoute(2, 0, 0, "orange", "road");
  b.placeRoute(2, 0, 4, "orange", "ship");

  b.placeBuilding(0, -2, 2, "white", "settlement");
  b.placeRoute(0, -2, 1, "white", "road");

  // Stage-4 Pharos Lighthouse beaming over the southern headland
  b.placeWonder(1, 2, 2, "lighthouse", 4, "blue");

  return b.build();
}

// ============================================================================
// 2. SCENARIO PREVIEW BOARDS — Base Standard + ALL 10 Seafarers Scenarios
// ============================================================================

export function createScenarioPreviewBoard(
  scenarioId: ScenarioId,
  playerCount: number
): BoardView {
  const isLarge = playerCount >= 5;

  switch (scenarioId) {
    case "base.standard": {
      const coords = isLarge ? createExtendedBaseCoords() : createHexCluster(2);
      const desertIndices = isLarge ? new Set([10, 19]) : new Set([9]);
      const specs: TileSpec[] = coords.map((c, i) => {
        if (desertIndices.has(i)) {
          return {
            q: c.q,
            r: c.r,
            terrain: "desert",
            robber: i === (isLarge ? 10 : 9),
            occupant: i === (isLarge ? 10 : 9) ? "robber" : null
          };
        }
        return {
          q: c.q,
          r: c.r,
          terrain: pickBiome(i),
          token: pickToken(i)
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      b.addAutoCoastalPorts(
        isLarge
          ? ["generic", "brick", "generic", "lumber", "generic", "wool", "generic", "grain", "generic", "ore", "wool"]
          : ["generic", "brick", "generic", "lumber", "generic", "wool", "generic", "grain", "ore"]
      );
      return b.build();
    }

    case "seafarers.heading_for_new_shores": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Large western homeland continent + turquoise strait + eastern gold/treasure outer islands
        const isMainland = col <= (isLarge ? 3 : 2) || (col === (isLarge ? 4 : 3) && row >= 1 && row <= 3);
        const isOuterIsland =
          (col === cols - 1 && (row === 0 || row === 2 || row === 4)) ||
          (col === cols - 2 && (row === 1 || row === 3));
        if (isMainland) {
          if (row === 2 && col === 1) {
            return { q: c.q, r: c.r, terrain: "desert", robber: true, occupant: "robber" };
          }
          return { q: c.q, r: c.r, terrain: pickBiome(idx), token: pickToken(idx) };
        }
        if (isOuterIsland) {
          const isGold = row === 1 || row === 3;
          return {
            q: c.q,
            r: c.r,
            terrain: isGold ? "gold" : pickBiome(idx + 3),
            token: isGold ? (row === 1 ? 6 : 8) : pickToken(idx)
          };
        }
        const isPirateSpot = col === cols - 3 && row === 2;
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(isPirateSpot ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      b.addAutoCoastalPorts(["generic", "lumber", "wool", "grain", "ore", "brick"]);
      const goldTile = specs.find((s) => s.terrain === "gold");
      if (goldTile) {
        b.placeIslandRewardMarker(
          goldTile.q,
          goldTile.r,
          2,
          "seafarers.heading_for_new_shores",
          2,
          "outer-island-1"
        );
      }
      return b.build();
    }

    case "seafarers.four_islands":
    case "seafarers.six_islands": {
      const sixMode = scenarioId === "seafarers.six_islands" || isLarge;
      const cols = sixMode ? 8 : 6;
      const rows = 5;
      const grid = createRectHexGrid(rows, cols, -2, -2);
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        let isLand = false;
        if (sixMode) {
          // Six distinct archipelagic islands arranged in 3 columns × 2 bands separated by sea channels
          const bandRow = row !== 2;
          const colCluster = col === 0 || col === 1 || col === 3 || col === 4 || col === 6 || col === 7;
          isLand = bandRow && colCluster && !((row === 0 || row === 4) && (col === 3 || col === 7));
        } else {
          // Four lush balanced quadrant islands separated by a cross-shaped sea channel
          isLand = row !== 2 && col !== 2 && col !== 3;
          if ((row === 0 || row === 4) && (col === 0 || col === 5)) {
            isLand = true;
          }
          if (row === 1 && col === 3) isLand = false;
          if (row === 3 && col === 2) isLand = false;
        }
        if (isLand) {
          return { q: c.q, r: c.r, terrain: pickBiome(idx + row), token: pickToken(idx) };
        }
        const isCenterPirate = row === 2 && col === Math.floor(cols / 2);
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(isCenterPirate ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      b.addAutoCoastalPorts(["generic", "brick", "lumber", "wool", "grain", "ore"]);
      const firstLand = specs.find((s) => s.terrain !== "sea");
      if (firstLand) {
        b.placeIslandRewardMarker(
          firstLand.q,
          firstLand.r,
          1,
          sixMode ? "seafarers.six_islands" : "seafarers.four_islands",
          2,
          "island-alpha"
        );
      }
      return b.build();
    }

    case "seafarers.fog_islands": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Twin flanking home islands separated by a dramatic diagonal belt of swirling fog hexes
        const isFogBand = col >= Math.floor(cols / 2) - 1 && col <= Math.floor(cols / 2) + 1;
        if (isFogBand) {
          if (row === 0 && col === Math.floor(cols / 2) - 1) {
            return { q: c.q, r: c.r, terrain: "sea", kind: "sea", occupant: "pirate" };
          }
          return {
            q: c.q,
            r: c.r,
            terrain: idx % 4 === 0 ? "gold" : pickBiome(idx),
            kind: "fog",
            hidden: true
          };
        }
        const isHome = (col <= 1 && row >= 1) || (col >= cols - 2 && row <= 3);
        if (isHome) {
          return { q: c.q, r: c.r, terrain: pickBiome(idx), token: pickToken(idx) };
        }
        return { q: c.q, r: c.r, terrain: "sea", kind: "sea" };
      });
      const b = new DeterministicBoardBuilder(specs);
      b.addAutoCoastalPorts(["generic", "lumber", "grain", "wool", "ore"]);
      return b.build();
    }

    case "seafarers.through_the_desert": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Fertile mainland bisected by a sweeping golden desert belt + rich offshore frontier & gold islands
        if (col === 2 && row >= 1 && row <= 3) {
          return {
            q: c.q,
            r: c.r,
            terrain: "desert",
            robber: row === 2,
            occupant: row === 2 ? "robber" : null
          };
        }
        if (col <= 3 && row >= 1) {
          return { q: c.q, r: c.r, terrain: pickBiome(idx), token: pickToken(idx) };
        }
        if ((col === cols - 1 && (row === 1 || row === 3)) || (col === cols - 2 && row === 0)) {
          return {
            q: c.q,
            r: c.r,
            terrain: row === 1 ? "gold" : pickBiome(idx + 2),
            token: row === 1 ? 6 : pickToken(idx)
          };
        }
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(col === cols - 2 && row === 2 ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      b.addAutoCoastalPorts(["generic", "brick", "lumber", "grain", "wool", "ore"]);
      return b.build();
    }

    case "seafarers.forgotten_tribe": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const shrineCoords: Array<{ q: number; r: number }> = [];
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Wide crescent homeland facing outer sea-shrine island arc
        const isMainland = row >= 2 && col >= 1 && col <= cols - 2;
        const isOuterShrine = row === 0 && (col === 1 || col === 3 || col === cols - 2);
        if (isMainland) {
          if (row === 3 && col === 3) {
            return { q: c.q, r: c.r, terrain: "desert", robber: true, occupant: "robber" };
          }
          return { q: c.q, r: c.r, terrain: pickBiome(idx), token: pickToken(idx) };
        }
        if (isOuterShrine) {
          shrineCoords.push(c);
          return { q: c.q, r: c.r, terrain: col === 3 ? "gold" : "ore", token: null };
        }
        return { q: c.q, r: c.r, terrain: "sea", kind: "sea" };
      });
      const b = new DeterministicBoardBuilder(specs);
      const s0 = shrineCoords[0];
      const s1 = shrineCoords[1];
      const s2 = shrineCoords[2];
      if (s0) b.placeForgottenTribeMarker(s0.q, s0.r, 1, "forgotten_tribe_vp");
      if (s1) b.placeForgottenTribeMarker(s1.q, s1.r, 2, "forgotten_tribe_development");
      if (s2) b.placeForgottenTribeMarker(s2.q, s2.r, 2, "forgotten_tribe_port", "wool");
      b.addAutoCoastalPorts(["generic", "lumber", "brick", "grain"]);
      return b.build();
    }

    case "seafarers.cloth_for_catan": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const centerIslands: Array<{ q: number; r: number }> = [];
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Two symmetric rival home islands flanking a central chain of Cloth Village islands
        const isWestHome = col <= 1 && row >= 1 && row <= 3;
        const isEastHome = col >= cols - 2 && row >= 1 && row <= 3;
        const isVillageIsland = col === Math.floor(cols / 2) && (row === 0 || row === 2 || row === 4);
        if (isWestHome || isEastHome) {
          return { q: c.q, r: c.r, terrain: pickBiome(idx), token: pickToken(idx) };
        }
        if (isVillageIsland) {
          centerIslands.push(c);
          return { q: c.q, r: c.r, terrain: row === 2 ? "gold" : "wool", token: row === 2 ? 6 : 9 };
        }
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(col === Math.floor(cols / 2) - 1 && row === 2 ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      const villageTokens = [6, 8, 5] as const;
      for (let i = 0; i < centerIslands.length; i += 1) {
        const island = centerIslands[i];
        const tok = villageTokens[i % villageTokens.length] ?? 6;
        if (island) {
          b.placeClothVillage(island.q, island.r, 2, tok, 5, 5);
        }
      }
      b.addAutoCoastalPorts(["generic", "wool", "lumber", "grain", "brick"]);
      return b.build();
    }

    case "seafarers.pirate_islands": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const fortressHexes: Array<{ q: number; r: number }> = [];
      const landingHexes: Array<{ q: number; r: number }> = [];
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Eastern homeland continent facing western chain of dark Pirate Fortress islands
        const isEastHomeland = col >= cols - 3;
        const isPirateChain = col === 0 && (row === 0 || row === 2 || row === 4);
        const isBeachhead = col === 1 && (row === 1 || row === 3);
        if (isEastHomeland) {
          return { q: c.q, r: c.r, terrain: pickBiome(idx), token: pickToken(idx) };
        }
        if (isPirateChain) {
          fortressHexes.push(c);
          return { q: c.q, r: c.r, terrain: "ore", token: pickToken(idx) };
        }
        if (isBeachhead) {
          landingHexes.push(c);
          return { q: c.q, r: c.r, terrain: "gold", token: row === 1 ? 6 : 8 };
        }
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(col === 2 && row === 2 ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      const fortressColors: readonly PlayerColor[] = ["red", "blue", "orange", "white"];
      for (let i = 0; i < fortressHexes.length; i += 1) {
        const hex = fortressHexes[i];
        const col = fortressColors[i % fortressColors.length] ?? "red";
        if (hex) {
          b.placePirateFortress(hex.q, hex.r, 1, col, 3, false);
        }
      }
      for (let i = 0; i < landingHexes.length; i += 1) {
        const hex = landingHexes[i];
        const col = fortressColors[i % fortressColors.length] ?? "blue";
        if (hex) {
          b.placeLandingBeacon(hex.q, hex.r, 0, col);
        }
      }
      // Show defending warships patrolling toward the pirate chain
      const patrolTile = specs.find((s) => s.terrain === "sea");
      if (patrolTile) {
        b.placeRoute(patrolTile.q, patrolTile.r, 0, "blue", "warship");
      }
      b.addAutoCoastalPorts(["generic", "ore", "lumber", "wool"]);
      return b.build();
    }

    case "seafarers.wonders_of_catan": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const landHexes: Array<{ q: number; r: number }> = [];
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Grand crescent mainland + outer strait islands for the iconic Wonders of Catan
        const isMain = (col <= 3 && row >= 1 && row <= 3) || (col <= 2 && row === 0);
        const isOuter = (col === cols - 1 && (row === 1 || row === 3)) || (col === cols - 2 && row === 4);
        if (isMain || isOuter) {
          landHexes.push(c);
          if (col === 1 && row === 2) {
            return { q: c.q, r: c.r, terrain: "desert", robber: true, occupant: "robber" };
          }
          return {
            q: c.q,
            r: c.r,
            terrain: isOuter ? "gold" : pickBiome(idx),
            token: isOuter ? 6 : pickToken(idx)
          };
        }
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(col === 4 && row === 2 ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      const wonderShowcase: Array<{ idx: number; id: WonderId; stage: number; color: PlayerColor | null }> = [
        { idx: 0, id: "great_wall", stage: 2, color: "red" },
        { idx: 4, id: "great_bridge", stage: 1, color: "orange" },
        { idx: 8, id: "grand_castle", stage: 2, color: "purple" },
        { idx: landHexes.length - 1, id: "lighthouse", stage: 3, color: "blue" },
        { idx: landHexes.length - 2, id: "great_library", stage: 1, color: null }
      ];
      for (const w of wonderShowcase) {
        const hex = landHexes[w.idx];
        if (hex) {
          b.placeWonder(hex.q, hex.r, 2, w.id, w.stage, w.color);
        }
      }
      const markA = landHexes[2];
      const markB = landHexes[6];
      if (markA) b.placeWonderBlockMarker(markA.q, markA.r, 0, "!", "grand_monument");
      if (markB) b.placeWonderBlockMarker(markB.q, markB.r, 4, "x");
      b.addAutoCoastalPorts(["generic", "ore", "grain", "lumber", "brick"]);
      return b.build();
    }

    case "seafarers.new_world": {
      const cols = isLarge ? 8 : 7;
      const grid = createRectHexGrid(5, cols, -2, -2);
      const specs: TileSpec[] = grid.map((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        // Organic uncharted New World archipelago of varied islands & channels
        const pattern = (col * 3 + row * 5) % 7;
        const isLand = pattern !== 0 && pattern !== 3 && !(row === 2 && col === Math.floor(cols / 2));
        if (isLand) {
          const isGold = col === cols - 2 && row === 1;
          return {
            q: c.q,
            r: c.r,
            terrain: isGold ? "gold" : pickBiome(idx + col),
            token: isGold ? 6 : pickToken(idx)
          };
        }
        return {
          q: c.q,
          r: c.r,
          terrain: "sea",
          kind: "sea",
          ...(row === 2 && col === Math.floor(cols / 2) ? { occupant: "pirate" as const } : {})
        };
      });
      const b = new DeterministicBoardBuilder(specs);
      b.addAutoCoastalPorts(["generic", "brick", "lumber", "wool", "grain", "ore"]);
      return b.build();
    }
  }
}

// ============================================================================
// 3. 3D LOOK-DEV SHOWCASE BOARD (?showcase=3d) — ALL Assets in One Panorama
// ============================================================================

export function createShowcaseBoardData(): ShowcaseBoardData {
  const specs: TileSpec[] = [
    // Row r = -2 (7 tiles: all fertile biomes + gold + fog)
    { q: -2, r: -2, terrain: "lumber", token: 5 },
    { q: -1, r: -2, terrain: "brick", token: 8 },
    { q: 0, r: -2, terrain: "wool", token: 4 },
    { q: 1, r: -2, terrain: "grain", token: 6 },
    { q: 2, r: -2, terrain: "ore", token: 9 },
    { q: 3, r: -2, terrain: "gold", token: 10 },
    { q: 4, r: -2, terrain: "lumber", kind: "fog", hidden: true },

    // Row r = -1 (7 tiles: desert + robber, lush land + fog)
    { q: -3, r: -1, terrain: "grain", token: 11 },
    { q: -2, r: -1, terrain: "ore", token: 3 },
    { q: -1, r: -1, terrain: "desert", robber: true, occupant: "robber" },
    { q: 0, r: -1, terrain: "lumber", token: 6 },
    { q: 1, r: -1, terrain: "wool", token: 8 },
    { q: 2, r: -1, terrain: "brick", token: 5 },
    { q: 3, r: -1, terrain: "gold", kind: "fog", hidden: true },

    // Row r = 0 (7 tiles: southern coast + turquoise bay + fog)
    { q: -3, r: 0, terrain: "wool", token: 9 },
    { q: -2, r: 0, terrain: "brick", token: 4 },
    { q: -1, r: 0, terrain: "grain", token: 12 },
    { q: 0, r: 0, terrain: "gold", token: 5 },
    { q: 1, r: 0, terrain: "sea", kind: "sea" },
    { q: 2, r: 0, terrain: "sea", kind: "sea" },
    { q: 3, r: 0, terrain: "ore", kind: "fog", hidden: true },

    // Row r = 1 (7 tiles: wide turquoise bay with Pirate Ship + Treasure Island)
    { q: -4, r: 1, terrain: "sea", kind: "sea" },
    { q: -3, r: 1, terrain: "sea", kind: "sea" },
    { q: -2, r: 1, terrain: "sea", kind: "sea" },
    { q: -1, r: 1, terrain: "sea", kind: "sea", occupant: "pirate" },
    { q: 0, r: 1, terrain: "sea", kind: "sea" },
    { q: 1, r: 1, terrain: "lumber", token: 4 },
    { q: 2, r: 1, terrain: "ore", token: 8 },

    // Row r = 2 (7 tiles: outer sea parade lane for Warships & Pirate Fortresses)
    { q: -4, r: 2, terrain: "sea", kind: "sea" },
    { q: -3, r: 2, terrain: "sea", kind: "sea" },
    { q: -2, r: 2, terrain: "sea", kind: "sea" },
    { q: -1, r: 2, terrain: "sea", kind: "sea" },
    { q: 0, r: 2, terrain: "sea", kind: "sea" },
    { q: 1, r: 2, terrain: "sea", kind: "sea" },
    { q: 2, r: 2, terrain: "sea", kind: "sea" }
  ];

  const b = new DeterministicBoardBuilder(specs);

  // ALL 6 Player Colors: Cities (top row), Settlements (middle row), Roads, Caravel Ships, Twin-Mast Warships
  const colors = PLAYER_COLORS;
  for (let i = 0; i < colors.length; i += 1) {
    const color = colors[i];
    if (!color) continue;

    // 6 Fortified Cities along the northern crest (q = -2..3, r = -2)
    b.placeBuilding(-2 + i, -2, 5, color, "city");

    // 6 Half-timbered Settlements along the middle terrace (q = -3..2, r = -1)
    b.placeBuilding(-3 + i, -1, 2, color, "settlement");

    // 6 Cobblestone & Pennant Roads along inland ridges
    if (i < 5) {
      b.placeRoute(-2 + i, -2, 0, color, "road");
    } else {
      b.placeRoute(-2, -1, 0, color, "road");
    }

    // 6 Billowing Caravel Ships sailing cleanly across row r = 1 / bay
    if (i < 5) {
      b.placeRoute(-4 + i, 1, 0, color, "ship");
    } else {
      b.placeRoute(1, 0, 0, color, "ship");
    }

    // 6 Armored Twin-Mast Warships parading across row r = 2
    b.placeRoute(-4 + i, 2, 0, color, "warship");
  }

  // ALL 7 Official Wonders (unique silhouettes spanning stages 1..4)
  b.placeWonder(-3, 0, 3, "great_wall", 3, "red");
  b.placeWonder(-2, 0, 2, "great_bridge", 2, "orange");
  b.placeWonder(-1, 0, 2, "grand_monument", 4, "white");
  b.placeWonder(0, 0, 2, "grand_theater", 1, "green");
  b.placeWonder(1, 1, 5, "grand_castle", 4, "purple");
  b.placeWonder(1, 1, 2, "lighthouse", 4, "blue");
  b.placeWonder(2, 1, 1, "great_library", 4, "red");

  // Pirate Fortresses (3-lair active, 1-lair damaged, and liberated captured garrison)
  b.placePirateFortress(-3, 1, 2, "red", 3, false);
  b.placePirateFortress(-2, 2, 2, "orange", 1, false);
  b.placePirateFortress(0, 2, 2, "blue", 0, true);

  // Cloth Village & Beachhead Landing Beacon
  b.placeClothVillage(2, 1, 4, 6, 5, 5);
  b.placeLandingBeacon(1, 1, 3, "green");

  // Forgotten Tribe, Island Reward, and Wonder Block Scenario Markers
  b.placeForgottenTribeMarker(2, 0, 1, "forgotten_tribe_vp");
  b.placeForgottenTribeMarker(2, 0, 2, "forgotten_tribe_development");
  b.placeForgottenTribeMarker(1, 0, 2, "forgotten_tribe_port", "grain");
  b.placeIslandRewardMarker(2, 1, 2, "seafarers.heading_for_new_shores", 2, "showcase-isle");
  b.placeWonderBlockMarker(3, -2, 1, "!", "lighthouse");
  b.placeWonderBlockMarker(2, -1, 1, "x");

  // ALL 6 Port Types on BOTH Outer Coastal Edges AND Interior Seafarers Sea Edges
  b.placePort(-2, -2, 4, "generic"); // outer coast
  b.placePort(0, -2, 4, "brick");    // outer coast
  b.placePort(2, -2, 4, "lumber");   // outer coast
  b.placePort(-3, 0, 2, "wool");     // interior sea edge bordering (-4, 1)
  b.placePort(-1, 0, 1, "grain");    // interior sea edge bordering (-1, 1)
  b.placePort(0, 0, 0, "ore");       // interior sea edge bordering (1, 0)

  return {
    board: b.build(),
    activeWonderIds: [...WONDER_IDS],
    pirateOnFrame: true
  };
}
