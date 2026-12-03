import * as THREE from "three";
import type { BoardView, TileTerrain, TileView } from "@hexagonia/shared";
import {
  BIOME_PALETTES,
  COAST_BEACH_Y,
  FOG_CLOUD_Y,
  HEX_GAP_FACTOR,
  HEX_INNER_RADIUS,
  HEX_RADIUS,
  LAND_SKIRT_BOTTOM_Y,
  LAND_SURFACE_Y,
  WATER_LEVEL_Y,
  type AnimatedTileUpdater,
  type BiomeFactoryContract,
  type BoardOrigin,
  type BuiltTileResult,
  type PickTargetData,
  type QualityProfile
} from "../artSpec";
import { WADA, wadaRgba } from "../../theme/wadaPalette";
import {
  bakeStaticSubtree,
  createBatchMaterialPool,
  type BatchMaterialPool
} from "../core/geometryBatcher";

const SQRT3_HALF = Math.sqrt(3) * 0.5;
const TOKEN_CLEAR_RADIUS = 0.58;

// Deterministic Mulberry32 PRNG
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashTileSeed(tile: TileView): number {
  let h = (tile.q * 73856093) ^ (tile.r * 19349663) ^ 0x9e3779b9;
  for (let i = 0; i < tile.id.length; i += 1) {
    h = Math.imul(h ^ tile.id.charCodeAt(i), 0x85ebca6b);
  }
  return h >>> 0;
}

// Pointy-top hexagon interior distance check (matches board.ts CORNER_OFFSETS)
function isInsideHex(x: number, z: number, margin: number): boolean {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const hexDist = Math.max(ax, ax * 0.5 + az * SQRT3_HALF);
  return hexDist <= HEX_INNER_RADIUS - margin;
}

function pickRingPoint(
  rng: () => number,
  angleBase: number,
  angleJitter: number,
  minR: number,
  maxR: number,
  margin: number
): { x: number; z: number } | null {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const angle = angleBase + (rng() - 0.5) * angleJitter;
    const r = minR + rng() * (maxR - minR);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (Math.hypot(x, z) >= TOKEN_CLEAR_RADIUS && isInsideHex(x, z, margin)) {
      return { x, z };
    }
  }
  return null;
}

function createHexHitGeometry(radius: number): THREE.CircleGeometry {
  const geo = new THREE.CircleGeometry(radius, 6);
  geo.rotateX(-Math.PI / 2);
  // CircleGeometry puts vertex 0 at (+R, 0); rotate +30° so tips lie on ±Z (pointy-top)
  geo.rotateY(Math.PI / 6);
  return geo;
}

/**
 * Builds a subdivided pointy-top hexagonal top plateau (center + 3 concentric rings)
 * with smooth biome-specific height sculpting and per-vertex color warmth.
 * Keeps center r <= 0.54 completely level at LAND_SURFACE_Y for the number token.
 */
function createSculptedHexTopGeometry(
  terrain: TileTerrain,
  seed: number,
  lowDetail = false
): THREE.BufferGeometry {
  const palette = BIOME_PALETTES[terrain];
  const baseCol = new THREE.Color(palette.baseTop);
  const accentA = new THREE.Color(palette.accentA);
  const slopeCol = new THREE.Color(palette.baseSlope);
  const tmpCol = new THREE.Color();

  const outerR = HEX_RADIUS * 0.968;
  const rings = lowDetail ? 2 : 3;
  const ringRadii = lowDetail
    ? [outerR * 0.48, outerR]
    : [outerR * 0.36, outerR * 0.72, outerR];
  const ringCounts = lowDetail ? [6, 12] : [6, 12, 18];

  // Vertex 0 is center
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const phaseA = (seed % 1000) * 0.017;
  const phaseB = ((seed >>> 10) % 1000) * 0.023;

  const evalHeightAndColor = (x: number, z: number, ringNorm: number): { y: number; col: THREE.Color } => {
    const r = Math.hypot(x, z);
    const angle = Math.atan2(z, x);
    const clearMask = THREE.MathUtils.smoothstep(r, 0.52, 0.84);
    const edgeTaper = 1.0 - THREE.MathUtils.smoothstep(ringNorm, 0.82, 1.0) * 0.65;
    let hOffset = 0;
    let tint = 0;

    switch (terrain) {
      case "lumber": {
        hOffset =
          (Math.sin(x * 2.1 + phaseA) * Math.cos(z * 1.9 + phaseB) * 0.075 +
            Math.sin(angle * 3 + phaseA) * 0.03) *
          clearMask *
          edgeTaper;
        tint = 0.5 + 0.5 * Math.sin(x * 1.8 - z * 1.5 + phaseA);
        break;
      }
      case "brick": {
        // Stepped clay terrace ledges
        const raw = 0.5 + 0.5 * Math.sin(x * 1.7 + z * 1.3 + phaseA);
        const stepped = Math.floor(raw * 3) / 3;
        hOffset = (stepped * 0.11 + 0.015) * clearMask * edgeTaper;
        tint = stepped;
        break;
      }
      case "wool": {
        // Gentle sunlit rolling meadow hills
        hOffset =
          (Math.sin(x * 1.5 + phaseA) * 0.055 + Math.cos(z * 1.6 + phaseB) * 0.055) *
          clearMask *
          edgeTaper;
        tint = 0.5 + 0.5 * Math.sin(x * 1.4 + z * 1.2 + phaseB);
        break;
      }
      case "grain": {
        // Subtle terraced wheat swaths
        hOffset = (Math.sin(x * 2.4 + phaseA) * 0.035 + 0.02) * clearMask * edgeTaper;
        tint = 0.5 + 0.5 * Math.cos((x + z) * 2.2 + phaseA);
        break;
      }
      case "ore": {
        // Raised craggy rocky rim around a sheltered center valley
        hOffset =
          (0.08 + Math.abs(Math.sin(angle * 3 + phaseA)) * 0.08) *
          clearMask *
          edgeTaper;
        tint = 0.4 + 0.6 * Math.abs(Math.sin(x * 2.3 + z * 2.1 + phaseB));
        break;
      }
      case "desert": {
        // Sweeping wind-rippled sand dunes
        const duneWave = Math.sin((x * 0.85 + z * 0.52) * 3.2 + phaseA);
        hOffset = (duneWave * 0.075 + 0.02) * clearMask * edgeTaper;
        tint = 0.5 + 0.5 * duneWave;
        break;
      }
      case "gold": {
        // Slight canyon rim elevation with a carved riverbank sweep
        const riverCurve = z - Math.sin(x * 1.25 + 0.4) * 0.35 - 0.72;
        const riverCarve = Math.exp(-riverCurve * riverCurve * 6.5);
        hOffset = (0.095 - riverCarve * 0.16) * clearMask * edgeTaper;
        tint = 1.0 - riverCarve;
        break;
      }
      default: {
        hOffset = 0;
        tint = 0.5;
      }
    }

    // Keep sculpted interior biome terrain strictly above the coastal beach rim so sand never pokes through grass/forest
    const rimDrop = ringNorm >= 0.99 ? -0.045 : 0;
    const minInteriorY = ringNorm >= 0.99 ? LAND_SURFACE_Y - 0.048 : LAND_SURFACE_Y - 0.012;
    const y = Math.max(minInteriorY, LAND_SURFACE_Y + Math.max(-0.015, hOffset) + rimDrop);

    tmpCol.copy(baseCol).lerp(accentA, tint * 0.42);
    if (ringNorm >= 0.96) {
      tmpCol.lerp(slopeCol, 0.18);
    }
    return { y, col: tmpCol };
  };

  // Push center vertex
  const centerSample = evalHeightAndColor(0, 0, 0);
  positions.push(0, centerSample.y, 0);
  colors.push(centerSample.col.r, centerSample.col.g, centerSample.col.b);

  // Corner coordinates of pointy-top hex (angle = -30° + i*60°)
  const hexCorners: Array<readonly [number, number]> = [];
  for (let c = 0; c < 6; c += 1) {
    const a = -Math.PI / 6 + (c * Math.PI) / 3;
    hexCorners.push([Math.cos(a), Math.sin(a)]);
  }

  const ringStartIndices: number[] = [];
  for (let ringIdx = 0; ringIdx < rings; ringIdx += 1) {
    ringStartIndices.push(positions.length / 3);
    const radius = ringRadii[ringIdx] ?? outerR;
    const stepsPerSide = (ringCounts[ringIdx] ?? 6) / 6;
    const ringNorm = (ringIdx + 1) / rings;

    for (let side = 0; side < 6; side += 1) {
      const cA = hexCorners[side];
      const cB = hexCorners[(side + 1) % 6];
      if (!cA || !cB) {
        continue;
      }
      for (let s = 0; s < stepsPerSide; s += 1) {
        const t = s / stepsPerSide;
        const x = (cA[0] + (cB[0] - cA[0]) * t) * radius;
        const z = (cA[1] + (cB[1] - cA[1]) * t) * radius;
        const sample = evalHeightAndColor(x, z, ringNorm);
        positions.push(x, sample.y, z);
        colors.push(sample.col.r, sample.col.g, sample.col.b);
      }
    }
  }

  // Ring 0 triangles (center fan)
  const r0Start = ringStartIndices[0] ?? 1;
  for (let i = 0; i < 6; i += 1) {
    const a = r0Start + i;
    const b = r0Start + ((i + 1) % 6);
    indices.push(0, b, a);
  }

  // Ring 0 -> Ring 1 (6 -> 12 vertices)
  const r1Start = ringStartIndices[1] ?? 7;
  for (let side = 0; side < 6; side += 1) {
    const i0 = r0Start + side;
    const i1 = r0Start + ((side + 1) % 6);
    const o0 = r1Start + side * 2;
    const o1 = r1Start + side * 2 + 1;
    const o2 = r1Start + ((side * 2 + 2) % 12);
    indices.push(i0, o1, o0);
    indices.push(i0, i1, o1);
    indices.push(i1, o2, o1);
  }

  // Ring 1 -> Ring 2 (12 -> 18 vertices)
  if (rings >= 3) {
    const r2Start = ringStartIndices[2] ?? 19;
    for (let side = 0; side < 6; side += 1) {
      const i0 = r1Start + side * 2;
      const i1 = r1Start + side * 2 + 1;
      const i2 = r1Start + ((side * 2 + 2) % 12);
      const o0 = r2Start + side * 3;
      const o1 = r2Start + side * 3 + 1;
      const o2 = r2Start + side * 3 + 2;
      const o3 = r2Start + ((side * 3 + 3) % 18);
      indices.push(i0, o1, o0);
      indices.push(i0, i1, o1);
      indices.push(i1, o2, o1);
      indices.push(i1, i2, o2);
      indices.push(i2, o3, o2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function createFogMistTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, size * 0.49);
    grad.addColorStop(0, wadaRgba(WADA.white, 0.72));
    grad.addColorStop(0.58, wadaRgba(WADA.nileBlue, 0.44));
    grad.addColorStop(0.86, wadaRgba(WADA.lightGlaucousBlue, 0.14));
    grad.addColorStop(1, wadaRgba(WADA.lightGlaucousBlue, 0.0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFogMedallionTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Deep Wada Aizome indigo inlaid compass medallion
    const grad = ctx.createRadialGradient(cx - 12, cy - 12, 8, cx, cy, size * 0.48);
    grad.addColorStop(0, WADA.vandarPoelsBlue.hex);
    grad.addColorStop(0.72, WADA.darkTyrianBlue.hex);
    grad.addColorStop(1, WADA.deepIndigo.hex);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.47, 0, Math.PI * 2);
    ctx.fill();

    // Burnished Yellow Ocher concentric filigree
    ctx.strokeStyle = WADA.yellowOcher.hex;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.44, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = wadaRgba(WADA.yellowOcher, 0.52);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.36, 0, Math.PI * 2);
    ctx.stroke();

    // 8 subtle compass ticks
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      ctx.strokeStyle = WADA.naplesYellow.hex;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * size * 0.36, cy + Math.sin(a) * size * 0.36);
      ctx.lineTo(cx + Math.cos(a) * size * 0.44, cy + Math.sin(a) * size * 0.44);
      ctx.stroke();
    }

    // Embossed Naples Yellow '?' emblem
    ctx.fillStyle = WADA.naplesYellow.hex;
    ctx.font = `700 132px Georgia, "Palatino Linotype", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("?", cx, cy + 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createEmptySlotHexOutlineGeometry(outerRadius: number, width: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i += 1) {
    const a = -Math.PI / 6 + (i * Math.PI) / 3;
    const x = Math.cos(a) * outerRadius;
    const y = Math.sin(a) * outerRadius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const innerR = outerRadius - width;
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
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

class BiomeFactoryImpl implements BiomeFactoryContract {
  private readonly batchPool: BatchMaterialPool;
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly sharedTexs: THREE.Texture[] = [];

  // Shared hex base & collider geometries
  private readonly rockSkirtGeo: THREE.CylinderGeometry;
  private readonly beachRimGeo: THREE.CylinderGeometry;
  private readonly hitHexGeo: THREE.CircleGeometry;
  private readonly slotOutlineGeo: THREE.ExtrudeGeometry;
  private readonly slotFillGeo: THREE.CircleGeometry;

  // Shared miniature prop primitives
  private readonly coneGeo: THREE.ConeGeometry;
  private readonly cylGeo: THREE.CylinderGeometry;
  private readonly boxGeo: THREE.BoxGeometry;
  private readonly sphereGeo: THREE.SphereGeometry;
  private readonly rockGeo: THREE.DodecahedronGeometry;
  private readonly peakGeo: THREE.ConeGeometry;
  private readonly snowCapGeo: THREE.ConeGeometry;
  private readonly fogMistGeo: THREE.CircleGeometry;
  private readonly fogMedallionGeo: THREE.CylinderGeometry;
  private readonly fogMedallionFaceGeo: THREE.CircleGeometry;
  private readonly fogRimGeo: THREE.TorusGeometry;

  // Shared tactile materials
  private readonly topMaterials: Record<TileTerrain, THREE.MeshStandardMaterial>;
  private readonly beachMaterials: Record<TileTerrain, THREE.MeshStandardMaterial>;
  private readonly rockSkirtMat: THREE.MeshStandardMaterial;
  private readonly hitMat: THREE.MeshBasicMaterial;
  private readonly slotBrassMat: THREE.MeshStandardMaterial;
  private readonly slotFillMat: THREE.MeshStandardMaterial;

  // Prop materials
  private readonly barkMat: THREE.MeshStandardMaterial;
  private readonly pineDarkMat: THREE.MeshStandardMaterial;
  private readonly pineMidMat: THREE.MeshStandardMaterial;
  private readonly pineSunMat: THREE.MeshStandardMaterial;
  private readonly oakLightMat: THREE.MeshStandardMaterial;
  private readonly cabinRoofMat: THREE.MeshStandardMaterial;
  private readonly timberLightMat: THREE.MeshStandardMaterial;
  private readonly windowGlowMat: THREE.MeshStandardMaterial;

  private readonly clayHillMat: THREE.MeshStandardMaterial;
  private readonly clayBrightMat: THREE.MeshStandardMaterial;
  private readonly kilnDarkMat: THREE.MeshStandardMaterial;
  private readonly kilnEmberMat: THREE.MeshStandardMaterial;
  private readonly brickStackMat: THREE.MeshStandardMaterial;

  private readonly woolCreamMat: THREE.MeshStandardMaterial;
  private readonly sheepFaceMat: THREE.MeshStandardMaterial;
  private readonly dryStoneMat: THREE.MeshStandardMaterial;
  private readonly flowerYellowMat: THREE.MeshStandardMaterial;
  private readonly flowerWhiteMat: THREE.MeshStandardMaterial;

  private readonly wheatRowMatA: THREE.MeshStandardMaterial;
  private readonly wheatRowMatB: THREE.MeshStandardMaterial;
  private readonly hayBaleMat: THREE.MeshStandardMaterial;
  private readonly plasterMat: THREE.MeshStandardMaterial;
  private readonly canvasSailMat: THREE.MeshStandardMaterial;

  private readonly mountainSlateMat: THREE.MeshStandardMaterial;
  private readonly mountainDarkMat: THREE.MeshStandardMaterial;
  private readonly snowMat: THREE.MeshStandardMaterial;
  private readonly mineTunnelMat: THREE.MeshStandardMaterial;
  private readonly ironMat: THREE.MeshStandardMaterial;
  private readonly oreGlintMat: THREE.MeshStandardMaterial;

  private readonly duneSandMat: THREE.MeshStandardMaterial;
  private readonly sandstoneMat: THREE.MeshStandardMaterial;
  private readonly oasisWaterMat: THREE.MeshStandardMaterial;
  private readonly palmFrondMat: THREE.MeshStandardMaterial;

  private readonly canyonRockMat: THREE.MeshStandardMaterial;
  private readonly canyonLightMat: THREE.MeshStandardMaterial;
  private readonly goldRiverMat: THREE.MeshStandardMaterial;
  private readonly goldNuggetMat: THREE.MeshStandardMaterial;

  private readonly fogCloudTopMat: THREE.MeshStandardMaterial;
  private readonly fogCloudUnderMat: THREE.MeshStandardMaterial;
  private readonly fogMistMat: THREE.MeshBasicMaterial;
  private readonly fogBrassMat: THREE.MeshStandardMaterial;
  private readonly fogMedallionFaceMat: THREE.MeshStandardMaterial;
  private readonly uWindTime: THREE.IUniform<number> = { value: 0 };

  constructor() {
    this.batchPool = createBatchMaterialPool();
    // Pointy-top hex cylinder skirt & beach rim (CylinderGeometry 6 sides aligns natively with pointy-top ±Z!)
    const skirtHeight = COAST_BEACH_Y - LAND_SKIRT_BOTTOM_Y;
    this.rockSkirtGeo = this.trackGeo(
      new THREE.CylinderGeometry(
        HEX_RADIUS * HEX_GAP_FACTOR,
        HEX_RADIUS * 1.032,
        skirtHeight,
        6
      )
    );
    this.rockSkirtGeo.translate(0, LAND_SKIRT_BOTTOM_Y + skirtHeight * 0.5, 0);

    const beachTopY = LAND_SURFACE_Y - 0.052;
    const beachHeight = Math.max(0.05, beachTopY - COAST_BEACH_Y);
    this.beachRimGeo = this.trackGeo(
      new THREE.CylinderGeometry(
        HEX_RADIUS * 0.976,
        HEX_RADIUS * HEX_GAP_FACTOR,
        beachHeight,
        6
      )
    );
    this.beachRimGeo.translate(0, COAST_BEACH_Y + beachHeight * 0.5, 0);

    this.hitHexGeo = this.trackGeo(createHexHitGeometry(HEX_RADIUS * 0.985));
    this.slotOutlineGeo = this.trackGeo(createEmptySlotHexOutlineGeometry(HEX_RADIUS * 0.94, 0.13));
    this.slotFillGeo = this.trackGeo(createHexHitGeometry(HEX_RADIUS * 0.85));

    // Shared unit primitives
    this.coneGeo = this.trackGeo(new THREE.ConeGeometry(1, 1, 7));
    this.cylGeo = this.trackGeo(new THREE.CylinderGeometry(1, 1, 1, 8));
    this.boxGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    this.sphereGeo = this.trackGeo(new THREE.SphereGeometry(1, 10, 8));
    this.rockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1, 0));
    this.peakGeo = this.trackGeo(new THREE.ConeGeometry(1, 1, 6));
    this.snowCapGeo = this.trackGeo(new THREE.ConeGeometry(0.45, 0.36, 6));
    this.fogMistGeo = this.trackGeo(new THREE.CircleGeometry(HEX_RADIUS * 1.05, 24));
    this.fogMistGeo.rotateX(-Math.PI / 2);
    this.fogMedallionGeo = this.trackGeo(new THREE.CylinderGeometry(0.42, 0.42, 0.07, 28));
    this.fogMedallionFaceGeo = this.trackGeo(new THREE.CircleGeometry(0.405, 28));
    this.fogMedallionFaceGeo.rotateX(-Math.PI / 2);
    this.fogRimGeo = this.trackGeo(new THREE.TorusGeometry(0.43, 0.032, 10, 28));
    this.fogRimGeo.rotateX(Math.PI / 2);

    // Biome surface & beach materials
    const terrains: TileTerrain[] = ["brick", "lumber", "ore", "grain", "wool", "desert", "gold", "sea"];
    const topMats = {} as Record<TileTerrain, THREE.MeshStandardMaterial>;
    const beachMats = {} as Record<TileTerrain, THREE.MeshStandardMaterial>;
    for (const t of terrains) {
      const p = BIOME_PALETTES[t];
      topMats[t] = this.trackMat(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: p.roughness,
          metalness: t === "gold" ? 0.14 : 0.02,
          flatShading: t === "ore" || t === "brick" || t === "gold"
        })
      );
      beachMats[t] = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: p.beachRim,
          roughness: 0.9,
          metalness: 0.02
        })
      );
    }
    this.topMaterials = topMats;
    this.beachMaterials = beachMats;

    this.rockSkirtMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.slateColor.num,
        roughness: 0.92,
        metalness: 0.04,
        flatShading: true
      })
    );

    this.hitMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        visible: false
      })
    );

    this.slotBrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.yellowOcher.num,
        emissive: WADA.rawSienna.num,
        emissiveIntensity: 0.35,
        roughness: 0.34,
        metalness: 0.72
      })
    );

    this.slotFillMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.ivoryBuff.num,
        roughness: 0.8,
        metalness: 0.05,
        transparent: true,
        opacity: 0.16,
        depthWrite: false
      })
    );

    // Forest (Sanzo Wada botanical greens & umber wood)
    this.barkMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.vandykeBrown.num, roughness: 0.9 }));
    this.pineDarkMat = this.attachFoliageWind(
      this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.deepSlateOlive.num, roughness: 0.85, flatShading: true }))
    );
    this.pineMidMat = this.attachFoliageWind(
      this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.diamineGreen.num, roughness: 0.84, flatShading: true }))
    );
    this.pineSunMat = this.attachFoliageWind(
      this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.cossackGreen.num, roughness: 0.82, flatShading: true }))
    );
    this.oakLightMat = this.attachFoliageWind(
      this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.oliveGreen.num, roughness: 0.84, flatShading: true }))
    );
    this.cabinRoofMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.haysRusset.num, roughness: 0.8 }));
    this.timberLightMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.paleRawUmber.num, roughness: 0.82 }));
    this.windowGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.naplesYellow.num,
        emissive: WADA.yellowOrange.num,
        emissiveIntensity: 0.9,
        roughness: 0.3
      })
    );

    // Brick hills (Plate #343 Burnt Sienna & terracotta mineral tones)
    this.clayHillMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.burntSienna.num, roughness: 0.85, flatShading: true }));
    this.clayBrightMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.cinnamonRufous.num, roughness: 0.84, flatShading: true }));
    this.kilnDarkMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.madderBrown.num, roughness: 0.88 }));
    this.kilnEmberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.orange.num,
        emissive: WADA.peachRed.num,
        emissiveIntensity: 1.25,
        roughness: 0.35
      })
    );
    this.brickStackMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.brickRed.num, roughness: 0.8 }));

    // Wool pastures (Plate #245 Oil Green & Sulpher Yellow fleece)
    this.woolCreamMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.sulpherYellow.num, roughness: 0.92 }));
    this.sheepFaceMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.sumiBlack.num, roughness: 0.84 }));
    this.dryStoneMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.warmGray.num, roughness: 0.9, flatShading: true }));
    this.flowerYellowMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.lemonYellow.num, roughness: 0.7 }));
    this.flowerWhiteMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.white.num, roughness: 0.7 }));

    // Grain wheat fields (Plate #126 / #325 Yellow Ocher & Naples Yellow)
    this.wheatRowMatA = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.yellowOcher.num, roughness: 0.82 }));
    this.wheatRowMatB = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.khaki.num, roughness: 0.84 }));
    this.hayBaleMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.naplesYellow.num, roughness: 0.88 }));
    this.plasterMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.sulpherYellow.num, roughness: 0.82 }));
    this.canvasSailMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.sulpherYellow.num,
        roughness: 0.78,
        side: THREE.DoubleSide
      })
    );

    // Ore mountains (Plate #243 / #245 Slate, Dark Medici Blue & Salvia Blue)
    this.mountainSlateMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.darkMediciBlue.num, roughness: 0.82, flatShading: true }));
    this.mountainDarkMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.slateColor.num, roughness: 0.86, flatShading: true }));
    this.snowMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.white.num, roughness: 0.65, flatShading: true }));
    this.mineTunnelMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.sumiBlack.num, roughness: 0.95 }));
    this.ironMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.plumbeous.num, roughness: 0.36, metalness: 0.72 }));
    this.oreGlintMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.salviaBlue.num,
        roughness: 0.22,
        metalness: 0.84,
        flatShading: true
      })
    );

    // Desert (Isabella, Ivory Buff, Ochraceous Salmon & Green Blue oasis)
    this.duneSandMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.ivoryBuff.num, roughness: 0.9 }));
    this.sandstoneMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.ochraceousSalmon.num, roughness: 0.88, flatShading: true }));
    this.oasisWaterMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.greenBlue.num,
        roughness: 0.14,
        metalness: 0.18
      })
    );
    this.palmFrondMat = this.attachFoliageWind(
      this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.cossackGreen.num, roughness: 0.78 }))
    );

    // Gold river (Sepia / Orange Citrine canyon, Cerulian river, Orange Yellow gold)
    this.canyonRockMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.orangeCitrine.num, roughness: 0.84, flatShading: true }));
    this.canyonLightMat = this.trackMat(new THREE.MeshStandardMaterial({ color: WADA.isabellaColor.num, roughness: 0.82, flatShading: true }));
    this.goldRiverMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.cerulianBlue.num,
        roughness: 0.14,
        metalness: 0.22
      })
    );
    this.goldNuggetMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.orangeYellow.num,
        emissive: WADA.rawSienna.num,
        emissiveIntensity: 0.28,
        roughness: 0.18,
        metalness: 0.9,
        flatShading: true
      })
    );

    // Fog clouds & brass medallion
    this.fogCloudTopMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.white.num,
        roughness: 0.94,
        metalness: 0.0,
        transparent: true,
        opacity: 0.94
      })
    );
    this.fogCloudUnderMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.nileBlue.num,
        roughness: 0.96,
        metalness: 0.0,
        transparent: true,
        opacity: 0.88
      })
    );
    const mistTex = createFogMistTexture();
    this.sharedTexs.push(mistTex);
    this.fogMistMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: mistTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false
      })
    );
    this.fogBrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.yellowOcher.num,
        roughness: 0.28,
        metalness: 0.82
      })
    );
    const medTex = createFogMedallionTexture();
    this.sharedTexs.push(medTex);
    this.fogMedallionFaceMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: medTex,
        roughness: 0.36,
        metalness: 0.42
      })
    );
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    geo.userData.shared = true;
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    mat.userData.shared = true;
    this.sharedMats.push(mat);
    return mat;
  }

  private attachFoliageWind(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    const uWindTime = this.uWindTime;
    mat.customProgramCacheKey = () => (mat.flatShading ? "foliage-wind-flat" : "foliage-wind-smooth");
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = uWindTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform float uWindTime;"
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vec4 wWindPos = modelMatrix * vec4(transformed, 1.0);
          float swayMask = clamp((wWindPos.y - 0.27) * 1.45, 0.0, 0.55);
          transformed.x += sin(uWindTime * 1.55 + wWindPos.x * 1.4 + wWindPos.z * 0.9) * swayMask * 0.026;
          transformed.z += cos(uWindTime * 1.2 + wWindPos.x * 1.1 - wWindPos.z * 1.3) * swayMask * 0.018;`
        );
    };
    return mat;
  }

  private attachHitPlane(group: THREE.Group, tileId: string, y: number): void {
    const hitMesh = new THREE.Mesh(this.hitHexGeo, this.hitMat);
    hitMesh.position.y = y;
    const pickData: PickTargetData = { kind: "tile", id: tileId };
    hitMesh.userData.pickTarget = pickData;
    hitMesh.userData.passiveTileHit = true;
    group.add(hitMesh);
  }

  public buildTile(
    tile: TileView,
    _board: BoardView,
    _origin: BoardOrigin,
    quality: QualityProfile,
    isScenarioSetup = false
  ): BuiltTileResult {
    const group = new THREE.Group();
    group.name = `Tile-${tile.id}`;

    // 1. Empty unplaced New World scenario_setup slot (checked before Fog Islands cloud bank)
    if (isScenarioSetup && tile.terrain === null) {
      return this.buildEmptySetupSlot(tile, group);
    }

    // 2. Unexplored Seafarers Fog Tile
    if (tile.kind === "fog" && tile.hidden) {
      return this.buildFogTile(tile, group);
    }

    // 3. Fallback empty slot if terrain is null outside fog
    if (tile.terrain === null) {
      return this.buildEmptySetupSlot(tile, group);
    }

    const effectiveTerrain: TileTerrain = tile.terrain ?? tile.resource;

    // 3. Open Sea Tile — flush with the live GLSL ocean (ZERO raised hex blocks!)
    if (effectiveTerrain === "sea" || (tile.kind === "sea" && tile.terrain === undefined)) {
      this.attachHitPlane(group, tile.id, WATER_LEVEL_Y + 0.02);
      return { group };
    }

    // 4. Sculpted Land Island Base (Rock Skirt + Sandy Beach Rim + Sculpted Relief Top)
    const seed = hashTileSeed(tile);
    const rng = createRng(seed);

    const skirtMesh = new THREE.Mesh(this.rockSkirtGeo, this.rockSkirtMat);
    skirtMesh.receiveShadow = true;
    group.add(skirtMesh);

    const beachMesh = new THREE.Mesh(this.beachRimGeo, this.beachMaterials[effectiveTerrain]);
    beachMesh.receiveShadow = true;
    group.add(beachMesh);

    const topGeo = createSculptedHexTopGeometry(effectiveTerrain, seed, false);
    const topMesh = new THREE.Mesh(topGeo, this.topMaterials[effectiveTerrain]);
    topMesh.receiveShadow = true;
    topMesh.castShadow = false;
    group.add(topMesh);

    this.attachHitPlane(group, tile.id, LAND_SURFACE_Y + 0.025);

    // 5. Handcrafted Biome Diorama Props (strictly framing the outer ring, leaving r <= 0.56 open for tokens!)
    let updater: AnimatedTileUpdater | undefined;
    switch (effectiveTerrain) {
      case "lumber":
        this.decorateForest(group, rng, quality);
        break;
      case "brick":
        this.decorateClayHills(group, rng, quality);
        break;
      case "wool":
        this.decoratePastures(group, rng, quality);
        break;
      case "grain":
        updater = this.decorateWheatFields(group, rng, quality);
        break;
      case "ore":
        this.decorateMountains(group, rng, quality);
        break;
      case "desert":
        this.decorateDesert(group, rng);
        break;
      case "gold":
        this.decorateGoldRiver(group, rng, quality);
        break;
      default:
        break;
    }

    bakeStaticSubtree(group, this.batchPool, {
      freezeMatrices: true,
      tagBatchableStatic: true
    });

    return {
      group,
      ...(updater ? { updater } : {})
    };
  }

  private buildEmptySetupSlot(tile: TileView, group: THREE.Group): BuiltTileResult {
    const outlineMesh = new THREE.Mesh(this.slotOutlineGeo, this.slotBrassMat);
    outlineMesh.position.y = WATER_LEVEL_Y + 0.03;
    group.add(outlineMesh);

    const fillMesh = new THREE.Mesh(this.slotFillGeo, this.slotFillMat);
    fillMesh.position.y = WATER_LEVEL_Y + 0.04;
    group.add(fillMesh);

    this.attachHitPlane(group, tile.id, WATER_LEVEL_Y + 0.06);
    bakeStaticSubtree(group, this.batchPool, {
      freezeMatrices: true,
      tagBatchableStatic: true
    });
    return { group };
  }

  private buildFogTile(tile: TileView, group: THREE.Group): BuiltTileResult {
    const rng = createRng(hashTileSeed(tile));

    // Soft radial misty veil over the water
    const mist = new THREE.Mesh(this.fogMistGeo, this.fogMistMat);
    mist.position.y = WATER_LEVEL_Y + 0.045;
    group.add(mist);

    // Volumetric multi-layered billowing cloud bank (pre-baked into static tile batch)
    const puffSpecs: Array<{ r: number; a: number; y: number; sx: number; sy: number; sz: number; under: boolean }> = [
      { r: 0.0, a: 0, y: 0.06, sx: 0.62, sy: 0.34, sz: 0.58, under: false },
      { r: 0.52, a: 0.2, y: -0.02, sx: 0.52, sy: 0.28, sz: 0.48, under: false },
      { r: 0.58, a: 1.35, y: 0.02, sx: 0.50, sy: 0.30, sz: 0.48, under: false },
      { r: 0.54, a: 2.55, y: -0.04, sx: 0.54, sy: 0.26, sz: 0.50, under: false },
      { r: 0.56, a: 3.75, y: 0.03, sx: 0.48, sy: 0.29, sz: 0.46, under: false },
      { r: 0.52, a: 4.95, y: -0.01, sx: 0.52, sy: 0.28, sz: 0.48, under: false },
      { r: 0.96, a: 0.65, y: -0.10, sx: 0.42, sy: 0.22, sz: 0.40, under: true },
      { r: 0.98, a: 1.78, y: -0.11, sx: 0.44, sy: 0.22, sz: 0.42, under: true },
      { r: 0.94, a: 2.95, y: -0.09, sx: 0.40, sy: 0.20, sz: 0.38, under: true },
      { r: 0.98, a: 4.10, y: -0.12, sx: 0.43, sy: 0.22, sz: 0.40, under: true },
      { r: 0.95, a: 5.25, y: -0.10, sx: 0.42, sy: 0.21, sz: 0.40, under: true },
      { r: 0.34, a: 0.9, y: 0.14, sx: 0.38, sy: 0.24, sz: 0.36, under: false },
      { r: 0.36, a: 3.9, y: 0.13, sx: 0.36, sy: 0.22, sz: 0.36, under: false }
    ];

    const cloudBank = new THREE.Group();
    cloudBank.userData.dynamic = true;
    const cloudOffsetAngle = rng() * Math.PI * 2;
    for (const spec of puffSpecs) {
      const puff = new THREE.Mesh(
        this.sphereGeo,
        spec.under ? this.fogCloudUnderMat : this.fogCloudTopMat
      );
      const a = spec.a + cloudOffsetAngle;
      const bx = Math.cos(a) * spec.r;
      const bz = Math.sin(a) * spec.r;
      const by = FOG_CLOUD_Y + spec.y;
      puff.position.set(bx, by, bz);
      puff.scale.set(spec.sx, spec.sy, spec.sz);
      cloudBank.add(puff);
    }
    bakeStaticSubtree(cloudBank, this.batchPool, { freezeMatrices: true });
    group.add(cloudBank);

    // Floating burnished-brass '?' compass medallion above the clouds
    const medallion = new THREE.Group();
    medallion.userData.dynamic = true;
    const medBaseY = FOG_CLOUD_Y + 0.44;
    medallion.position.set(0, medBaseY, 0);

    const medDisc = new THREE.Mesh(this.fogMedallionGeo, this.fogBrassMat);
    medDisc.castShadow = true;
    medallion.add(medDisc);

    const medFace = new THREE.Mesh(this.fogMedallionFaceGeo, this.fogMedallionFaceMat);
    medFace.position.y = 0.036;
    medallion.add(medFace);

    const medRim = new THREE.Mesh(this.fogRimGeo, this.fogBrassMat);
    medRim.position.y = 0.02;
    medallion.add(medRim);

    bakeStaticSubtree(medallion, this.batchPool, { freezeMatrices: true });
    group.add(medallion);
    this.attachHitPlane(group, tile.id, FOG_CLOUD_Y + 0.12);

    bakeStaticSubtree(group, this.batchPool, {
      freezeMatrices: true,
      tagBatchableStatic: true
    });

    const phaseOffset = rng() * Math.PI * 2;
    const updater: AnimatedTileUpdater = {
      update(elapsedSec: number): void {
        cloudBank.position.x = Math.sin(elapsedSec * 0.62 + phaseOffset) * 0.042;
        cloudBank.position.y = Math.cos(elapsedSec * 0.85 + phaseOffset) * 0.026;
        cloudBank.position.z = Math.cos(elapsedSec * 0.54 + phaseOffset) * 0.042;
        medallion.position.y = medBaseY + Math.sin(elapsedSec * 1.45 + phaseOffset) * 0.065;
        medallion.rotation.y = Math.sin(elapsedSec * 0.55 + phaseOffset) * 0.22;
      }
    };

    return { group, updater };
  }

  // 1. FOREST (Lumber): Layered pines + broadleaf trees + lumberjack cabin + cut timber logs
  private decorateForest(
    group: THREE.Group,
    rng: () => number,
    quality: QualityProfile
  ): void {
    // Place cozy wooden lumberjack cabin & stacked cut logs in one scenic sector
    const cabinAngle = rng() * Math.PI * 2;
    const cabinPos = pickRingPoint(rng, cabinAngle, 0.35, 0.84, 1.06, 0.34);
    if (cabinPos) {
      const cabin = new THREE.Group();
      cabin.position.set(cabinPos.x, LAND_SURFACE_Y + 0.02, cabinPos.z);
      cabin.rotation.y = cabinAngle + Math.PI * 0.5 + (rng() - 0.5) * 0.5;

      const walls = new THREE.Mesh(this.boxGeo, this.barkMat);
      walls.scale.set(0.32, 0.20, 0.24);
      walls.position.y = 0.10;
      walls.castShadow = true;
      walls.receiveShadow = true;
      cabin.add(walls);

      // Pitched timber roof
      const roofL = new THREE.Mesh(this.boxGeo, this.cabinRoofMat);
      roofL.scale.set(0.36, 0.035, 0.18);
      roofL.position.set(0, 0.23, 0.062);
      roofL.rotation.x = 0.58;
      roofL.castShadow = true;
      cabin.add(roofL);

      const roofR = new THREE.Mesh(this.boxGeo, this.cabinRoofMat);
      roofR.scale.set(0.36, 0.035, 0.18);
      roofR.position.set(0, 0.23, -0.062);
      roofR.rotation.x = -0.58;
      roofR.castShadow = true;
      cabin.add(roofR);

      // Warm lit window
      const win = new THREE.Mesh(this.boxGeo, this.windowGlowMat);
      win.scale.set(0.06, 0.06, 0.02);
      win.position.set(0.06, 0.11, 0.122);
      cabin.add(win);

      // Chimney
      const chimney = new THREE.Mesh(this.boxGeo, this.dryStoneMat);
      chimney.scale.set(0.055, 0.14, 0.055);
      chimney.position.set(-0.09, 0.27, -0.04);
      chimney.castShadow = true;
      cabin.add(chimney);

      group.add(cabin);

      // Stacked cut timber logs right beside the cabin
      const logAngle = cabinAngle + 0.42;
      const logPos = pickRingPoint(rng, logAngle, 0.2, 0.78, 1.04, 0.26);
      if (logPos) {
        const pile = new THREE.Group();
        pile.position.set(logPos.x, LAND_SURFACE_Y + 0.02, logPos.z);
        pile.rotation.y = rng() * Math.PI;
        const logOffsets: ReadonlyArray<readonly [number, number]> = [
          [-0.065, 0.035],
          [0, 0.035],
          [0.065, 0.035],
          [-0.032, 0.088],
          [0.032, 0.088]
        ];
        for (const [lx, ly] of logOffsets) {
          const log = new THREE.Mesh(this.cylGeo, this.timberLightMat);
          log.rotation.x = Math.PI / 2;
          log.scale.set(0.028, 0.24, 0.028);
          log.position.set(lx, ly, 0);
          log.castShadow = true;
          pile.add(log);
        }
        group.add(pile);
      }
    }

    // Ring of layered pines & broadleaf trees
    const baseTreeCount = Math.round(13 * quality.treeDensityScale);
    const treeCount = Math.max(7, Math.min(18, baseTreeCount));
    const pineMats = [this.pineDarkMat, this.pineMidMat, this.pineSunMat];

    for (let i = 0; i < treeCount; i += 1) {
      const sectorAngle = cabinAngle + 0.8 + (i / treeCount) * (Math.PI * 2 - 0.95);
      const pos = pickRingPoint(rng, sectorAngle, 0.34, 0.68, 1.24, 0.24);
      if (!pos) {
        continue;
      }
      if (cabinPos && Math.hypot(pos.x - cabinPos.x, pos.z - cabinPos.z) < 0.36) {
        continue;
      }

      const pivot = new THREE.Group();
      pivot.position.set(pos.x, LAND_SURFACE_Y + 0.01, pos.z);
      const scale = 0.78 + rng() * 0.44;
      const isBroadleaf = rng() < 0.28;

      if (isBroadleaf) {
        const trunk = new THREE.Mesh(this.cylGeo, this.barkMat);
        trunk.scale.set(0.042 * scale, 0.24 * scale, 0.042 * scale);
        trunk.position.y = 0.12 * scale;
        trunk.castShadow = true;
        pivot.add(trunk);

        const canopyOffsets: ReadonlyArray<readonly [number, number, number, number]> = [
          [0, 0.30, 0, 0.16],
          [0.08, 0.26, 0.05, 0.12],
          [-0.07, 0.27, -0.06, 0.13]
        ];
        const canopyMat = rng() > 0.45 ? this.oakLightMat : this.pineSunMat;
        for (const [cx, cy, cz, cr] of canopyOffsets) {
          const puff = new THREE.Mesh(this.rockGeo, canopyMat);
          puff.scale.setScalar(cr * scale);
          puff.position.set(cx * scale, cy * scale, cz * scale);
          puff.castShadow = true;
          puff.receiveShadow = true;
          pivot.add(puff);
        }
      } else {
        // Multi-tier Alpine pine tree
        const trunk = new THREE.Mesh(this.cylGeo, this.barkMat);
        trunk.scale.set(0.036 * scale, 0.20 * scale, 0.036 * scale);
        trunk.position.y = 0.10 * scale;
        trunk.castShadow = true;
        pivot.add(trunk);

        const tiers: ReadonlyArray<readonly [number, number, number, number]> = [
          [0.19, 0.26, 0.25, 0],
          [0.15, 0.24, 0.39, 1],
          [0.10, 0.21, 0.51, 2]
        ];
        for (const [r, h, y, matIdx] of tiers) {
          const cone = new THREE.Mesh(this.coneGeo, pineMats[matIdx] ?? this.pineMidMat);
          cone.scale.set(r * scale, h * scale, r * scale);
          cone.position.y = y * scale;
          cone.rotation.y = rng() * Math.PI;
          cone.castShadow = true;
          cone.receiveShadow = true;
          pivot.add(cone);
        }
      }

      group.add(pivot);
    }
  }

  // 2. CLAY HILLS (Brick): Stepped terracotta hillocks + beehive kiln with glowing ember + brick stacks
  private decorateClayHills(
    group: THREE.Group,
    rng: () => number,
    quality: QualityProfile
  ): void {
    // Stepped terracotta quarry ledges around perimeter
    const hillCount = quality.treeDensityScale < 0.7 ? 4 : 6;
    const kilnAngle = rng() * Math.PI * 2;

    for (let i = 0; i < hillCount; i += 1) {
      const a = kilnAngle + 0.95 + (i / hillCount) * (Math.PI * 2 - 1.2);
      const pos = pickRingPoint(rng, a, 0.32, 0.78, 1.18, 0.28);
      if (!pos) {
        continue;
      }

      const hill = new THREE.Group();
      hill.position.set(pos.x, LAND_SURFACE_Y, pos.z);
      hill.rotation.y = rng() * Math.PI * 2;

      const baseR = 0.24 + rng() * 0.14;
      const tier1 = new THREE.Mesh(this.cylGeo, this.clayHillMat);
      tier1.scale.set(baseR, 0.14, baseR * 0.85);
      tier1.position.y = 0.06;
      tier1.castShadow = true;
      tier1.receiveShadow = true;
      hill.add(tier1);

      const tier2 = new THREE.Mesh(this.cylGeo, this.clayBrightMat);
      tier2.scale.set(baseR * 0.68, 0.12, baseR * 0.6);
      tier2.position.set(0.03, 0.17, -0.02);
      tier2.castShadow = true;
      tier2.receiveShadow = true;
      hill.add(tier2);

      if (rng() > 0.45) {
        const cap = new THREE.Mesh(this.rockGeo, this.clayBrightMat);
        cap.scale.set(baseR * 0.38, 0.09, baseR * 0.34);
        cap.position.set(0.04, 0.25, -0.02);
        cap.castShadow = true;
        hill.add(cap);
      }

      group.add(hill);
    }

    // Hero beehive terracotta brick kiln with warm ember glow
    const kilnPos = pickRingPoint(rng, kilnAngle, 0.25, 0.82, 1.06, 0.34);
    if (kilnPos) {
      const kiln = new THREE.Group();
      kiln.position.set(kilnPos.x, LAND_SURFACE_Y + 0.01, kilnPos.z);
      kiln.rotation.y = Math.atan2(-kilnPos.x, -kilnPos.z);

      const dome = new THREE.Mesh(this.sphereGeo, this.kilnDarkMat);
      dome.scale.set(0.24, 0.26, 0.24);
      dome.position.y = 0.12;
      dome.castShadow = true;
      dome.receiveShadow = true;
      kiln.add(dome);

      const flue = new THREE.Mesh(this.cylGeo, this.clayHillMat);
      flue.scale.set(0.07, 0.18, 0.07);
      flue.position.y = 0.36;
      flue.castShadow = true;
      kiln.add(flue);

      const archFrame = new THREE.Mesh(this.boxGeo, this.brickStackMat);
      archFrame.scale.set(0.14, 0.14, 0.10);
      archFrame.position.set(0, 0.07, 0.20);
      archFrame.castShadow = true;
      kiln.add(archFrame);

      const ember = new THREE.Mesh(this.boxGeo, this.kilnEmberMat);
      ember.scale.set(0.08, 0.09, 0.03);
      ember.position.set(0, 0.06, 0.245);
      kiln.add(ember);

      group.add(kiln);
    }

    // Neatly stacked terracotta brick piles
    for (let p = 0; p < 2; p += 1) {
      const stackPos = pickRingPoint(rng, kilnAngle + (p === 0 ? 0.52 : -0.52), 0.22, 0.76, 1.08, 0.24);
      if (!stackPos) {
        continue;
      }
      const stack = new THREE.Group();
      stack.position.set(stackPos.x, LAND_SURFACE_Y + 0.01, stackPos.z);
      stack.rotation.y = rng() * Math.PI;
      for (let row = 0; row < 2; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          const brick = new THREE.Mesh(this.boxGeo, col % 2 === 0 ? this.brickStackMat : this.clayBrightMat);
          brick.scale.set(0.068, 0.042, 0.13);
          brick.position.set((col - 1) * 0.074 + row * 0.02, 0.024 + row * 0.045, 0);
          brick.castShadow = true;
          stack.add(brick);
        }
      }
      group.add(stack);
    }
  }

  // 3. PASTURES (Wool): Rolling sunlit emerald meadow + stone fences + sculpted fluffy cream sheep flocks
  private decoratePastures(
    group: THREE.Group,
    rng: () => number,
    quality: QualityProfile
  ): void {

    // Dry-stone low fence arcs around two perimeter sectors
    const fenceStart = rng() * Math.PI * 2;
    for (let seg = 0; seg < 2; seg += 1) {
      const baseA = fenceStart + seg * Math.PI;
      for (let k = 0; k < 3; k += 1) {
        const a = baseA + (k - 1) * 0.24;
        const r = 1.12;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        if (!isInsideHex(x, z, 0.18)) {
          continue;
        }
        const wall = new THREE.Mesh(this.boxGeo, this.dryStoneMat);
        wall.scale.set(0.24, 0.085, 0.055);
        wall.position.set(x, LAND_SURFACE_Y + 0.045, z);
        wall.rotation.y = -a + Math.PI * 0.5;
        wall.castShadow = true;
        wall.receiveShadow = true;
        group.add(wall);
      }
    }

    // One cozy lone meadow shade tree
    const treePos = pickRingPoint(rng, fenceStart + Math.PI * 0.5, 0.4, 0.86, 1.12, 0.28);
    if (treePos) {
      const shadeTree = new THREE.Group();
      shadeTree.position.set(treePos.x, LAND_SURFACE_Y + 0.01, treePos.z);
      const trunk = new THREE.Mesh(this.cylGeo, this.barkMat);
      trunk.scale.set(0.036, 0.22, 0.036);
      trunk.position.y = 0.11;
      trunk.castShadow = true;
      shadeTree.add(trunk);

      const crown = new THREE.Mesh(this.rockGeo, this.oakLightMat);
      crown.scale.set(0.18, 0.15, 0.18);
      crown.position.y = 0.28;
      crown.castShadow = true;
      shadeTree.add(crown);
      group.add(shadeTree);
    }

    // Sculpted fluffy cream sheep flocks
    const sheepCount = quality.treeDensityScale < 0.7 ? 5 : 7;
    for (let i = 0; i < sheepCount; i += 1) {
      const a = fenceStart + 0.4 + (i / sheepCount) * Math.PI * 2;
      const pos = pickRingPoint(rng, a, 0.36, 0.66, 1.06, 0.24);
      if (!pos) {
        continue;
      }

      const sheep = new THREE.Group();
      const baseY = LAND_SURFACE_Y + 0.025;
      sheep.position.set(pos.x, baseY, pos.z);
      sheep.rotation.y = rng() * Math.PI * 2;
      const s = 0.88 + rng() * 0.26;
      sheep.scale.setScalar(s);

      // 3 overlapping cream wool spheres for genuinely fluffy silhouette
      const woolMain = new THREE.Mesh(this.sphereGeo, this.woolCreamMat);
      woolMain.scale.set(0.088, 0.072, 0.11);
      woolMain.position.set(0, 0.085, 0);
      woolMain.castShadow = true;
      sheep.add(woolMain);

      const woolFore = new THREE.Mesh(this.sphereGeo, this.woolCreamMat);
      woolFore.scale.set(0.074, 0.066, 0.074);
      woolFore.position.set(0, 0.095, 0.055);
      woolFore.castShadow = true;
      sheep.add(woolFore);

      const woolRear = new THREE.Mesh(this.sphereGeo, this.woolCreamMat);
      woolRear.scale.set(0.072, 0.062, 0.072);
      woolRear.position.set(0, 0.082, -0.058);
      sheep.add(woolRear);

      // Dark grazing head
      const headPivot = new THREE.Group();
      headPivot.position.set(0, 0.095, 0.105);
      headPivot.rotation.x = 0.25 + rng() * 0.35;
      const head = new THREE.Mesh(this.sphereGeo, this.sheepFaceMat);
      head.scale.set(0.038, 0.036, 0.052);
      head.position.set(0, -0.005, 0.028);
      headPivot.add(head);
      sheep.add(headPivot);

      // 4 tiny dark legs
      const legCoords: ReadonlyArray<readonly [number, number]> = [
        [-0.038, 0.048],
        [0.038, 0.048],
        [-0.038, -0.048],
        [0.038, -0.048]
      ];
      for (const [lx, lz] of legCoords) {
        const leg = new THREE.Mesh(this.cylGeo, this.sheepFaceMat);
        leg.scale.set(0.012, 0.055, 0.012);
        leg.position.set(lx, 0.028, lz);
        sheep.add(leg);
      }

      group.add(sheep);
    }

    // Tiny sunlit wildflower specks
    for (let f = 0; f < 8; f += 1) {
      const fPos = pickRingPoint(rng, rng() * Math.PI * 2, 0.5, 0.64, 1.22, 0.16);
      if (!fPos) {
        continue;
      }
      const flower = new THREE.Mesh(this.sphereGeo, f % 2 === 0 ? this.flowerYellowMat : this.flowerWhiteMat);
      flower.scale.setScalar(0.022);
      flower.position.set(fPos.x, LAND_SURFACE_Y + 0.025, fPos.z);
      group.add(flower);
    }
  }

  // 4. WHEAT FIELDS (Grain): Golden furrowed patchwork swaths + rolled hay bales + spinning wooden Windmill
  private decorateWheatFields(
    group: THREE.Group,
    rng: () => number,
    quality: QualityProfile
  ): AnimatedTileUpdater {
    const millAngle = rng() * Math.PI * 2;

    // Furrowed golden wheat patchwork swaths around perimeter
    const patchCount = quality.treeDensityScale < 0.7 ? 4 : 6;
    for (let p = 0; p < patchCount; p += 1) {
      const a = millAngle + 0.85 + (p / patchCount) * (Math.PI * 2 - 1.05);
      const pos = pickRingPoint(rng, a, 0.24, 0.76, 1.12, 0.26);
      if (!pos) {
        continue;
      }
      const patch = new THREE.Group();
      patch.position.set(pos.x, LAND_SURFACE_Y + 0.02, pos.z);
      patch.rotation.y = a + (p % 2 === 0 ? 0.3 : -0.45);

      const mat = p % 2 === 0 ? this.wheatRowMatA : this.wheatRowMatB;
      for (let r = -2; r <= 2; r += 1) {
        const swath = new THREE.Mesh(this.boxGeo, mat);
        swath.scale.set(0.32, 0.048, 0.042);
        swath.position.set(0, 0.022, r * 0.068);
        swath.receiveShadow = true;
        patch.add(swath);
      }
      group.add(patch);
    }

    // Golden rolled hay bales
    for (let h = 0; h < 3; h += 1) {
      const bPos = pickRingPoint(rng, millAngle - 0.55 - h * 0.35, 0.25, 0.74, 1.15, 0.22);
      if (!bPos) {
        continue;
      }
      const bale = new THREE.Mesh(this.cylGeo, this.hayBaleMat);
      bale.scale.set(0.068, 0.13, 0.068);
      bale.rotation.z = Math.PI / 2;
      bale.rotation.y = rng() * Math.PI;
      bale.position.set(bPos.x, LAND_SURFACE_Y + 0.072, bPos.z);
      bale.castShadow = true;
      bale.receiveShadow = true;
      group.add(bale);
    }

    // Handcrafted Wooden Windmill with smoothly rotating 4-blade canvas sails!
    const rotorHub = new THREE.Group();
    const millPos = pickRingPoint(rng, millAngle, 0.2, 0.86, 1.08, 0.34);
    if (millPos) {
      const mill = new THREE.Group();
      mill.position.set(millPos.x, LAND_SURFACE_Y + 0.01, millPos.z);
      // Face sails gracefully outward/sideways so silhouette shines from the hero camera
      mill.rotation.y = millAngle + Math.PI * 0.35;

      // Stone plinth
      const plinth = new THREE.Mesh(this.cylGeo, this.dryStoneMat);
      plinth.scale.set(0.18, 0.10, 0.18);
      plinth.position.y = 0.05;
      plinth.castShadow = true;
      mill.add(plinth);

      // Tapered whitewashed plaster tower
      const tower = new THREE.Mesh(this.cylGeo, this.plasterMat);
      tower.scale.set(0.145, 0.42, 0.145);
      tower.position.y = 0.30;
      tower.castShadow = true;
      tower.receiveShadow = true;
      mill.add(tower);

      // Conical timber shingle cap
      const cap = new THREE.Mesh(this.coneGeo, this.cabinRoofMat);
      cap.scale.set(0.165, 0.18, 0.165);
      cap.position.y = 0.59;
      cap.castShadow = true;
      mill.add(cap);

      // Arched oak door
      const door = new THREE.Mesh(this.boxGeo, this.barkMat);
      door.scale.set(0.07, 0.12, 0.03);
      door.position.set(0, 0.12, 0.145);
      mill.add(door);

      // Projecting axle & 4 lattice canvas sails
      const axle = new THREE.Mesh(this.cylGeo, this.barkMat);
      axle.rotation.x = Math.PI / 2;
      axle.scale.set(0.024, 0.14, 0.024);
      axle.position.set(0, 0.48, 0.13);
      mill.add(axle);

      rotorHub.userData.dynamic = true;
      rotorHub.position.set(0, 0.48, 0.195);
      for (let b = 0; b < 4; b += 1) {
        const armGroup = new THREE.Group();
        armGroup.rotation.z = (b * Math.PI) / 2;

        const spar = new THREE.Mesh(this.boxGeo, this.barkMat);
        spar.scale.set(0.022, 0.34, 0.018);
        spar.position.y = 0.17;
        armGroup.add(spar);

        const sail = new THREE.Mesh(this.boxGeo, this.canvasSailMat);
        sail.scale.set(0.095, 0.26, 0.008);
        sail.position.set(0.05, 0.19, 0.006);
        sail.rotation.y = 0.18;
        armGroup.add(sail);

        rotorHub.add(armGroup);
      }

      bakeStaticSubtree(rotorHub, this.batchPool, { freezeMatrices: true });
      mill.add(rotorHub);
      group.add(mill);
    }

    const spinSpeed = 1.15 + rng() * 0.45;
    const phase = rng() * Math.PI * 2;
    return {
      update(elapsedSec: number): void {
        rotorHub.rotation.z = -(elapsedSec * spinSpeed + phase);
      }
    };
  }

  // 5. MOUNTAINS (Ore): Dramatic snow-capped peaks ringing clear alpine valley + timber mine shaft + ore veins
  private decorateMountains(
    group: THREE.Group,
    rng: () => number,
    quality: QualityProfile
  ): void {
    const mineAngle = rng() * Math.PI * 2;
    const peakCount = quality.treeDensityScale < 0.7 ? 5 : 7;

    for (let i = 0; i < peakCount; i += 1) {
      const a = mineAngle + 0.75 + (i / peakCount) * (Math.PI * 2 - 0.9);
      const pos = pickRingPoint(rng, a, 0.24, 0.80, 1.16, 0.30);
      if (!pos) {
        continue;
      }

      const height = 0.56 + rng() * 0.56;
      const baseR = 0.28 + rng() * 0.14;
      const isTall = height > 0.76;

      const peak = new THREE.Group();
      peak.position.set(pos.x, LAND_SURFACE_Y + 0.01, pos.z);
      peak.rotation.y = rng() * Math.PI * 2;

      const body = new THREE.Mesh(
        this.peakGeo,
        i % 2 === 0 ? this.mountainSlateMat : this.mountainDarkMat
      );
      body.scale.set(baseR, height, baseR * (0.85 + rng() * 0.25));
      body.position.y = height * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      peak.add(body);

      if (isTall) {
        const cap = new THREE.Mesh(this.snowCapGeo, this.snowMat);
        cap.scale.set(baseR * 0.96, height * 0.92, baseR * 0.92);
        cap.position.y = height * 0.84;
        cap.castShadow = true;
        peak.add(cap);
      }

      // Glinting metallic ore crystals jutting out of mountain flanks
      if (i % 2 === 0) {
        const crystal = new THREE.Mesh(this.rockGeo, this.oreGlintMat);
        crystal.scale.set(0.065, 0.085, 0.055);
        crystal.position.set(baseR * 0.58, 0.14, 0.05);
        crystal.rotation.set(0.3, rng() * Math.PI, -0.4);
        peak.add(crystal);
      }

      group.add(peak);
    }

    // Timber Mine-Shaft Entrance + mini iron rail tracks & ore cart
    const minePos = pickRingPoint(rng, mineAngle, 0.22, 0.84, 1.06, 0.32);
    if (minePos) {
      const mine = new THREE.Group();
      mine.position.set(minePos.x, LAND_SURFACE_Y + 0.01, minePos.z);
      // Point tunnel mouth toward the central valley so it reads clearly
      mine.rotation.y = Math.atan2(-minePos.x, -minePos.z);

      // Backing cliff rock
      const cliff = new THREE.Mesh(this.peakGeo, this.mountainDarkMat);
      cliff.scale.set(0.32, 0.58, 0.26);
      cliff.position.set(0, 0.28, -0.14);
      cliff.castShadow = true;
      mine.add(cliff);

      // Dark tunnel recess
      const tunnel = new THREE.Mesh(this.boxGeo, this.mineTunnelMat);
      tunnel.scale.set(0.16, 0.19, 0.14);
      tunnel.position.set(0, 0.095, -0.02);
      mine.add(tunnel);

      // Heavy oak timber portal posts & crossbeam
      for (const side of [-0.095, 0.095]) {
        const post = new THREE.Mesh(this.boxGeo, this.barkMat);
        post.scale.set(0.036, 0.21, 0.042);
        post.position.set(side, 0.105, 0.05);
        post.castShadow = true;
        mine.add(post);
      }
      const lintel = new THREE.Mesh(this.boxGeo, this.barkMat);
      lintel.scale.set(0.24, 0.042, 0.052);
      lintel.position.set(0, 0.21, 0.05);
      lintel.castShadow = true;
      mine.add(lintel);

      // Mini iron rail tracks emerging from tunnel
      for (const railX of [-0.042, 0.042]) {
        const rail = new THREE.Mesh(this.boxGeo, this.ironMat);
        rail.scale.set(0.012, 0.012, 0.26);
        rail.position.set(railX, 0.01, 0.15);
        mine.add(rail);
      }

      // Loaded mini ore cart
      const cart = new THREE.Mesh(this.boxGeo, this.ironMat);
      cart.scale.set(0.095, 0.068, 0.12);
      cart.position.set(0, 0.052, 0.18);
      cart.castShadow = true;
      mine.add(cart);

      const orePile = new THREE.Mesh(this.rockGeo, this.oreGlintMat);
      orePile.scale.set(0.052, 0.042, 0.058);
      orePile.position.set(0, 0.095, 0.18);
      mine.add(orePile);

      group.add(mine);
    }
  }

  // 6. DESERT (Desert): Wind-rippled sand dunes + sandstone mesas + sparkling oasis pool + 2 curving palm trees
  private decorateDesert(
    group: THREE.Group,
    rng: () => number
  ): void {
    const oasisAngle = rng() * Math.PI * 2;

    // Sweeping sculpted sand dune ridges around perimeter
    for (let d = 0; d < 4; d += 1) {
      const a = oasisAngle + 1.15 + (d / 4) * (Math.PI * 2 - 1.5);
      const pos = pickRingPoint(rng, a, 0.32, 0.80, 1.15, 0.28);
      if (!pos) {
        continue;
      }
      const dune = new THREE.Mesh(this.sphereGeo, this.duneSandMat);
      dune.scale.set(0.36 + rng() * 0.14, 0.11 + rng() * 0.05, 0.18 + rng() * 0.06);
      dune.position.set(pos.x, LAND_SURFACE_Y + 0.02, pos.z);
      dune.rotation.y = a + Math.PI * 0.5;
      dune.receiveShadow = true;
      group.add(dune);
    }

    // Sun-bleached stratified sandstone mesa rocks
    for (let r = 0; r < 3; r += 1) {
      const rPos = pickRingPoint(rng, oasisAngle + 2.2 + r * 1.1, 0.4, 0.78, 1.18, 0.24);
      if (!rPos) {
        continue;
      }
      const rock = new THREE.Mesh(this.rockGeo, this.sandstoneMat);
      rock.scale.set(0.14 + rng() * 0.08, 0.10 + rng() * 0.09, 0.12 + rng() * 0.06);
      rock.position.set(rPos.x, LAND_SURFACE_Y + 0.06, rPos.z);
      rock.rotation.y = rng() * Math.PI;
      rock.castShadow = true;
      rock.receiveShadow = true;
      group.add(rock);
    }

    // Sparkling turquoise desert oasis pool + 2 curving palm trees
    const oasisPos = pickRingPoint(rng, oasisAngle, 0.22, 0.82, 1.04, 0.36);
    if (oasisPos) {
      const oasis = new THREE.Group();
      oasis.position.set(oasisPos.x, LAND_SURFACE_Y + 0.015, oasisPos.z);

      const grassRing = new THREE.Mesh(this.cylGeo, this.oakLightMat);
      grassRing.scale.set(0.32, 0.025, 0.25);
      grassRing.rotation.y = oasisAngle;
      oasis.add(grassRing);

      const pool = new THREE.Mesh(this.cylGeo, this.oasisWaterMat);
      pool.scale.set(0.24, 0.032, 0.18);
      pool.position.y = 0.008;
      pool.rotation.y = oasisAngle;
      oasis.add(pool);

      // 2 curving oasis palms flanking the pool
      const palmSpecs: ReadonlyArray<readonly [number, number, number, number]> = [
        [-0.22, 0.10, 0.95, 0.35],
        [0.20, -0.11, 0.78, -0.42]
      ];
      for (const [px, pz, pScale, lean] of palmSpecs) {
        const palm = new THREE.Group();
        palm.position.set(px, 0.01, pz);
        palm.rotation.y = rng() * Math.PI * 2;

        // 4 gently curving trunk segments
        let curY = 0;
        let curX = 0;
        for (let seg = 0; seg < 4; seg += 1) {
          const segH = 0.105 * pScale;
          const trunkSeg = new THREE.Mesh(this.cylGeo, this.timberLightMat);
          const rad = (0.028 - seg * 0.003) * pScale;
          trunkSeg.scale.set(rad, segH, rad);
          trunkSeg.position.set(curX, curY + segH * 0.5, 0);
          trunkSeg.rotation.z = lean * (seg * 0.22 + 0.1);
          trunkSeg.castShadow = true;
          palm.add(trunkSeg);
          curY += segH * 0.92;
          curX -= Math.sin(trunkSeg.rotation.z) * segH * 0.85;
        }

        // Arching emerald palm fronds
        const crown = new THREE.Group();
        crown.position.set(curX, curY, 0);
        for (let f = 0; f < 6; f += 1) {
          const fa = (f / 6) * Math.PI * 2;
          const frond = new THREE.Mesh(this.boxGeo, this.palmFrondMat);
          frond.scale.set(0.055 * pScale, 0.014, 0.24 * pScale);
          frond.position.set(Math.sin(fa) * 0.11 * pScale, 0.01, Math.cos(fa) * 0.11 * pScale);
          frond.rotation.y = fa;
          frond.rotation.x = 0.42;
          frond.castShadow = true;
          crown.add(frond);
        }
        palm.add(crown);
        oasis.add(palm);
      }

      group.add(oasis);
    }
  }

  // 7. GOLD RIVER (Gold): Rugged canyon cliffs + sparkling winding turquoise river + gleaming gold nuggets
  private decorateGoldRiver(
    group: THREE.Group,
    rng: () => number,
    quality: QualityProfile
  ): void {

    // Winding turquoise-and-gold river ribbons arcing smoothly across one outer flank
    const riverAngle = (rng() - 0.5) * 0.5;
    const riverGroup = new THREE.Group();
    riverGroup.rotation.y = riverAngle;

    const riverPoints: ReadonlyArray<readonly [number, number, number]> = [
      [-1.08, 0.58, 0.26],
      [-0.64, 0.78, 0.28],
      [-0.14, 0.88, 0.26],
      [0.36, 0.82, 0.28],
      [0.82, 0.64, 0.25],
      [1.12, 0.40, 0.22]
    ];

    for (let i = 0; i < riverPoints.length - 1; i += 1) {
      const pA = riverPoints[i];
      const pB = riverPoints[i + 1];
      if (!pA || !pB) {
        continue;
      }
      const mx = (pA[0] + pB[0]) * 0.5;
      const mz = (pA[1] + pB[1]) * 0.5;
      const dx = pB[0] - pA[0];
      const dz = pB[1] - pA[1];
      const len = Math.hypot(dx, dz) + 0.08;
      const width = (pA[2] + pB[2]) * 0.5;

      const seg = new THREE.Mesh(this.boxGeo, this.goldRiverMat);
      seg.scale.set(len, 0.032, width);
      seg.position.set(mx, LAND_SURFACE_Y + 0.008, mz);
      seg.rotation.y = -Math.atan2(dz, dx);
      riverGroup.add(seg);
    }

    // Gleaming metallic gold nuggets along the riverbanks
    const nuggetCount = quality.treeDensityScale < 0.7 ? 7 : 11;
    for (let n = 0; n < nuggetCount; n += 1) {
      const idx = n % riverPoints.length;
      const anchor = riverPoints[idx];
      if (!anchor) {
        continue;
      }
      const side = n % 2 === 0 ? 1 : -1;
      const nx = anchor[0] + (rng() - 0.5) * 0.24;
      const nz = anchor[1] + side * (0.14 + rng() * 0.08);
      if (!isInsideHex(nx, nz, 0.16) || Math.hypot(nx, nz) < TOKEN_CLEAR_RADIUS) {
        continue;
      }
      const baseScale = 0.042 + rng() * 0.036;
      const nugget = new THREE.Mesh(this.rockGeo, this.goldNuggetMat);
      nugget.scale.setScalar(baseScale);
      nugget.position.set(nx, LAND_SURFACE_Y + 0.035, nz);
      nugget.rotation.set(rng() * Math.PI, rng() * Math.PI, 0);
      nugget.castShadow = true;
      riverGroup.add(nugget);
    }

    // Tiny rustic wooden prospector bridge spanning the river
    const bridge = new THREE.Mesh(this.boxGeo, this.barkMat);
    bridge.scale.set(0.14, 0.025, 0.34);
    bridge.position.set(0.08, LAND_SURFACE_Y + 0.048, 0.85);
    bridge.rotation.y = -0.15;
    bridge.castShadow = true;
    riverGroup.add(bridge);

    group.add(riverGroup);

    // Rugged ochre & bronze canyon cliffs framing the opposite rim
    const cliffAngles = [-2.55, -1.95, -1.35, -0.75, -0.22];
    for (let c = 0; c < cliffAngles.length; c += 1) {
      const a = (cliffAngles[c] ?? 0) + riverAngle;
      const pos = pickRingPoint(rng, a, 0.22, 0.84, 1.18, 0.26);
      if (!pos) {
        continue;
      }
      const h = 0.24 + rng() * 0.26;
      const w = 0.20 + rng() * 0.12;
      const cliff = new THREE.Mesh(this.cylGeo, c % 2 === 0 ? this.canyonRockMat : this.canyonLightMat);
      cliff.scale.set(w, h, w * 0.82);
      cliff.position.set(pos.x, LAND_SURFACE_Y + h * 0.45, pos.z);
      cliff.rotation.y = rng() * Math.PI;
      cliff.castShadow = true;
      cliff.receiveShadow = true;
      group.add(cliff);

      // Gold vein glint embedded in canyon wall
      if (c % 2 === 1) {
        const vein = new THREE.Mesh(this.rockGeo, this.goldNuggetMat);
        vein.scale.setScalar(0.055);
        vein.position.set(pos.x * 0.88, LAND_SURFACE_Y + h * 0.55, pos.z * 0.88);
        group.add(vein);
      }
    }
  }

  public updateAnimations(elapsedSec: number): void {
    this.uWindTime.value = elapsedSec;
    this.kilnEmberMat.emissiveIntensity =
      elapsedSec === 0 ? 1.25 : 1.05 + 0.45 * Math.sin(elapsedSec * 3.8);
    this.goldNuggetMat.emissiveIntensity =
      elapsedSec === 0 ? 0.28 : 0.24 + 0.14 * Math.sin(elapsedSec * 3.1);
  }

  public dispose(): void {
    for (const geo of this.sharedGeos) {
      geo.dispose();
    }
    for (const mat of this.sharedMats) {
      mat.dispose();
    }
    for (const tex of this.sharedTexs) {
      tex.dispose();
    }
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.sharedTexs.length = 0;
    this.batchPool.dispose();
  }
}

export function createBiomeFactory(): BiomeFactoryContract {
  return new BiomeFactoryImpl();
}
