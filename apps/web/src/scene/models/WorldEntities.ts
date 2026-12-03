import * as THREE from "three";
import type {
  BoardSiteView,
  BoardView,
  PlayerColor,
  PortType,
  PortView,
  ScenarioMarkerView,
  TileView,
  VertexView
} from "@hexagonia/shared";
import {
  BUILDING_BASE_Y,
  HEX_RADIUS,
  LAND_SURFACE_Y,
  PLAYER_PALETTES,
  PORT_ACCENT_COLORS,
  WATER_LEVEL_Y,
  boardToWorld,
  type BoardOrigin,
  type WorldEntitiesContract,
  type WorldPoint2D
} from "../artSpec";
import {
  bakeStaticSubtree,
  createBatchMaterialPool
} from "../core/geometryBatcher";
import { WADA, wadaRgba } from "../../theme/wadaPalette";

type WonderSite = Extract<BoardSiteView, { type: "wonder" }>;
type ClothVillageSite = Extract<BoardSiteView, { type: "village" }>;
type PirateFortressSite = Extract<BoardSiteView, { type: "fortress" }>;
type LandingSite = Extract<BoardSiteView, { type: "landing" }>;

interface PlayerAccentMats {
  primary: THREE.MeshStandardMaterial;
  secondary: THREE.MeshStandardMaterial;
  banner: THREE.MeshStandardMaterial;
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, "0")}`;
}

function isSeaTile(tile: TileView | undefined): boolean {
  if (!tile) {
    return false;
  }
  return tile.kind === "sea" || tile.terrain === "sea";
}

function createBillowingSailGeometry(
  width: number,
  height: number,
  bulge: number
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 10, 8);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const nx = px / (width * 0.5);
      const ny = py / (height * 0.5);
      const horizCurve = Math.max(0, 1 - nx * nx * 0.65);
      const vertCurve = Math.max(0, 1 - ny * ny);
      const belly = bulge * horizCurve * Math.pow(vertCurve, 0.72);
      const taper = 1 - Math.max(0, ny) * 0.14;
      pos.setXYZ(i, px * taper, py, belly);
    }
    pos.needsUpdate = true;
  }
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createCorsairHullGeometry(
  length: number,
  beam: number,
  depth: number
): THREE.BufferGeometry {
  const halfLen = length * 0.5;
  const halfBeam = beam * 0.5;
  const shape = new THREE.Shape();

  shape.moveTo(halfLen, 0);
  shape.bezierCurveTo(
    halfLen * 0.6,
    halfBeam * 0.88,
    halfLen * 0.08,
    halfBeam,
    -halfLen * 0.48,
    halfBeam * 0.92
  );
  shape.quadraticCurveTo(-halfLen * 0.94, halfBeam * 0.82, -halfLen, halfBeam * 0.44);
  shape.lineTo(-halfLen, -halfBeam * 0.44);
  shape.quadraticCurveTo(-halfLen * 0.94, -halfBeam * 0.82, -halfLen * 0.48, -halfBeam * 0.92);
  shape.bezierCurveTo(
    halfLen * 0.08,
    -halfBeam,
    halfLen * 0.6,
    -halfBeam * 0.88,
    halfLen,
    0
  );

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.22,
    bevelSize: beam * 0.075,
    bevelSegments: 2,
    curveSegments: 14
  });

  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  if (pos) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i += 1) {
      const py = pos.getY(i);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const spanY = Math.max(0.001, maxY - minY);
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const t = (py - minY) / spanY;
      const flare = 0.64 + 0.4 * Math.pow(t, 0.72);
      const longNorm = px / Math.max(0.001, halfLen);
      const sheerLift = longNorm * longNorm * depth * 0.44 * t;
      const bowRake = longNorm > 0 ? longNorm * t * length * 0.08 : 0;
      pos.setXYZ(i, px + bowRake, py - minY + sheerLift, pz * flare);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function createPennantGeometry(length: number, height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, height * 0.5);
  shape.lineTo(-length, height * 0.24);
  shape.lineTo(-length * 0.72, 0);
  shape.lineTo(-length, -height * 0.24);
  shape.lineTo(0, -height * 0.5);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape, 2);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const wave = Math.sin((px / Math.max(0.01, length)) * Math.PI * 1.5) * height * 0.14;
      pos.setZ(i, wave);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function createSemicircularTierGeometry(
  innerR: number,
  outerR: number,
  height: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.absarc(0, 0, innerR, Math.PI, 0, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 1,
    curveSegments: 18
  });
  // Extrude goes along +Z; rotate -PI/2 around X so shape +Y maps to -Z (back bowl) and extrusion goes up +Y
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createRobberCloakGeometry(): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.01, 0.0),
    new THREE.Vector2(0.24, 0.02),
    new THREE.Vector2(0.22, 0.14),
    new THREE.Vector2(0.175, 0.34),
    new THREE.Vector2(0.145, 0.46),
    new THREE.Vector2(0.16, 0.58),
    new THREE.Vector2(0.125, 0.66),
    new THREE.Vector2(0.02, 0.68)
  ];
  const geo = new THREE.LatheGeometry(points, 14);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const angle = Math.atan2(pz, px);
      const fold = 1 + Math.sin(angle * 6) * 0.055 * (1 - py / 0.7);
      pos.setXYZ(i, px * fold, py, pz * fold);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function createSkullSailTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  // Charred Sumi sailcloth with subtle weathered seams
  ctx.fillStyle = WADA.sumiBlack.hex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = wadaRgba(WADA.white, 0.06);
  ctx.lineWidth = 2;
  for (let y = 20; y < 256; y += 30) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  // Subtle Vandyke Red trim top/bottom
  ctx.fillStyle = WADA.vandykeRed.hex;
  ctx.fillRect(0, 8, 256, 10);
  ctx.fillRect(0, 238, 256, 10);

  // Crossbones behind skull
  ctx.strokeStyle = WADA.sulpherYellow.hex;
  ctx.lineWidth = 15;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(58, 198);
  ctx.lineTo(198, 92);
  ctx.moveTo(58, 92);
  ctx.lineTo(198, 198);
  ctx.stroke();

  // Bone knobs at ends
  ctx.fillStyle = WADA.sulpherYellow.hex;
  const knobs: Array<[number, number]> = [
    [54, 192],
    [62, 204],
    [194, 86],
    [202, 98],
    [54, 98],
    [62, 86],
    [194, 204],
    [202, 192]
  ];
  for (const [kx, ky] of knobs) {
    ctx.beginPath();
    ctx.arc(kx, ky, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Skull cranium
  ctx.fillStyle = WADA.sulpherYellow.hex;
  ctx.beginPath();
  ctx.arc(128, 106, 46, 0, Math.PI * 2);
  ctx.fill();

  // Cheekbones & jaw
  traceRoundedRect(ctx, 98, 132, 60, 34, 10);
  ctx.fill();

  // Hollow eye sockets
  ctx.fillStyle = WADA.sumiBlack.hex;
  ctx.beginPath();
  ctx.arc(110, 108, 12, 0, Math.PI * 2);
  ctx.arc(146, 108, 12, 0, Math.PI * 2);
  ctx.fill();

  // Nasal triangle
  ctx.beginPath();
  ctx.moveTo(128, 118);
  ctx.lineTo(120, 134);
  ctx.lineTo(136, 134);
  ctx.closePath();
  ctx.fill();

  // Teeth divisions
  ctx.strokeStyle = WADA.sumiBlack.hex;
  ctx.lineWidth = 4;
  for (let tx = 110; tx <= 146; tx += 12) {
    ctx.beginPath();
    ctx.moveTo(tx, 146);
    ctx.lineTo(tx, 166);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function drawPortGlyph(ctx: CanvasRenderingContext2D, portType: PortType): void {
  ctx.save();
  ctx.translate(128, 94);

  if (portType === "generic") {
    // Crisp maritime anchor
    ctx.strokeStyle = WADA.sumiBlack.hex;
    ctx.fillStyle = WADA.sumiBlack.hex;
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, -36, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(0, 34);
    ctx.moveTo(-22, -10);
    ctx.lineTo(22, -10);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 8, 30, Math.PI * 0.16, Math.PI * 0.84);
    ctx.stroke();
  } else if (portType === "brick") {
    // Stacked terracotta bricks
    ctx.fillStyle = WADA.burntSienna.hex;
    ctx.strokeStyle = WADA.sulpherYellow.hex;
    ctx.lineWidth = 4;
    const bricks: Array<[number, number, number, number]> = [
      [-42, 4, 40, 22],
      [2, 4, 40, 22],
      [-22, -22, 44, 22]
    ];
    for (const [bx, by, bw, bh] of bricks) {
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeRect(bx, by, bw, bh);
    }
  } else if (portType === "lumber") {
    // Twin evergreen pine trees
    const drawPine = (ox: number, scale: number) => {
      ctx.fillStyle = WADA.vandykeBrown.hex;
      ctx.fillRect(ox - 5 * scale, 16 * scale, 10 * scale, 18 * scale);
      ctx.fillStyle = WADA.diamineGreen.hex;
      ctx.beginPath();
      ctx.moveTo(ox, -42 * scale);
      ctx.lineTo(ox - 28 * scale, 2 * scale);
      ctx.lineTo(ox + 28 * scale, 2 * scale);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(ox, -20 * scale);
      ctx.lineTo(ox - 34 * scale, 20 * scale);
      ctx.lineTo(ox + 34 * scale, 20 * scale);
      ctx.closePath();
      ctx.fill();
    };
    drawPine(-14, 0.92);
    drawPine(18, 0.78);
  } else if (portType === "wool") {
    // Fluffy highland sheep silhouette
    ctx.fillStyle = WADA.white.hex;
    ctx.strokeStyle = WADA.oliveGreen.hex;
    ctx.lineWidth = 4;
    const puffs: Array<[number, number, number]> = [
      [-18, -2, 18],
      [2, -10, 20],
      [20, -2, 17],
      [-4, 10, 18],
      [14, 10, 16]
    ];
    for (const [px, py, pr] of puffs) {
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = WADA.sumiBlack.hex;
    ctx.beginPath();
    ctx.ellipse(-34, -4, 13, 10, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-18, 20, 7, 16);
    ctx.fillRect(14, 20, 7, 16);
  } else if (portType === "grain") {
    // Golden wheat sheaf
    ctx.strokeStyle = WADA.rawSienna.hex;
    ctx.fillStyle = WADA.yellowOcher.hex;
    ctx.lineWidth = 6;
    for (const angle of [-0.34, 0, 0.34]) {
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, 32);
      ctx.lineTo(0, -34);
      ctx.stroke();
      for (let gy = -28; gy <= 2; gy += 12) {
        ctx.beginPath();
        ctx.ellipse(-7, gy, 7, 4, -0.45, 0, Math.PI * 2);
        ctx.ellipse(7, gy, 7, 4, 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  } else {
    // Faceted mountain ore cluster
    ctx.fillStyle = WADA.slateColor.hex;
    ctx.strokeStyle = WADA.nileBlue.hex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-42, 26);
    ctx.lineTo(-14, -36);
    ctx.lineTo(12, 26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = WADA.salviaBlue.hex;
    ctx.beginPath();
    ctx.moveTo(-6, 26);
    ctx.lineTo(22, -26);
    ctx.lineTo(44, 26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function createPortEmblemTexture(portType: PortType): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const accentCss = hexToCss(PORT_ACCENT_COLORS[portType]);
  const ratioLabel = portType === "generic" ? "3:1" : "2:1";

  // Warm nautical Washi parchment disc
  ctx.fillStyle = WADA.sulpherYellow.hex;
  ctx.fillRect(0, 0, 256, 256);

  // Colored accent ring border
  ctx.beginPath();
  ctx.arc(128, 128, 120, 0, Math.PI * 2);
  ctx.fillStyle = accentCss;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(128, 128, 102, 0, Math.PI * 2);
  ctx.fillStyle = WADA.sulpherYellow.hex;
  ctx.fill();

  // Inner Raw Sienna hairline
  ctx.beginPath();
  ctx.arc(128, 128, 95, 0, Math.PI * 2);
  ctx.strokeStyle = WADA.rawSienna.hex;
  ctx.lineWidth = 4;
  ctx.stroke();

  drawPortGlyph(ctx, portType);

  // Crisp ratio badge at bottom (Deep Indigo plaque + Yellow Ocher rim + Sulpher Yellow text)
  ctx.fillStyle = WADA.deepIndigo.hex;
  traceRoundedRect(ctx, 66, 152, 124, 52, 14);
  ctx.fill();
  ctx.strokeStyle = WADA.yellowOcher.hex;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = WADA.sulpherYellow.hex;
  ctx.font = "900 38px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ratioLabel, 128, 179);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createClothSignTexture(
  numberToken: number,
  clothSupply: number,
  initialClothSupply: number
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  // Rich washi parchment sign plate framed in Violet & Yellow Ocher
  ctx.fillStyle = WADA.sulpherYellow.hex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = WADA.violet.hex;
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, 238, 238);

  ctx.strokeStyle = WADA.yellowOcher.hex;
  ctx.lineWidth = 5;
  ctx.strokeRect(22, 22, 212, 212);

  // Number token display
  const isHot = numberToken === 6 || numberToken === 8;
  ctx.fillStyle = isHot ? WADA.carmineRed.hex : WADA.sumiBlack.hex;
  ctx.font = "900 108px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(numberToken), 128, 108);

  // Remaining cloth pips across the bottom
  const totalPips = Math.max(1, Math.min(8, initialClothSupply || 5));
  const filledPips = Math.max(0, Math.min(totalPips, clothSupply));
  const pipSpacing = Math.min(34, 170 / totalPips);
  const startX = 128 - ((totalPips - 1) * pipSpacing) * 0.5;
  for (let i = 0; i < totalPips; i += 1) {
    const px = startX + i * pipSpacing;
    ctx.beginPath();
    ctx.arc(px, 198, 11, 0, Math.PI * 2);
    if (i < filledPips) {
      ctx.fillStyle = WADA.aconiteViolet.hex;
      ctx.fill();
      ctx.strokeStyle = WADA.yellowOcher.hex;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      ctx.fillStyle = wadaRgba(WADA.slateColor, 0.18);
      ctx.fill();
      ctx.strokeStyle = wadaRgba(WADA.slateColor, 0.45);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createRewardMedallionTexture(points: 1 | 2): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  ctx.fillStyle = WADA.yellowOcher.hex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.beginPath();
  ctx.arc(128, 128, 114, 0, Math.PI * 2);
  ctx.fillStyle = WADA.naplesYellow.hex;
  ctx.fill();
  ctx.strokeStyle = WADA.rawSienna.hex;
  ctx.lineWidth = 10;
  ctx.stroke();

  // Laurel arc motif
  ctx.strokeStyle = WADA.cossackGreen.hex;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(128, 128, 86, Math.PI * 0.2, Math.PI * 0.8);
  ctx.stroke();

  ctx.fillStyle = WADA.vandykeBrown.hex;
  ctx.font = "900 104px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`+${points}`, 128, 118);

  ctx.font = "800 32px Georgia, serif";
  ctx.fillText("VP", 128, 184);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function enableShadows(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mat = obj.material;
      const isTransparent = !Array.isArray(mat) && Boolean(mat.transparent);
      obj.castShadow = !isTransparent;
      obj.receiveShadow = !isTransparent;
    }
  });
}

function computeSeaDirectionForEdge(
  pA: WorldPoint2D,
  pB: WorldPoint2D,
  adjTiles: TileView[],
  origin: BoardOrigin
): { mid: WorldPoint2D; edgeLen: number; seaDir: WorldPoint2D } {
  const mid: WorldPoint2D = {
    x: (pA.x + pB.x) * 0.5,
    z: (pA.z + pB.z) * 0.5
  };
  const dx = pB.x - pA.x;
  const dz = pB.z - pA.z;
  const edgeLen = Math.max(0.4, Math.hypot(dx, dz));

  // Two candidate unit normals perpendicular to the coastal edge
  const n1x = -dz / edgeLen;
  const n1z = dx / edgeLen;

  const seaTile = adjTiles.find((t) => isSeaTile(t));
  const landTile = adjTiles.find((t) => !isSeaTile(t));

  let hintX = mid.x;
  let hintZ = mid.z;

  if (seaTile && landTile) {
    // Interior Seafarers coastal edge: point directly toward the adjacent sea hex!
    const seaPt = boardToWorld(seaTile.x, seaTile.y, origin);
    hintX = seaPt.x - mid.x;
    hintZ = seaPt.z - mid.z;
  } else if (landTile && adjTiles.length === 1) {
    // Outer coastal edge on a land tile: point away from the land hex center into open ocean!
    const landPt = boardToWorld(landTile.x, landTile.y, origin);
    hintX = mid.x - landPt.x;
    hintZ = mid.z - landPt.z;
  } else if (seaTile && adjTiles.length === 1) {
    // Outer edge of a sea tile: point away from tile center
    const seaPt = boardToWorld(seaTile.x, seaTile.y, origin);
    hintX = mid.x - seaPt.x;
    hintZ = mid.z - seaPt.z;
  } else {
    // Fallback: point outward from board center (0, 0)
    const dist = Math.hypot(mid.x, mid.z);
    if (dist > 0.01) {
      hintX = mid.x;
      hintZ = mid.z;
    } else {
      hintX = n1x;
      hintZ = n1z;
    }
  }

  const dot = n1x * hintX + n1z * hintZ;
  const seaDir: WorldPoint2D = dot >= 0 ? { x: n1x, z: n1z } : { x: -n1x, z: -n1z };
  return { mid, edgeLen, seaDir };
}

export function createWorldEntities(): WorldEntitiesContract {
  const trackedGeometries: THREE.BufferGeometry[] = [];
  const trackedMaterials: THREE.Material[] = [];
  const trackedTextures: THREE.Texture[] = [];
  const batchPool = createBatchMaterialPool();

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geo.userData.shared = true;
    trackedGeometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    mat.userData.shared = true;
    trackedMaterials.push(mat);
    return mat;
  };
  const trackTex = <T extends THREE.Texture>(tex: T): T => {
    trackedTextures.push(tex);
    return tex;
  };

  // Shared tactile miniature materials (Sanzo Wada CI Palette)
  const marbleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.sulpherYellow.num, roughness: 0.62, metalness: 0.05 })
  );
  const warmStoneMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.ivoryBuff.num, roughness: 0.85, metalness: 0.04 })
  );
  const weatheredStoneMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.warmGray.num, roughness: 0.9, metalness: 0.05 })
  );
  const basaltMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.slateColor.num, roughness: 0.88, metalness: 0.1 })
  );
  const mossyRockMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.blackishOlive.num, roughness: 0.92, metalness: 0.04 })
  );
  const terracottaMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.burntSienna.num, roughness: 0.72, metalness: 0.05 })
  );
  const copperPatinaMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.benzolGreen.num, roughness: 0.44, metalness: 0.42 })
  );
  const timberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.paleRawUmber.num, roughness: 0.78, metalness: 0.04 })
  );
  const darkTimberMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.vandykeBrown.num, roughness: 0.8, metalness: 0.06 })
  );
  const deckWoodMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.isabellaColor.num, roughness: 0.82, metalness: 0.04 })
  );
  const thatchMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.khaki.num, roughness: 0.94, metalness: 0.02 })
  );
  const clayPlasterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.ivoryBuff.num, roughness: 0.88, metalness: 0.02 })
  );
  const burlapMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.ecru.num, roughness: 0.95, metalness: 0.01 })
  );
  const cloakDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.deepIndigo.num, roughness: 0.9, metalness: 0.05 })
  );
  const cloakMidMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.slateColor.num, roughness: 0.88, metalness: 0.05 })
  );
  const faceShadowMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.sumiBlack.num, roughness: 0.98, metalness: 0.0 })
  );
  const ebonyHullMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.sumiBlack.num, roughness: 0.72, metalness: 0.14 })
  );
  const ironMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.slateColor.num, roughness: 0.46, metalness: 0.76 })
  );
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.yellowOcher.num, roughness: 0.28, metalness: 0.86 })
  );
  const goldGiltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.orangeYellow.num,
      emissive: WADA.rawSienna.num,
      emissiveIntensity: 0.28,
      roughness: 0.24,
      metalness: 0.88
    })
  );
  const lanternGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.naplesYellow.num,
      emissive: WADA.yellowOrange.num,
      emissiveIntensity: 1.65,
      roughness: 0.2,
      metalness: 0.05
    })
  );
  const crimsonClothMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.carmineRed.num,
      roughness: 0.7,
      metalness: 0.04,
      side: THREE.DoubleSide
    })
  );
  const royalBlueRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.deepLyonsBlue.num,
      roughness: 0.56,
      metalness: 0.12
    })
  );
  const clothVioletMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.violet.num, roughness: 0.78, metalness: 0.06 })
  );
  const clothGoldMat = trackMat(
    new THREE.MeshStandardMaterial({ color: WADA.yellowOcher.num, roughness: 0.65, metalness: 0.22 })
  );
  const awningCreamMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.sulpherYellow.num,
      roughness: 0.86,
      side: THREE.DoubleSide
    })
  );
  const arcaneGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.nileBlue.num,
      emissive: WADA.cerulianBlue.num,
      emissiveIntensity: 1.15,
      roughness: 0.24
    })
  );
  const foamRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.nileBlue.num,
      emissive: WADA.veniceGreen.num,
      emissiveIntensity: 0.14,
      transparent: true,
      opacity: 0.68,
      roughness: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const blockadeOuterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.carmineRed.num,
      emissive: WADA.vandykeRed.num,
      emissiveIntensity: 0.72,
      transparent: true,
      opacity: 0.44,
      roughness: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const blockadeInnerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.yellowOrange.num,
      emissive: WADA.rawSienna.num,
      emissiveIntensity: 0.62,
      transparent: true,
      opacity: 0.34,
      roughness: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const lightBeamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: WADA.naplesYellow.num,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide
    })
  );
  const robberCursedRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.burntSienna.num,
      emissive: WADA.vandykeRed.num,
      emissiveIntensity: 0.95,
      transparent: true,
      opacity: 0.72,
      roughness: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const beaconGlowRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.naplesYellow.num,
      emissive: WADA.yellowOcher.num,
      emissiveIntensity: 0.7,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );

  // Skull sail texture & material
  const skullSailTex = createSkullSailTexture();
  if (skullSailTex) {
    trackTex(skullSailTex);
  }
  const pirateSailMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: skullSailTex ? WADA.white.num : WADA.sumiBlack.num,
      ...(skullSailTex ? { map: skullSailTex } : {}),
      roughness: 0.82,
      metalness: 0.04,
      side: THREE.DoubleSide
    })
  );

  // Per-player cached accent materials
  const playerAccentCache = new Map<PlayerColor, PlayerAccentMats>();
  const getPlayerAccentMats = (color: PlayerColor): PlayerAccentMats => {
    const existing = playerAccentCache.get(color);
    if (existing) {
      return existing;
    }
    const palette = PLAYER_PALETTES[color];
    const mats: PlayerAccentMats = {
      primary: trackMat(
        new THREE.MeshStandardMaterial({
          color: palette.primary,
          roughness: 0.58,
          metalness: 0.08
        })
      ),
      secondary: trackMat(
        new THREE.MeshStandardMaterial({
          color: palette.secondary,
          roughness: 0.68,
          metalness: 0.08
        })
      ),
      banner: trackMat(
        new THREE.MeshStandardMaterial({
          color: palette.primary,
          roughness: 0.7,
          metalness: 0.04,
          side: THREE.DoubleSide
        })
      )
    };
    playerAccentCache.set(color, mats);
    return mats;
  };

  // Cached harbor emblem materials by PortType
  const portEmblemCache = new Map<PortType, THREE.MeshStandardMaterial>();
  const getPortEmblemMat = (portType: PortType): THREE.MeshStandardMaterial => {
    const existing = portEmblemCache.get(portType);
    if (existing) {
      return existing;
    }
    const tex = createPortEmblemTexture(portType);
    if (tex) {
      trackTex(tex);
    }
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : PORT_ACCENT_COLORS[portType],
        ...(tex ? { map: tex } : {}),
        roughness: 0.45,
        metalness: 0.06
      })
    );
    portEmblemCache.set(portType, mat);
    return mat;
  };

  // Cached cloth village signpost materials
  const clothSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const getClothSignMat = (
    token: number,
    supply: number,
    initialSupply: number
  ): THREE.MeshStandardMaterial => {
    const key = `${token}:${supply}:${initialSupply}`;
    const existing = clothSignCache.get(key);
    if (existing) {
      return existing;
    }
    const tex = createClothSignTexture(token, supply, initialSupply);
    if (tex) {
      trackTex(tex);
    }
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        ...(tex ? { map: tex } : {}),
        roughness: 0.55,
        metalness: 0.04
      })
    );
    clothSignCache.set(key, mat);
    return mat;
  };

  // Cached island reward medallion materials (+1 / +2 VP)
  const rewardMedallionCache = new Map<1 | 2, THREE.MeshStandardMaterial>();
  const getRewardMedallionMat = (points: 1 | 2): THREE.MeshStandardMaterial => {
    const existing = rewardMedallionCache.get(points);
    if (existing) {
      return existing;
    }
    const tex = createRewardMedallionTexture(points);
    if (tex) {
      trackTex(tex);
    }
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: tex ? WADA.white.num : WADA.yellowOcher.num,
        ...(tex ? { map: tex } : {}),
        roughness: 0.32,
        metalness: 0.45
      })
    );
    rewardMedallionCache.set(points, mat);
    return mat;
  };

  // Shared reusable geometries
  const unitBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const unitCylGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 12));
  const octCylGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 8));
  const unitConeGeo = trackGeo(new THREE.ConeGeometry(1, 1, 12));
  const unitPyramidGeo = trackGeo(new THREE.ConeGeometry(1, 1, 4));
  unitPyramidGeo.rotateY(Math.PI / 4);
  const unitSphereGeo = trackGeo(new THREE.SphereGeometry(1, 12, 10));
  const unitDodecaGeo = trackGeo(new THREE.DodecahedronGeometry(1, 0));
  const unitTorusGeo = trackGeo(new THREE.TorusGeometry(1, 0.18, 8, 20));
  const flatDiscGeo = trackGeo(new THREE.CircleGeometry(1, 24));
  const flatRingGeo = trackGeo(new THREE.RingGeometry(0.76, 1.0, 28));
  flatRingGeo.rotateX(-Math.PI / 2);

  const robberCloakGeo = trackGeo(createRobberCloakGeometry());
  const pirateHullGeo = trackGeo(createCorsairHullGeometry(1.12, 0.34, 0.17));
  const pirateMainSailGeo = trackGeo(createBillowingSailGeometry(0.5, 0.38, 0.15));
  const pirateForeSailGeo = trackGeo(createBillowingSailGeometry(0.4, 0.3, 0.12));
  const skiffHullGeo = trackGeo(createCorsairHullGeometry(0.38, 0.15, 0.06));
  const pennantSmGeo = trackGeo(createPennantGeometry(0.18, 0.08));
  const pennantLgGeo = trackGeo(createPennantGeometry(0.3, 0.11));
  const signPlaneGeo = trackGeo(new THREE.PlaneGeometry(0.26, 0.26));
  const skullFlagGeo = trackGeo(new THREE.PlaneGeometry(0.3, 0.22));
  const halfDomeGeo = trackGeo(
    new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5)
  );
  const archHalfRingGeo = trackGeo(new THREE.TorusGeometry(0.15, 0.036, 8, 16, Math.PI));
  const theaterTier1Geo = trackGeo(createSemicircularTierGeometry(0.36, 0.48, 0.34));
  const theaterTier2Geo = trackGeo(createSemicircularTierGeometry(0.26, 0.37, 0.24));
  const theaterTier3Geo = trackGeo(createSemicircularTierGeometry(0.17, 0.27, 0.14));
  const lightBeamConeGeo = trackGeo(new THREE.ConeGeometry(0.36, 2.2, 16, 1, true));
  lightBeamConeGeo.translate(0, -1.1, 0);
  lightBeamConeGeo.rotateZ(Math.PI / 2);

  const addBannerPole = (
    parent: THREE.Group,
    x: number,
    yBase: number,
    z: number,
    poleHeight: number,
    bannerMat: THREE.Material,
    large = false
  ): void => {
    const pole = new THREE.Mesh(unitCylGeo, brassMat);
    pole.scale.set(0.013, poleHeight, 0.013);
    pole.position.set(x, yBase + poleHeight * 0.5, z);
    parent.add(pole);

    const orb = new THREE.Mesh(unitSphereGeo, goldGiltMat);
    orb.scale.setScalar(0.022);
    orb.position.set(x, yBase + poleHeight + 0.01, z);
    parent.add(orb);

    const flag = new THREE.Mesh(large ? pennantLgGeo : pennantSmGeo, bannerMat);
    flag.position.set(x, yBase + poleHeight - 0.06, z);
    flag.userData.animateFlutter = true;
    parent.add(flag);
  };

  const addScaffolding = (parent: THREE.Group, radius: number, height: number): void => {
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const px = Math.cos(a) * radius;
      const pz = Math.sin(a) * radius;
      const post = new THREE.Mesh(unitCylGeo, timberMat);
      post.scale.set(0.014, height, 0.014);
      post.position.set(px, height * 0.5, pz);
      parent.add(post);
    }
    const crossA = new THREE.Mesh(unitBoxGeo, deckWoodMat);
    crossA.scale.set(radius * 1.65, 0.018, 0.07);
    crossA.position.set(0, height * 0.62, radius * 0.68);
    parent.add(crossA);

    const crane = new THREE.Mesh(unitCylGeo, timberMat);
    crane.scale.set(0.013, height * 0.8, 0.013);
    crane.position.set(radius * 0.52, height * 0.9, -radius * 0.25);
    crane.rotation.z = 0.62;
    parent.add(crane);
  };

  // =========================================================================
  // 1. ROBBER — Dramatic hooded medieval highwayman figurine
  // =========================================================================
  const createRobber = (): THREE.Group => {
    const group = new THREE.Group();
    group.name = "world-robber";

    // Dark smoky cursed stone base ring
    const plinth = new THREE.Mesh(octCylGeo, basaltMat);
    plinth.scale.set(0.3, 0.07, 0.3);
    plinth.position.set(0, 0.02, 0);
    group.add(plinth);

    const emberRing = new THREE.Mesh(flatRingGeo, robberCursedRingMat);
    emberRing.scale.setScalar(0.33);
    emberRing.position.set(0, 0.025, 0);
    group.add(emberRing);

    // Draped charcoal cloak torso
    const cloak = new THREE.Mesh(robberCloakGeo, cloakDarkMat);
    cloak.position.set(0, 0.04, 0);
    group.add(cloak);

    // Draped shoulder capelet/mantle
    const mantle = new THREE.Mesh(unitConeGeo, cloakMidMat);
    mantle.scale.set(0.24, 0.24, 0.22);
    mantle.position.set(0, 0.56, -0.01);
    group.add(mantle);

    // Knotted worn leather belt + brass buckle
    const belt = new THREE.Mesh(unitTorusGeo, timberMat);
    belt.scale.set(0.155, 0.155, 0.155);
    belt.rotation.x = Math.PI / 2;
    belt.position.set(0, 0.42, 0);
    group.add(belt);

    const buckle = new THREE.Mesh(unitBoxGeo, brassMat);
    buckle.scale.set(0.055, 0.048, 0.03);
    buckle.position.set(0, 0.42, 0.165);
    group.add(buckle);

    // Deep sculpted cowl hood with shadowed recessed face void & glint eyes
    const hoodDome = new THREE.Mesh(unitSphereGeo, cloakDarkMat);
    hoodDome.scale.set(0.135, 0.145, 0.155);
    hoodDome.position.set(0, 0.74, 0.01);
    group.add(hoodDome);

    const hoodTail = new THREE.Mesh(unitConeGeo, cloakDarkMat);
    hoodTail.scale.set(0.095, 0.22, 0.095);
    hoodTail.position.set(0, 0.73, -0.11);
    hoodTail.rotation.x = -1.28;
    group.add(hoodTail);

    const hoodBrim = new THREE.Mesh(unitTorusGeo, cloakMidMat);
    hoodBrim.scale.set(0.095, 0.105, 0.07);
    hoodBrim.position.set(0, 0.73, 0.105);
    group.add(hoodBrim);

    const faceVoid = new THREE.Mesh(unitSphereGeo, faceShadowMat);
    faceVoid.scale.set(0.088, 0.095, 0.07);
    faceVoid.position.set(0, 0.725, 0.092);
    group.add(faceVoid);

    for (const sx of [-1, 1] as const) {
      const eye = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
      eye.scale.setScalar(0.012);
      eye.position.set(sx * 0.032, 0.735, 0.148);
      group.add(eye);
    }

    // Burlap loot sack slung over the left shoulder
    const sack = new THREE.Mesh(unitDodecaGeo, burlapMat);
    sack.scale.set(0.12, 0.15, 0.115);
    sack.position.set(-0.14, 0.57, -0.09);
    sack.rotation.z = 0.34;
    group.add(sack);

    const sackNeck = new THREE.Mesh(unitCylGeo, timberMat);
    sackNeck.scale.set(0.035, 0.05, 0.035);
    sackNeck.position.set(-0.08, 0.67, -0.04);
    sackNeck.rotation.z = -0.45;
    group.add(sackNeck);

    // Outstretched right arm + crooked iron lantern staff holding a warm glowing brass lantern
    const arm = new THREE.Mesh(unitCylGeo, cloakMidMat);
    arm.scale.set(0.042, 0.2, 0.042);
    arm.position.set(0.16, 0.56, 0.09);
    arm.rotation.z = -0.92;
    arm.rotation.x = 0.45;
    group.add(arm);

    const staff = new THREE.Mesh(unitCylGeo, ironMat);
    staff.scale.set(0.014, 0.76, 0.014);
    staff.position.set(0.24, 0.44, 0.14);
    staff.rotation.z = -0.08;
    group.add(staff);

    const hookArm = new THREE.Mesh(unitBoxGeo, ironMat);
    hookArm.scale.set(0.1, 0.016, 0.016);
    hookArm.position.set(0.3, 0.81, 0.14);
    group.add(hookArm);

    const lanternCap = new THREE.Mesh(unitConeGeo, brassMat);
    lanternCap.scale.set(0.058, 0.05, 0.058);
    lanternCap.position.set(0.33, 0.76, 0.14);
    group.add(lanternCap);

    const lanternCore = new THREE.Mesh(unitCylGeo, lanternGlowMat);
    lanternCore.scale.set(0.042, 0.075, 0.042);
    lanternCore.position.set(0.33, 0.705, 0.14);
    group.add(lanternCore);

    const lanternBase = new THREE.Mesh(unitCylGeo, brassMat);
    lanternBase.scale.set(0.052, 0.02, 0.052);
    lanternBase.position.set(0.33, 0.66, 0.14);
    group.add(lanternBase);

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 2. PIRATE SHIP — Menacing obsidian-sailed corsair ship with skull emblem
  // =========================================================================
  const createPirateShip = (): THREE.Group => {
    const group = new THREE.Group();
    group.name = "world-pirate-ship";
    group.userData.animateBob = true;

    const hull = new THREE.Mesh(pirateHullGeo, ebonyHullMat);
    hull.position.set(0, -0.03, 0);
    group.add(hull);

    // Dark iron stern castle + gilded stern lantern
    const stern = new THREE.Mesh(unitBoxGeo, ebonyHullMat);
    stern.scale.set(0.28, 0.15, 0.27);
    stern.position.set(-0.37, 0.22, 0);
    group.add(stern);

    const sternRail = new THREE.Mesh(unitBoxGeo, brassMat);
    sternRail.scale.set(0.29, 0.024, 0.285);
    sternRail.position.set(-0.37, 0.3, 0);
    group.add(sternRail);

    const sternLantern = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
    sternLantern.scale.setScalar(0.036);
    sternLantern.position.set(-0.53, 0.29, 0);
    group.add(sternLantern);

    // Jagged bowsprit spike
    const bowsprit = new THREE.Mesh(unitConeGeo, ironMat);
    bowsprit.scale.set(0.032, 0.42, 0.032);
    bowsprit.position.set(0.64, 0.25, 0);
    bowsprit.rotation.z = -1.18;
    group.add(bowsprit);

    // Cannon barrels along both broadsides
    for (const cx of [-0.16, 0.04, 0.24]) {
      for (const side of [-1, 1] as const) {
        const cannon = new THREE.Mesh(unitCylGeo, ironMat);
        cannon.scale.set(0.017, 0.095, 0.017);
        cannon.position.set(cx, 0.13, side * 0.175);
        cannon.rotation.x = Math.PI / 2;
        group.add(cannon);
      }
    }

    // Mainmast (-0.08) + Foremast (+0.26)
    const mainMast = new THREE.Mesh(unitCylGeo, darkTimberMat);
    mainMast.scale.set(0.024, 0.84, 0.024);
    mainMast.position.set(-0.08, 0.52, 0);
    group.add(mainMast);

    const mainNest = new THREE.Mesh(unitCylGeo, ironMat);
    mainNest.scale.set(0.058, 0.046, 0.058);
    mainNest.position.set(-0.08, 0.72, 0);
    group.add(mainNest);

    const mainYard = new THREE.Mesh(unitCylGeo, darkTimberMat);
    mainYard.scale.set(0.014, 0.54, 0.014);
    mainYard.position.set(-0.06, 0.62, 0);
    mainYard.rotation.x = Math.PI / 2;
    group.add(mainYard);

    const mainSail = new THREE.Mesh(pirateMainSailGeo, pirateSailMat);
    mainSail.position.set(-0.04, 0.44, 0);
    group.add(mainSail);

    const foreMast = new THREE.Mesh(unitCylGeo, darkTimberMat);
    foreMast.scale.set(0.02, 0.66, 0.02);
    foreMast.position.set(0.26, 0.43, 0);
    group.add(foreMast);

    const foreYard = new THREE.Mesh(unitCylGeo, darkTimberMat);
    foreYard.scale.set(0.012, 0.44, 0.012);
    foreYard.position.set(0.28, 0.56, 0);
    foreYard.rotation.x = Math.PI / 2;
    group.add(foreYard);

    const foreSail = new THREE.Mesh(pirateForeSailGeo, pirateSailMat);
    foreSail.position.set(0.3, 0.41, 0);
    group.add(foreSail);

    // Blood-crimson masthead pennants
    const mainPennant = new THREE.Mesh(pennantLgGeo, crimsonClothMat);
    mainPennant.position.set(-0.08, 0.92, 0);
    mainPennant.userData.animateFlutter = true;
    group.add(mainPennant);

    const forePennant = new THREE.Mesh(pennantSmGeo, crimsonClothMat);
    forePennant.position.set(0.26, 0.74, 0);
    forePennant.userData.animateFlutter = true;
    group.add(forePennant);

    // Churning dark surf ring
    const wake = new THREE.Mesh(flatRingGeo, foamRingMat);
    wake.scale.set(0.66, 1, 0.3);
    wake.position.set(0, 0.015, 0);
    group.add(wake);

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 3. PIRATE BLOCKADE RING — Swirling crimson/amber blockade perimeter
  // =========================================================================
  const createPirateBlockadeRing = (): THREE.Group => {
    const group = new THREE.Group();
    group.name = "world-pirate-blockade-ring";
    group.userData.animateRotateY = 0.34;
    group.userData.animatePulse = true;
    group.userData.animRole = "pirate_blockade";

    const radius = HEX_RADIUS * 0.94;

    const outerRing = new THREE.Mesh(flatRingGeo, blockadeOuterMat);
    outerRing.scale.setScalar(radius);
    outerRing.position.set(0, 0.04, 0);
    group.add(outerRing);

    const innerRing = new THREE.Mesh(flatRingGeo, blockadeInnerMat);
    innerRing.scale.setScalar(radius * 0.84);
    innerRing.position.set(0, 0.052, 0);
    group.add(innerRing);

    // 6 perimeter chain-buoy lantern markers around the hex boundary
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const bx = Math.cos(a) * radius * 0.9;
      const bz = Math.sin(a) * radius * 0.9;

      const buoy = new THREE.Mesh(octCylGeo, ironMat);
      buoy.scale.set(0.055, 0.08, 0.055);
      buoy.position.set(bx, 0.06, bz);
      group.add(buoy);

      const pip = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
      pip.scale.setScalar(0.032);
      pip.position.set(bx, 0.125, bz);
      group.add(pip);
    }

    return group;
  };

  // =========================================================================
  // 4. PIRATE COVE MARKER — Iconic clickable off-board rocky skerry
  // =========================================================================
  const createPirateCoveMarker = (): THREE.Group => {
    const group = new THREE.Group();
    group.name = "world-pirate-cove";

    // Surf foam ring surrounding the skerry
    const surf = new THREE.Mesh(flatRingGeo, foamRingMat);
    surf.scale.setScalar(0.84);
    surf.position.set(0, 0.015, 0);
    group.add(surf);

    // Clickable subtle brass nautical compass ring
    const clickRing = new THREE.Mesh(flatRingGeo, beaconGlowRingMat);
    clickRing.scale.setScalar(0.92);
    clickRing.position.set(0, 0.025, 0);
    clickRing.userData.animatePulse = true;
    group.add(clickRing);

    // Multi-tiered jagged basalt sea-stack rock outcrop
    const mainRock = new THREE.Mesh(unitDodecaGeo, basaltMat);
    mainRock.scale.set(0.56, 0.34, 0.48);
    mainRock.position.set(-0.04, 0.14, 0);
    mainRock.rotation.y = 0.4;
    group.add(mainRock);

    const upperSpire = new THREE.Mesh(unitDodecaGeo, basaltMat);
    upperSpire.scale.set(0.28, 0.38, 0.25);
    upperSpire.position.set(-0.18, 0.34, -0.06);
    upperSpire.rotation.set(0.2, 0.8, 0.1);
    group.add(upperSpire);

    const mossyShelf = new THREE.Mesh(unitDodecaGeo, mossyRockMat);
    mossyShelf.scale.set(0.32, 0.16, 0.28);
    mossyShelf.position.set(0.22, 0.08, 0.14);
    group.add(mossyShelf);

    // Weathered driftwood warning buoy & barrel tethered beside the rock
    const barrel = new THREE.Mesh(unitCylGeo, timberMat);
    barrel.scale.set(0.08, 0.14, 0.08);
    barrel.position.set(0.46, 0.04, 0.28);
    barrel.rotation.z = 0.22;
    group.add(barrel);

    // Crooked driftwood mast with tattered Jolly Roger skull flag
    const mast = new THREE.Mesh(unitCylGeo, darkTimberMat);
    mast.scale.set(0.024, 0.86, 0.024);
    mast.position.set(-0.14, 0.68, -0.05);
    mast.rotation.z = -0.08;
    group.add(mast);

    const flag = new THREE.Mesh(skullFlagGeo, pirateSailMat);
    flag.position.set(0.02, 0.94, -0.05);
    flag.userData.animateFlutter = true;
    group.add(flag);

    // Hanging warm amber storm-lantern beacon on cross-arm
    const crossArm = new THREE.Mesh(unitBoxGeo, timberMat);
    crossArm.scale.set(0.26, 0.026, 0.026);
    crossArm.position.set(0.18, 0.56, 0.12);
    group.add(crossArm);

    const post = new THREE.Mesh(unitCylGeo, darkTimberMat);
    post.scale.set(0.022, 0.52, 0.022);
    post.position.set(0.1, 0.32, 0.12);
    group.add(post);

    const lanternRoof = new THREE.Mesh(unitConeGeo, brassMat);
    lanternRoof.scale.set(0.072, 0.06, 0.072);
    lanternRoof.position.set(0.29, 0.5, 0.12);
    group.add(lanternRoof);

    const lanternBeacon = new THREE.Mesh(unitCylGeo, lanternGlowMat);
    lanternBeacon.scale.set(0.052, 0.09, 0.052);
    lanternBeacon.position.set(0.29, 0.43, 0.12);
    group.add(lanternBeacon);

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 5. HARBOR — Works on BOTH outer coastal edges AND interior Seafarers sea!
  // =========================================================================
  const createHarbor = (
    port: PortView,
    board: BoardView,
    origin: BoardOrigin
  ): THREE.Group => {
    const group = new THREE.Group();
    group.name = `world-harbor-${port.id}`;

    const vertexById = new Map<string, VertexView>();
    for (const v of board.vertices) {
      vertexById.set(v.id, v);
    }
    const tileById = new Map<string, TileView>();
    for (const t of board.tiles) {
      tileById.set(t.id, t);
    }

    const edge = board.edges.find((e) => e.id === port.edgeId);
    const vA = vertexById.get(port.vertexIds[0]);
    const vB = vertexById.get(port.vertexIds[1]);

    if (!vA || !vB) {
      return group;
    }

    const pA = boardToWorld(vA.x, vA.y, origin);
    const pB = boardToWorld(vB.x, vB.y, origin);
    const adjTiles: TileView[] = [];
    if (edge) {
      for (const tid of edge.tileIds) {
        const tile = tileById.get(tid);
        if (tile) {
          adjTiles.push(tile);
        }
      }
    }

    const { mid, edgeLen, seaDir } = computeSeaDirectionForEdge(pA, pB, adjTiles, origin);

    // Position group at world coastal midpoint; local +Z points directly into sea
    group.position.set(mid.x, WATER_LEVEL_Y, mid.z);
    group.rotation.y = Math.atan2(seaDir.x, seaDir.z);

    const halfEdge = edgeLen * 0.5;
    const dockZ = 0.66;

    // Twin handcrafted wooden jetty/piers connecting BOTH coastal vertices to the harbor buoy
    for (const side of [-1, 1] as const) {
      const startX = side * halfEdge * 0.84;
      const startZ = -0.02;
      const endX = side * 0.18;
      const endZ = dockZ - 0.06;

      const segDx = endX - startX;
      const segDz = endZ - startZ;
      const segLen = Math.hypot(segDx, segDz);
      const segAngle = Math.atan2(segDx, segDz);

      const pier = new THREE.Mesh(unitBoxGeo, deckWoodMat);
      pier.scale.set(0.115, 0.042, segLen);
      pier.position.set((startX + endX) * 0.5, 0.115, (startZ + endZ) * 0.5);
      pier.rotation.y = segAngle;
      group.add(pier);

      // Timber support pilings & mooring bollards along each jetty
      for (const frac of [0.18, 0.56, 0.92]) {
        const px = startX + segDx * frac;
        const pz = startZ + segDz * frac;

        const piling = new THREE.Mesh(unitCylGeo, darkTimberMat);
        piling.scale.set(0.026, 0.34, 0.026);
        piling.position.set(px, 0.02, pz);
        group.add(piling);

        if (frac > 0.8) {
          const bollardCap = new THREE.Mesh(unitSphereGeo, brassMat);
          bollardCap.scale.setScalar(0.028);
          bollardCap.position.set(px, 0.2, pz);
          group.add(bollardCap);
        }
      }
    }

    // Cute moored miniature wooden skiff/rowboat nestled beside the left pier
    const skiffGroup = new THREE.Group();
    skiffGroup.position.set(-0.34, 0.02, 0.38);
    skiffGroup.rotation.y = 0.62;
    skiffGroup.userData.animateBob = true;

    const skiffHull = new THREE.Mesh(skiffHullGeo, timberMat);
    skiffGroup.add(skiffHull);

    const skiffBench = new THREE.Mesh(unitBoxGeo, deckWoodMat);
    skiffBench.scale.set(0.06, 0.015, 0.13);
    skiffBench.position.set(0, 0.055, 0);
    skiffGroup.add(skiffBench);

    const oar = new THREE.Mesh(unitCylGeo, deckWoodMat);
    oar.scale.set(0.008, 0.24, 0.008);
    oar.position.set(0.02, 0.072, 0.025);
    oar.rotation.z = Math.PI / 2 - 0.15;
    skiffGroup.add(oar);
    group.add(skiffGroup);

    // Floating octagonal nautical trade buoy dock at (0, 0.04, dockZ)
    const buoyGroup = new THREE.Group();
    buoyGroup.position.set(0, 0.02, dockZ);
    buoyGroup.userData.animateBob = true;

    const foam = new THREE.Mesh(flatRingGeo, foamRingMat);
    foam.scale.setScalar(0.38);
    foam.position.set(0, 0.008, 0);
    buoyGroup.add(foam);

    const deckBase = new THREE.Mesh(octCylGeo, darkTimberMat);
    deckBase.scale.set(0.31, 0.09, 0.31);
    deckBase.position.set(0, 0.04, 0);
    buoyGroup.add(deckBase);

    const brassRim = new THREE.Mesh(octCylGeo, brassMat);
    brassRim.scale.set(0.325, 0.026, 0.325);
    brassRim.position.set(0, 0.09, 0);
    buoyGroup.add(brassRim);

    // Angled high-DPI painted trade emblem plaque tilted clearly toward tabletop cameras
    const plaquePivot = new THREE.Group();
    plaquePivot.position.set(0, 0.21, 0);
    plaquePivot.rotation.x = -0.68;

    const backing = new THREE.Mesh(unitCylGeo, brassMat);
    backing.scale.set(0.275, 0.036, 0.275);
    backing.rotation.x = Math.PI / 2;
    plaquePivot.add(backing);

    const emblemFace = new THREE.Mesh(flatDiscGeo, getPortEmblemMat(port.type));
    emblemFace.scale.setScalar(0.255);
    emblemFace.position.set(0, 0, 0.022);
    plaquePivot.add(emblemFace);

    const emblemBack = new THREE.Mesh(flatDiscGeo, getPortEmblemMat(port.type));
    emblemBack.scale.setScalar(0.255);
    emblemBack.position.set(0, 0, -0.022);
    emblemBack.rotation.y = Math.PI;
    plaquePivot.add(emblemBack);

    buoyGroup.add(plaquePivot);
    group.add(buoyGroup);

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 6. ALL 7 OFFICIAL WONDERS — Unique Architecture + 5 Stages (0..4)
  // =========================================================================
  const createWonder = (site: WonderSite): THREE.Group => {
    const group = new THREE.Group();
    group.name = `world-wonder-${site.wonderId}-s${site.progress}`;

    const stage = Math.max(0, Math.min(4, Math.round(site.progress)));
    const claimedColor: PlayerColor | null = site.claimed && site.color ? site.color : null;
    const pAccent = claimedColor ? getPlayerAccentMats(claimedColor) : null;
    const bannerMat = pAccent ? pAccent.banner : crimsonClothMat;
    const roofAccentMat = pAccent ? pAccent.primary : royalBlueRoofMat;

    // Ground foundation terrace shared across all stages (snug -0.03 skirt)
    const plinth = new THREE.Mesh(octCylGeo, warmStoneMat);
    plinth.scale.set(0.52, 0.1, 0.52);
    plinth.position.set(0, 0.02, 0);
    group.add(plinth);

    const brassTrim = new THREE.Mesh(flatRingGeo, brassMat);
    brassTrim.scale.setScalar(0.53);
    brassTrim.position.set(0, 0.072, 0);
    group.add(brassTrim);

    // Stage 0: Surveyed foundation stakes + brass architect plaque
    if (stage === 0) {
      for (let i = 0; i < 4; i += 1) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const stake = new THREE.Mesh(unitCylGeo, timberMat);
        stake.scale.set(0.018, 0.22, 0.018);
        stake.position.set(Math.cos(a) * 0.36, 0.16, Math.sin(a) * 0.36);
        group.add(stake);
      }
      const plaque = new THREE.Mesh(unitBoxGeo, goldGiltMat);
      plaque.scale.set(0.22, 0.04, 0.16);
      plaque.position.set(0, 0.09, 0);
      group.add(plaque);

      if (pAccent) {
        addBannerPole(group, 0.24, 0.07, 0.18, 0.38, pAccent.banner);
      }

      enableShadows(group);
      return group;
    }

    switch (site.wonderId) {
      // 1) GREAT WALL — Multi-segment crenelated wall + twin watchtowers + arched gatehouse
      case "great_wall": {
        const wallSegments: Array<[number, number, number]> = [
          [-0.28, 0.1, -0.35],
          [0, 0, 0],
          [0.28, 0.1, 0.35]
        ];
        const wallH = stage === 1 ? 0.16 : stage === 2 ? 0.28 : 0.36;
        for (const [wx, wz, rotY] of wallSegments) {
          const seg = new THREE.Mesh(unitBoxGeo, warmStoneMat);
          seg.scale.set(0.32, wallH, 0.15);
          seg.position.set(wx, 0.07 + wallH * 0.5, wz);
          seg.rotation.y = rotY;
          group.add(seg);
        }

        if (stage === 1) {
          addScaffolding(group, 0.34, 0.34);
        }

        if (stage >= 2) {
          // Central arched gatehouse
          const gate = new THREE.Mesh(unitBoxGeo, weatheredStoneMat);
          gate.scale.set(0.24, 0.38, 0.22);
          gate.position.set(0, 0.26, 0);
          group.add(gate);

          const archVoid = new THREE.Mesh(unitBoxGeo, darkTimberMat);
          archVoid.scale.set(0.11, 0.16, 0.24);
          archVoid.position.set(0, 0.15, 0);
          group.add(archVoid);
        }

        if (stage >= 3) {
          // Twin flanking square watchtowers + crenelations
          for (const sx of [-1, 1] as const) {
            const tower = new THREE.Mesh(unitBoxGeo, warmStoneMat);
            tower.scale.set(0.2, 0.56, 0.2);
            tower.position.set(sx * 0.32, 0.35, 0.06);
            group.add(tower);

            const cap = new THREE.Mesh(unitBoxGeo, weatheredStoneMat);
            cap.scale.set(0.23, 0.05, 0.23);
            cap.position.set(sx * 0.32, 0.65, 0.06);
            group.add(cap);
          }
          for (let m = -3; m <= 3; m += 1) {
            const merlon = new THREE.Mesh(unitBoxGeo, marbleMat);
            merlon.scale.set(0.05, 0.045, 0.045);
            merlon.position.set(m * 0.11, 0.07 + wallH + 0.025, 0.06);
            group.add(merlon);
          }
        }

        if (stage >= 4) {
          // Sweeping hipped watchtower roofs, blazing braziers & banners
          for (const sx of [-1, 1] as const) {
            const roof = new THREE.Mesh(unitPyramidGeo, pAccent ? pAccent.primary : terracottaMat);
            roof.scale.set(0.18, 0.18, 0.18);
            roof.position.set(sx * 0.32, 0.76, 0.06);
            group.add(roof);

            const brazier = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
            brazier.scale.setScalar(0.045);
            brazier.position.set(sx * 0.16, 0.5, 0.08);
            group.add(brazier);
          }
          const giltGate = new THREE.Mesh(unitBoxGeo, goldGiltMat);
          giltGate.scale.set(0.13, 0.17, 0.245);
          giltGate.position.set(0, 0.155, 0);
          group.add(giltGate);

          addBannerPole(group, -0.32, 0.84, 0.06, 0.28, bannerMat, true);
          addBannerPole(group, 0.32, 0.84, 0.06, 0.28, bannerMat, true);
        }
        break;
      }

      // 2) GREAT BRIDGE — Sweeping stone triple-arch viaduct bridge with lantern posts
      case "great_bridge": {
        // Massive stone bridge piers
        for (const px of [-0.42, -0.14, 0.14, 0.42]) {
          const pier = new THREE.Mesh(unitBoxGeo, weatheredStoneMat);
          pier.scale.set(0.11, stage >= 2 ? 0.34 : 0.2, 0.26);
          pier.position.set(px, 0.07 + (stage >= 2 ? 0.17 : 0.1), 0);
          group.add(pier);
        }

        if (stage === 1) {
          addScaffolding(group, 0.38, 0.36);
        }

        if (stage >= 2) {
          // Three graceful semicircular viaduct arches
          for (const ax of [-0.28, 0, 0.28]) {
            for (const sz of [-0.08, 0.08]) {
              const arch = new THREE.Mesh(archHalfRingGeo, warmStoneMat);
              arch.scale.set(0.92, 0.96, 1.0);
              arch.position.set(ax, 0.24, sz);
              group.add(arch);
            }
          }
        }

        if (stage >= 3) {
          // Paved stone roadway deck + carved stone parapets + central triumphal arch
          const deck = new THREE.Mesh(unitBoxGeo, marbleMat);
          deck.scale.set(1.04, 0.07, 0.28);
          deck.position.set(0, 0.42, 0);
          group.add(deck);

          for (const sz of [-0.125, 0.125]) {
            const parapet = new THREE.Mesh(unitBoxGeo, warmStoneMat);
            parapet.scale.set(1.02, 0.08, 0.032);
            parapet.position.set(0, 0.49, sz);
            group.add(parapet);
          }

          // Central toll arch columns
          for (const sz of [-0.11, 0.11]) {
            const pillar = new THREE.Mesh(unitBoxGeo, marbleMat);
            pillar.scale.set(0.09, 0.34, 0.07);
            pillar.position.set(0, 0.62, sz);
            group.add(pillar);
          }
          const lintel = new THREE.Mesh(unitBoxGeo, warmStoneMat);
          lintel.scale.set(0.14, 0.08, 0.31);
          lintel.position.set(0, 0.81, 0);
          group.add(lintel);
        }

        if (stage >= 4) {
          // Four brass bridge lantern posts + gilded crest + banners
          for (const lx of [-0.36, 0.36]) {
            for (const lz of [-0.125, 0.125]) {
              const post = new THREE.Mesh(unitCylGeo, brassMat);
              post.scale.set(0.014, 0.2, 0.014);
              post.position.set(lx, 0.61, lz);
              group.add(post);

              const lamp = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
              lamp.scale.setScalar(0.032);
              lamp.position.set(lx, 0.72, lz);
              group.add(lamp);
            }
          }

          const crest = new THREE.Mesh(unitConeGeo, goldGiltMat);
          crest.scale.set(0.11, 0.18, 0.11);
          crest.position.set(0, 0.94, 0);
          group.add(crest);

          addBannerPole(group, -0.14, 0.52, -0.125, 0.34, bannerMat);
          addBannerPole(group, 0.14, 0.52, 0.125, 0.34, bannerMat);
        }
        break;
      }

      // 3) GRAND MONUMENT — Stepped marble plaza + colonnade + gilded obelisk
      case "grand_monument": {
        const step1 = new THREE.Mesh(octCylGeo, marbleMat);
        step1.scale.set(0.45, 0.08, 0.45);
        step1.position.set(0, 0.11, 0);
        group.add(step1);

        const step2 = new THREE.Mesh(octCylGeo, marbleMat);
        step2.scale.set(0.35, 0.08, 0.35);
        step2.position.set(0, 0.19, 0);
        group.add(step2);

        const ped = new THREE.Mesh(unitBoxGeo, warmStoneMat);
        ped.scale.set(0.26, 0.2, 0.26);
        ped.position.set(0, 0.32, 0);
        group.add(ped);

        if (stage === 1) {
          addScaffolding(group, 0.32, 0.42);
        }

        if (stage >= 2) {
          // Semicircular classical colonnade of 6 fluted marble pillars
          for (let i = 0; i < 6; i += 1) {
            const a = Math.PI * 0.15 + (i / 5) * Math.PI * 0.7 + Math.PI;
            const col = new THREE.Mesh(unitCylGeo, marbleMat);
            col.scale.set(0.032, 0.36, 0.032);
            col.position.set(Math.cos(a) * 0.36, 0.33, Math.sin(a) * 0.36);
            group.add(col);
          }

          // Lower obelisk shaft
          const lowerShaft = new THREE.Mesh(unitBoxGeo, marbleMat);
          lowerShaft.scale.set(0.16, 0.36, 0.16);
          lowerShaft.position.set(0, 0.58, 0);
          group.add(lowerShaft);
        }

        if (stage >= 3) {
          // Curved entablature lintel crowning the colonnade at -Z
          const architrave = new THREE.Mesh(archHalfRingGeo, marbleMat);
          architrave.rotation.x = -Math.PI / 2;
          architrave.scale.set(2.4, 2.4, 1.3);
          architrave.position.set(0, 0.52, 0);
          group.add(architrave);

          // Soaring tapered upper square marble obelisk
          const upperShaft = new THREE.Mesh(unitBoxGeo, marbleMat);
          upperShaft.scale.set(0.125, 0.44, 0.125);
          upperShaft.position.set(0, 0.94, 0);
          group.add(upperShaft);
        }

        if (stage >= 4) {
          // Gleaming gilded bronze pyramidion cap & sunburst trophy finial
          const apex = new THREE.Mesh(unitPyramidGeo, goldGiltMat);
          apex.scale.set(0.092, 0.24, 0.092);
          apex.position.set(0, 1.28, 0);
          group.add(apex);

          const sunHalo = new THREE.Mesh(unitTorusGeo, goldGiltMat);
          sunHalo.scale.setScalar(0.11);
          sunHalo.position.set(0, 1.28, 0);
          group.add(sunHalo);

          for (const sx of [-0.26, 0.26]) {
            const brazier = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
            brazier.scale.setScalar(0.045);
            brazier.position.set(sx, 0.28, 0.24);
            group.add(brazier);
          }

          addBannerPole(group, -0.34, 0.14, 0.18, 0.42, bannerMat, true);
          addBannerPole(group, 0.34, 0.14, 0.18, 0.42, bannerMat, true);
        }
        break;
      }

      // 4) GRAND THEATER — Semicircular Greco-Roman amphitheater + columned proscenium
      case "grand_theater": {
        const orchestra = new THREE.Mesh(octCylGeo, marbleMat);
        orchestra.scale.set(0.42, 0.06, 0.42);
        orchestra.position.set(0, 0.1, 0);
        group.add(orchestra);

        if (stage === 1) {
          const baseTier = new THREE.Mesh(theaterTier3Geo, warmStoneMat);
          baseTier.position.set(0, 0.08, 0.05);
          group.add(baseTier);
          addScaffolding(group, 0.36, 0.36);
        }

        if (stage >= 2) {
          // Three true stepped concentric semicircular amphitheater seating tiers opening toward +Z stage
          const t1 = new THREE.Mesh(theaterTier1Geo, warmStoneMat);
          t1.position.set(0, 0.08, 0.05);
          group.add(t1);

          const t2 = new THREE.Mesh(theaterTier2Geo, marbleMat);
          t2.position.set(0, 0.08, 0.05);
          group.add(t2);

          const t3 = new THREE.Mesh(theaterTier3Geo, warmStoneMat);
          t3.position.set(0, 0.08, 0.05);
          group.add(t3);
        }

        if (stage >= 3) {
          // Raised stage platform + columned proscenium backdrop wall (scaenae frons)
          const stageDeck = new THREE.Mesh(unitBoxGeo, deckWoodMat);
          stageDeck.scale.set(0.66, 0.12, 0.2);
          stageDeck.position.set(0, 0.16, 0.14);
          group.add(stageDeck);

          const backdrop = new THREE.Mesh(unitBoxGeo, marbleMat);
          backdrop.scale.set(0.7, 0.42, 0.08);
          backdrop.position.set(0, 0.36, 0.25);
          group.add(backdrop);

          for (const cx of [-0.26, -0.09, 0.09, 0.26]) {
            const col = new THREE.Mesh(unitCylGeo, warmStoneMat);
            col.scale.set(0.028, 0.38, 0.028);
            col.position.set(cx, 0.36, 0.2);
            group.add(col);
          }

          const pediment = new THREE.Mesh(unitConeGeo, marbleMat);
          pediment.scale.set(0.42, 0.16, 0.12);
          pediment.rotation.y = Math.PI / 4;
          pediment.position.set(0, 0.65, 0.24);
          group.add(pediment);
        }

        if (stage >= 4) {
          // Draped velvet velarium stage canopy + gilded finials + footlights
          const canopy = new THREE.Mesh(unitBoxGeo, pAccent ? pAccent.primary : crimsonClothMat);
          canopy.scale.set(0.68, 0.032, 0.24);
          canopy.position.set(0, 0.58, 0.14);
          canopy.rotation.x = 0.22;
          group.add(canopy);

          const goldCrest = new THREE.Mesh(unitSphereGeo, goldGiltMat);
          goldCrest.scale.setScalar(0.052);
          goldCrest.position.set(0, 0.75, 0.24);
          group.add(goldCrest);

          for (const fx of [-0.2, 0, 0.2]) {
            const footlight = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
            footlight.scale.setScalar(0.028);
            footlight.position.set(fx, 0.24, 0.06);
            group.add(footlight);
          }

          addBannerPole(group, -0.34, 0.56, 0.25, 0.3, bannerMat);
          addBannerPole(group, 0.34, 0.56, 0.25, 0.3, bannerMat);
        }
        break;
      }

      // 5) GRAND CASTLE — Multi-tiered fairytale citadel with 4 spires & central keep
      case "grand_castle": {
        const moatBase = new THREE.Mesh(unitBoxGeo, weatheredStoneMat);
        moatBase.scale.set(0.64, 0.14, 0.64);
        moatBase.position.set(0, 0.13, 0);
        group.add(moatBase);

        if (stage === 1) {
          addScaffolding(group, 0.38, 0.42);
        }

        if (stage >= 2) {
          // Curtain walls + drawbridge gatehouse + lower central palace keep
          const keepBase = new THREE.Mesh(unitBoxGeo, marbleMat);
          keepBase.scale.set(0.42, 0.44, 0.42);
          keepBase.position.set(0, 0.38, 0);
          group.add(keepBase);

          const gatehouse = new THREE.Mesh(unitBoxGeo, warmStoneMat);
          gatehouse.scale.set(0.22, 0.26, 0.14);
          gatehouse.position.set(0, 0.28, 0.32);
          group.add(gatehouse);

          const drawbridge = new THREE.Mesh(unitBoxGeo, timberMat);
          drawbridge.scale.set(0.12, 0.03, 0.18);
          drawbridge.position.set(0, 0.12, 0.42);
          group.add(drawbridge);
        }

        if (stage >= 3) {
          // Four graceful corner fairytale turrets + upper keep story
          const upperKeep = new THREE.Mesh(unitBoxGeo, marbleMat);
          upperKeep.scale.set(0.28, 0.38, 0.28);
          upperKeep.position.set(0, 0.74, 0);
          group.add(upperKeep);

          for (const sx of [-1, 1] as const) {
            for (const sz of [-1, 1] as const) {
              const turret = new THREE.Mesh(unitCylGeo, warmStoneMat);
              turret.scale.set(0.088, 0.54, 0.088);
              turret.position.set(sx * 0.27, 0.44, sz * 0.27);
              group.add(turret);
            }
          }
        }

        if (stage >= 4) {
          // Steep conical spires on all 4 corner turrets + soaring gilded central spire + stained windows
          for (const sx of [-1, 1] as const) {
            for (const sz of [-1, 1] as const) {
              const spire = new THREE.Mesh(unitConeGeo, roofAccentMat);
              spire.scale.set(0.115, 0.28, 0.115);
              spire.position.set(sx * 0.27, 0.85, sz * 0.27);
              group.add(spire);

              const tip = new THREE.Mesh(unitSphereGeo, goldGiltMat);
              tip.scale.setScalar(0.02);
              tip.position.set(sx * 0.27, 1.0, sz * 0.27);
              group.add(tip);
            }
          }

          const mainSpire = new THREE.Mesh(unitConeGeo, roofAccentMat);
          mainSpire.scale.set(0.22, 0.42, 0.22);
          mainSpire.position.set(0, 1.12, 0);
          group.add(mainSpire);

          for (const face of [
            [0, 0.74, 0.145],
            [0, 0.74, -0.145],
            [0.145, 0.74, 0],
            [-0.145, 0.74, 0]
          ] as const) {
            const win = new THREE.Mesh(unitBoxGeo, lanternGlowMat);
            win.scale.set(face[0] === 0 ? 0.07 : 0.016, 0.12, face[2] === 0 ? 0.07 : 0.016);
            win.position.set(face[0], face[1], face[2]);
            group.add(win);
          }

          addBannerPole(group, 0, 1.32, 0, 0.26, bannerMat, true);
        }
        break;
      }

      // 6) LIGHTHOUSE — Striped marble & terracotta Pharos tower + rotating golden volumetric beam
      case "lighthouse": {
        // Heavy octagonal coastal limestone breakwater base
        const breakwater = new THREE.Mesh(octCylGeo, weatheredStoneMat);
        breakwater.scale.set(0.42, 0.22, 0.42);
        breakwater.position.set(0, 0.18, 0);
        group.add(breakwater);

        if (stage === 1) {
          addScaffolding(group, 0.34, 0.46);
        }

        if (stage >= 2) {
          // Striped marble & terracotta tapered tower tiers
          const band1 = new THREE.Mesh(octCylGeo, marbleMat);
          band1.scale.set(0.28, 0.22, 0.28);
          band1.position.set(0, 0.39, 0);
          group.add(band1);

          const band2 = new THREE.Mesh(octCylGeo, terracottaMat);
          band2.scale.set(0.24, 0.22, 0.24);
          band2.position.set(0, 0.61, 0);
          group.add(band2);

          const band3 = new THREE.Mesh(octCylGeo, marbleMat);
          band3.scale.set(0.2, 0.22, 0.2);
          band3.position.set(0, 0.83, 0);
          group.add(band3);
        }

        if (stage >= 3) {
          // Watch gallery balcony + glowing glass-and-brass lantern room
          const gallery = new THREE.Mesh(octCylGeo, warmStoneMat);
          gallery.scale.set(0.27, 0.06, 0.27);
          gallery.position.set(0, 0.96, 0);
          group.add(gallery);

          const glassCore = new THREE.Mesh(unitCylGeo, lanternGlowMat);
          glassCore.scale.set(0.145, 0.24, 0.145);
          glassCore.position.set(0, 1.11, 0);
          group.add(glassCore);

          for (let i = 0; i < 6; i += 1) {
            const a = (i / 6) * Math.PI * 2;
            const mullion = new THREE.Mesh(unitCylGeo, brassMat);
            mullion.scale.set(0.012, 0.25, 0.012);
            mullion.position.set(Math.cos(a) * 0.16, 1.11, Math.sin(a) * 0.16);
            group.add(mullion);
          }
        }

        if (stage >= 4) {
          // Domed copper-patina Pharos cupola + golden finial + rotating volumetric light-beam cone
          const cupola = new THREE.Mesh(halfDomeGeo, copperPatinaMat);
          cupola.scale.set(0.21, 0.18, 0.21);
          cupola.position.set(0, 1.23, 0);
          group.add(cupola);

          const finial = new THREE.Mesh(unitConeGeo, goldGiltMat);
          finial.scale.set(0.055, 0.16, 0.055);
          finial.position.set(0, 1.46, 0);
          group.add(finial);

          // Twin opposing warm golden volumetric light beams tagged for continuous rotation!
          const beamPivot = new THREE.Group();
          beamPivot.name = "lighthouse-beam-pivot";
          beamPivot.position.set(0, 1.12, 0);
          beamPivot.userData.animateRotateY = 0.85;
          beamPivot.userData.animRole = "lighthouse_beam";

          const beamA = new THREE.Mesh(lightBeamConeGeo, lightBeamMat);
          beamA.position.set(0.12, 0, 0);
          beamPivot.add(beamA);

          const beamB = new THREE.Mesh(lightBeamConeGeo, lightBeamMat);
          beamB.rotation.y = Math.PI;
          beamB.position.set(-0.12, 0, 0);
          beamPivot.add(beamB);

          group.add(beamPivot);

          if (pAccent) {
            addBannerPole(group, 0.34, 0.28, 0.18, 0.34, pAccent.banner);
          }
        }
        break;
      }

      // 7) GREAT LIBRARY — Domed classical rotunda + pillared marble portico + patina dome
      case "great_library": {
        // Broad stepped marble stylobate platform
        const stylobate = new THREE.Mesh(unitBoxGeo, marbleMat);
        stylobate.scale.set(0.76, 0.12, 0.72);
        stylobate.position.set(0, 0.12, 0);
        group.add(stylobate);

        if (stage === 1) {
          const drumBase = new THREE.Mesh(unitCylGeo, warmStoneMat);
          drumBase.scale.set(0.32, 0.16, 0.32);
          drumBase.position.set(0, 0.26, -0.04);
          group.add(drumBase);
          addScaffolding(group, 0.38, 0.42);
        }

        if (stage >= 2) {
          // Classical circular marble rotunda drum + 4-column grand front portico
          const rotunda = new THREE.Mesh(unitCylGeo, marbleMat);
          rotunda.scale.set(0.33, 0.44, 0.33);
          rotunda.position.set(0, 0.4, -0.04);
          group.add(rotunda);

          for (const px of [-0.21, -0.07, 0.07, 0.21]) {
            const col = new THREE.Mesh(unitCylGeo, marbleMat);
            col.scale.set(0.028, 0.38, 0.028);
            col.position.set(px, 0.37, 0.29);
            group.add(col);
          }
        }

        if (stage >= 3) {
          // Sculpted portico pediment + upper colonnaded drum gallery
          const porticoRoof = new THREE.Mesh(unitBoxGeo, warmStoneMat);
          porticoRoof.scale.set(0.54, 0.06, 0.2);
          porticoRoof.position.set(0, 0.58, 0.24);
          group.add(porticoRoof);

          const pediment = new THREE.Mesh(unitConeGeo, marbleMat);
          pediment.scale.set(0.36, 0.14, 0.16);
          pediment.rotation.y = Math.PI / 4;
          pediment.position.set(0, 0.68, 0.24);
          group.add(pediment);

          const upperDrum = new THREE.Mesh(unitCylGeo, warmStoneMat);
          upperDrum.scale.set(0.28, 0.14, 0.28);
          upperDrum.position.set(0, 0.68, -0.04);
          group.add(upperDrum);
        }

        if (stage >= 4) {
          // Sweeping turquoise copper-patina hemispherical dome + gilded ribs & sun finial
          const dome = new THREE.Mesh(halfDomeGeo, copperPatinaMat);
          dome.scale.set(0.32, 0.34, 0.32);
          dome.position.set(0, 0.74, -0.04);
          group.add(dome);

          const oculus = new THREE.Mesh(unitCylGeo, goldGiltMat);
          oculus.scale.set(0.075, 0.1, 0.075);
          oculus.position.set(0, 1.09, -0.04);
          group.add(oculus);

          const sunOrb = new THREE.Mesh(unitSphereGeo, goldGiltMat);
          sunOrb.scale.setScalar(0.052);
          sunOrb.position.set(0, 1.2, -0.04);
          group.add(sunOrb);

          // Warm scholarly lantern glow pouring from the portico entrance & drum windows
          const portalGlow = new THREE.Mesh(unitBoxGeo, lanternGlowMat);
          portalGlow.scale.set(0.14, 0.22, 0.04);
          portalGlow.position.set(0, 0.3, 0.27);
          group.add(portalGlow);

          addBannerPole(group, -0.34, 0.18, 0.32, 0.44, bannerMat, true);
          addBannerPole(group, 0.34, 0.18, 0.32, 0.44, bannerMat, true);
        }
        break;
      }
    }

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 7. CLOTH VILLAGE — Two thatched huts + purple/gold cloth bolts + signpost
  // =========================================================================
  const createClothVillage = (site: ClothVillageSite): THREE.Group => {
    const group = new THREE.Group();
    group.name = `world-cloth-village-${site.id}`;

    // Sandy woven village clearing base
    const clearing = new THREE.Mesh(octCylGeo, warmStoneMat);
    clearing.scale.set(0.48, 0.06, 0.48);
    clearing.position.set(0, 0.01, 0);
    group.add(clearing);

    // Two cozy thatched-roof artisan timber huts
    const huts: Array<{ x: number; z: number; scale: number; rotY: number }> = [
      { x: -0.19, z: -0.12, scale: 1.0, rotY: 0.4 },
      { x: 0.18, z: -0.16, scale: 0.84, rotY: -0.5 }
    ];
    for (const h of huts) {
      const hutBody = new THREE.Mesh(unitCylGeo, clayPlasterMat);
      hutBody.scale.set(0.14 * h.scale, 0.18 * h.scale, 0.14 * h.scale);
      hutBody.position.set(h.x, 0.12 * h.scale, h.z);
      group.add(hutBody);

      const hutRoof = new THREE.Mesh(unitConeGeo, thatchMat);
      hutRoof.scale.set(0.19 * h.scale, 0.2 * h.scale, 0.19 * h.scale);
      hutRoof.position.set(h.x, 0.28 * h.scale, h.z);
      group.add(hutRoof);

      const doorway = new THREE.Mesh(unitBoxGeo, lanternGlowMat);
      doorway.scale.set(0.055 * h.scale, 0.095 * h.scale, 0.03);
      doorway.position.set(
        h.x + Math.sin(h.rotY) * 0.13 * h.scale,
        0.09 * h.scale,
        h.z + Math.cos(h.rotY) * 0.13 * h.scale
      );
      doorway.rotation.y = h.rotY;
      group.add(doorway);
    }

    // Market awning sheltering rolled purple & gold woven cloth bolts
    const awningZ = 0.16;
    const awningX = -0.06;
    for (const sx of [-0.14, 0.14]) {
      for (const sz of [-0.08, 0.08]) {
        const pole = new THREE.Mesh(unitCylGeo, timberMat);
        pole.scale.set(0.013, 0.24, 0.013);
        pole.position.set(awningX + sx, 0.15, awningZ + sz);
        group.add(pole);
      }
    }
    const canopy = new THREE.Mesh(unitBoxGeo, awningCreamMat);
    canopy.scale.set(0.32, 0.02, 0.21);
    canopy.position.set(awningX, 0.27, awningZ);
    canopy.rotation.x = 0.14;
    group.add(canopy);

    const canopyStripe = new THREE.Mesh(unitBoxGeo, clothVioletMat);
    canopyStripe.scale.set(0.12, 0.024, 0.214);
    canopyStripe.position.set(awningX, 0.272, awningZ);
    canopyStripe.rotation.x = 0.14;
    group.add(canopyStripe);

    // Rolled purple/gold cloth bolts stacked neatly under the awning
    const visibleBolts = Math.max(0, Math.min(5, site.clothSupply));
    const boltCoords: Array<[number, number, number]> = [
      [-0.07, 0.08, 0],
      [0, 0.08, 0],
      [0.07, 0.08, 0],
      [-0.035, 0.135, 0],
      [0.035, 0.135, 0]
    ];
    for (let i = 0; i < visibleBolts; i += 1) {
      const coord = boltCoords[i];
      if (!coord) continue;
      const bolt = new THREE.Mesh(unitCylGeo, i % 2 === 0 ? clothVioletMat : clothGoldMat);
      bolt.scale.set(0.032, 0.13, 0.032);
      bolt.rotation.x = Math.PI / 2;
      bolt.position.set(awningX + coord[0], coord[1], awningZ + coord[2]);
      group.add(bolt);
    }

    // Crisp vertical wooden signpost displaying numberToken + remaining clothSupply pips
    const signX = 0.26;
    const signZ = 0.16;
    const signPost = new THREE.Mesh(unitCylGeo, darkTimberMat);
    signPost.scale.set(0.02, 0.44, 0.02);
    signPost.position.set(signX, 0.24, signZ);
    group.add(signPost);

    const signMat = getClothSignMat(
      site.numberToken,
      site.clothSupply,
      site.initialClothSupply
    );
    const signBoard = new THREE.Mesh(unitBoxGeo, darkTimberMat);
    signBoard.scale.set(0.28, 0.28, 0.032);
    signBoard.position.set(signX, 0.46, signZ);
    group.add(signBoard);

    const signFront = new THREE.Mesh(signPlaneGeo, signMat);
    signFront.position.set(signX, 0.46, signZ + 0.018);
    group.add(signFront);

    const signBack = new THREE.Mesh(signPlaneGeo, signMat);
    signBack.position.set(signX, 0.46, signZ - 0.018);
    signBack.rotation.y = Math.PI;
    group.add(signBack);

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 8. PIRATE FORTRESS — 3 collapsible skull watchtowers or liberated garrison
  // =========================================================================
  const createPirateFortress = (site: PirateFortressSite): THREE.Group => {
    const group = new THREE.Group();
    group.name = `world-pirate-fortress-${site.id}`;

    const accentColor: PlayerColor = site.fortressColor ?? site.color ?? "red";
    const pAccent = getPlayerAccentMats(accentColor);

    // Jagged dark basalt rocky citadel outcrop
    const reef = new THREE.Mesh(unitDodecaGeo, basaltMat);
    reef.scale.set(0.56, 0.18, 0.56);
    reef.position.set(0, 0.03, 0);
    group.add(reef);

    if (site.captured) {
      // Liberated bright limestone garrison with conquering player's banner!
      const ownerColor: PlayerColor = site.color ?? accentColor;
      const ownerAccent = getPlayerAccentMats(ownerColor);

      const keep = new THREE.Mesh(unitBoxGeo, marbleMat);
      keep.scale.set(0.46, 0.36, 0.46);
      keep.position.set(0, 0.28, 0);
      group.add(keep);

      const roof = new THREE.Mesh(unitPyramidGeo, ownerAccent.primary);
      roof.scale.set(0.36, 0.26, 0.36);
      roof.position.set(0, 0.58, 0);
      group.add(roof);

      const bellCupola = new THREE.Mesh(unitCylGeo, goldGiltMat);
      bellCupola.scale.set(0.06, 0.1, 0.06);
      bellCupola.position.set(0, 0.72, 0);
      group.add(bellCupola);

      const win = new THREE.Mesh(unitBoxGeo, lanternGlowMat);
      win.scale.set(0.11, 0.12, 0.48);
      win.position.set(0, 0.3, 0);
      group.add(win);

      addBannerPole(group, 0, 0.76, 0, 0.36, ownerAccent.banner, true);

      enableShadows(group);
      return group;
    }

    // Active Dark Pirate Citadel with central iron vault + 3 collapsible watchtowers
    const lairs = Math.max(0, Math.min(3, site.pirateLairCount));

    const vault = new THREE.Mesh(octCylGeo, basaltMat);
    vault.scale.set(0.28, 0.28, 0.28);
    vault.position.set(0, 0.22, 0);
    group.add(vault);

    // Colored fortress ownership band matching site.fortressColor
    const trimBand = new THREE.Mesh(octCylGeo, pAccent.primary);
    trimBand.scale.set(0.305, 0.055, 0.305);
    trimBand.position.set(0, 0.28, 0);
    group.add(trimBand);

    const ironGate = new THREE.Mesh(unitBoxGeo, ironMat);
    ironGate.scale.set(0.14, 0.16, 0.08);
    ironGate.position.set(0, 0.18, 0.27);
    group.add(ironGate);

    // 3 watchtower positions in an equilateral triangle (3 -> 2 -> 1 intact, rest ruined rubble!)
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      const tx = Math.cos(a) * 0.32;
      const tz = Math.sin(a) * 0.32;

      if (i < lairs) {
        // Intact looming pirate watchtower with skull flag & glowing brazier
        const tower = new THREE.Mesh(octCylGeo, basaltMat);
        tower.scale.set(0.12, 0.52, 0.12);
        tower.position.set(tx, 0.34, tz);
        group.add(tower);

        const collar = new THREE.Mesh(octCylGeo, pAccent.primary);
        collar.scale.set(0.14, 0.045, 0.14);
        collar.position.set(tx, 0.59, tz);
        group.add(collar);

        const brazier = new THREE.Mesh(unitSphereGeo, lanternGlowMat);
        brazier.scale.setScalar(0.042);
        brazier.position.set(tx, 0.65, tz);
        group.add(brazier);

        const pole = new THREE.Mesh(unitCylGeo, ironMat);
        pole.scale.set(0.012, 0.28, 0.012);
        pole.position.set(tx, 0.74, tz);
        group.add(pole);

        const skullFlag = new THREE.Mesh(skullFlagGeo, pirateSailMat);
        skullFlag.scale.setScalar(0.68);
        skullFlag.position.set(tx + 0.1, 0.82, tz);
        skullFlag.userData.animateFlutter = true;
        group.add(skullFlag);
      } else {
        // Destroyed lair: shattered stone stump & rubble debris
        const stump = new THREE.Mesh(octCylGeo, weatheredStoneMat);
        stump.scale.set(0.11, 0.14, 0.11);
        stump.position.set(tx, 0.15, tz);
        group.add(stump);

        for (let r = 0; r < 3; r += 1) {
          const rock = new THREE.Mesh(unitDodecaGeo, basaltMat);
          rock.scale.setScalar(0.045 + r * 0.01);
          rock.position.set(tx + (r - 1) * 0.07, 0.11, tz + ((r % 2) - 0.5) * 0.08);
          group.add(rock);
        }
      }
    }

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 9. LANDING BEACON — Coastal beachhead stakes + pennant + compass ring
  // =========================================================================
  const createLandingBeacon = (site: LandingSite): THREE.Group => {
    const group = new THREE.Group();
    group.name = `world-landing-beacon-${site.id}`;

    const color: PlayerColor = site.beachheadColor ?? site.color ?? "white";
    const pAccent = getPlayerAccentMats(color);

    const compassRing = new THREE.Mesh(flatRingGeo, beaconGlowRingMat);
    compassRing.scale.setScalar(0.32);
    compassRing.position.set(0, 0.025, 0);
    compassRing.userData.animatePulse = true;
    group.add(compassRing);

    const innerRing = new THREE.Mesh(flatRingGeo, pAccent.primary);
    innerRing.scale.setScalar(0.22);
    innerRing.position.set(0, 0.032, 0);
    group.add(innerRing);

    // Timber beachhead pallet & supply crate
    const pallet = new THREE.Mesh(unitBoxGeo, deckWoodMat);
    pallet.scale.set(0.22, 0.036, 0.22);
    pallet.position.set(0, 0.025, 0);
    group.add(pallet);

    const crate = new THREE.Mesh(unitBoxGeo, timberMat);
    crate.scale.set(0.11, 0.09, 0.11);
    crate.position.set(-0.04, 0.085, 0.03);
    crate.rotation.y = 0.35;
    group.add(crate);

    // Cluster of coastal jetty stakes
    for (const [sx, sz, h] of [
      [-0.14, -0.1, 0.22],
      [0.14, -0.08, 0.18],
      [0.1, 0.12, 0.2]
    ] as const) {
      const stake = new THREE.Mesh(unitCylGeo, darkTimberMat);
      stake.scale.set(0.022, h, 0.022);
      stake.position.set(sx, h * 0.5, sz);
      group.add(stake);
    }

    // Tall angled beachhead flagpole flying vivid player-colored pennant
    addBannerPole(group, 0.05, 0.04, -0.04, 0.54, pAccent.banner, true);

    enableShadows(group);
    return group;
  };

  // =========================================================================
  // 10. SCENARIO MARKERS — Forgotten Tribe, Island Rewards, Wonder Blocks
  // =========================================================================
  const createScenarioMarker = (
    marker: ScenarioMarkerView,
    board: BoardView,
    origin: BoardOrigin
  ): THREE.Group => {
    const group = new THREE.Group();
    group.name = `world-marker-${marker.type}-${marker.id}`;

    const vertexById = new Map<string, VertexView>();
    for (const v of board.vertices) {
      vertexById.set(v.id, v);
    }
    const tileById = new Map<string, TileView>();
    for (const t of board.tiles) {
      tileById.set(t.id, t);
    }

    if (
      marker.type === "forgotten_tribe_vp" ||
      marker.type === "forgotten_tribe_development" ||
      marker.type === "forgotten_tribe_port"
    ) {
      const edge = board.edges.find((e) => e.id === marker.edgeId);
      if (!edge) {
        return group;
      }
      const vA = vertexById.get(edge.vertexIds[0]);
      const vB = vertexById.get(edge.vertexIds[1]);
      if (!vA || !vB) {
        return group;
      }

      const pA = boardToWorld(vA.x, vA.y, origin);
      const pB = boardToWorld(vB.x, vB.y, origin);
      const midX = (pA.x + pB.x) * 0.5;
      const midZ = (pA.z + pB.z) * 0.5;
      const allSea = edge.tileIds.every((tid) => isSeaTile(tileById.get(tid)));
      const yPos = allSea ? WATER_LEVEL_Y + 0.03 : LAND_SURFACE_Y;
      group.position.set(midX, yPos, midZ);

      const isClaimed = Boolean(marker.claimedByPlayerId);

      if (marker.type === "forgotten_tribe_vp") {
        // Ancient golden sun-idol stone ruin stele
        const baseRock = new THREE.Mesh(unitDodecaGeo, mossyRockMat);
        baseRock.scale.set(0.24, 0.12, 0.24);
        baseRock.position.set(0, 0.04, 0);
        group.add(baseRock);

        const stele = new THREE.Mesh(unitBoxGeo, weatheredStoneMat);
        stele.scale.set(0.18, 0.38, 0.09);
        stele.position.set(0, 0.26, 0);
        group.add(stele);

        if (!isClaimed) {
          const sunDisc = new THREE.Mesh(unitCylGeo, goldGiltMat);
          sunDisc.scale.set(0.13, 0.035, 0.13);
          sunDisc.rotation.x = Math.PI / 2;
          sunDisc.position.set(0, 0.52, 0);
          group.add(sunDisc);

          const halo = new THREE.Mesh(unitTorusGeo, goldGiltMat);
          halo.scale.setScalar(0.15);
          halo.position.set(0, 0.52, 0);
          group.add(halo);
        }
      } else if (marker.type === "forgotten_tribe_development") {
        // Weathered rune obelisk with glowing carved scroll emblem
        const slab = new THREE.Mesh(octCylGeo, weatheredStoneMat);
        slab.scale.set(0.22, 0.08, 0.22);
        slab.position.set(0, 0.04, 0);
        group.add(slab);

        const obelisk = new THREE.Mesh(unitBoxGeo, basaltMat);
        obelisk.scale.set(0.14, 0.44, 0.14);
        obelisk.position.set(0, 0.28, 0);
        group.add(obelisk);

        const cap = new THREE.Mesh(unitConeGeo, basaltMat);
        cap.scale.set(0.11, 0.12, 0.11);
        cap.rotation.y = Math.PI / 4;
        cap.position.set(0, 0.56, 0);
        group.add(cap);

        if (!isClaimed) {
          const scrollGlow = new THREE.Mesh(unitBoxGeo, arcaneGlowMat);
          scrollGlow.scale.set(0.085, 0.22, 0.16);
          scrollGlow.position.set(0, 0.3, 0);
          group.add(scrollGlow);
        }
      } else {
        // forgotten_tribe_port: floating crate & tethered harbor buoy painted with marker.portType
        group.userData.animateBob = true;
        const foam = new THREE.Mesh(flatRingGeo, foamRingMat);
        foam.scale.setScalar(0.32);
        foam.position.set(0, 0.01, 0);
        group.add(foam);

        const crate = new THREE.Mesh(unitBoxGeo, timberMat);
        crate.scale.set(0.18, 0.14, 0.18);
        crate.position.set(-0.12, 0.06, 0);
        crate.rotation.y = 0.4;
        group.add(crate);

        if (!isClaimed) {
          const buoy = new THREE.Mesh(octCylGeo, brassMat);
          buoy.scale.set(0.2, 0.08, 0.2);
          buoy.position.set(0.12, 0.05, 0);
          group.add(buoy);

          const discPivot = new THREE.Group();
          discPivot.position.set(0.12, 0.2, 0);
          discPivot.rotation.x = -0.65;

          const backing = new THREE.Mesh(unitCylGeo, brassMat);
          backing.scale.set(0.2, 0.03, 0.2);
          backing.rotation.x = Math.PI / 2;
          discPivot.add(backing);

          const face = new THREE.Mesh(flatDiscGeo, getPortEmblemMat(marker.portType));
          face.scale.setScalar(0.185);
          face.position.set(0, 0, 0.018);
          discPivot.add(face);

          group.add(discPivot);
        }
      }

      if (isClaimed) {
        group.scale.setScalar(0.68);
      }

      enableShadows(group);
      return group;
    }

    if (marker.type === "island_reward") {
      const vertex = vertexById.get(marker.vertexId);
      if (!vertex) {
        return group;
      }
      const pt = boardToWorld(vertex.x, vertex.y, origin);
      group.position.set(pt.x, BUILDING_BASE_Y, pt.z);

      // Stone cairn pedestal topped with gilded laurel-wreath (+1 / +2 VP) medallion
      const cairn = new THREE.Mesh(octCylGeo, weatheredStoneMat);
      cairn.scale.set(0.2, 0.16, 0.2);
      cairn.position.set(0, 0.06, 0);
      group.add(cairn);

      const medallionPivot = new THREE.Group();
      medallionPivot.position.set(0, 0.34, 0);
      medallionPivot.rotation.x = -0.45;
      medallionPivot.userData.animateRotateY = 0.45;

      const rim = new THREE.Mesh(unitCylGeo, goldGiltMat);
      rim.scale.set(0.2, 0.04, 0.2);
      rim.rotation.x = Math.PI / 2;
      medallionPivot.add(rim);

      const faceMat = getRewardMedallionMat(marker.rewardPoints);
      const front = new THREE.Mesh(flatDiscGeo, faceMat);
      front.scale.setScalar(0.18);
      front.position.set(0, 0, 0.023);
      medallionPivot.add(front);

      const back = new THREE.Mesh(flatDiscGeo, faceMat);
      back.scale.setScalar(0.18);
      back.position.set(0, 0, -0.023);
      back.rotation.y = Math.PI;
      medallionPivot.add(back);

      group.add(medallionPivot);

      enableShadows(group);
      return group;
    }

    // wonder_block: "!" buildable star pillar OR "x" crossed timber stakes
    const vertex = vertexById.get(marker.vertexId);
    if (!vertex) {
      return group;
    }
    const pt = boardToWorld(vertex.x, vertex.y, origin);
    group.position.set(pt.x, BUILDING_BASE_Y, pt.z);

    const base = new THREE.Mesh(octCylGeo, warmStoneMat);
    base.scale.set(0.21, 0.08, 0.21);
    base.position.set(0, 0.03, 0);
    group.add(base);

    if (marker.marker === "!") {
      const pillar = new THREE.Mesh(unitCylGeo, marbleMat);
      pillar.scale.set(0.085, 0.28, 0.085);
      pillar.position.set(0, 0.2, 0);
      group.add(pillar);

      const star = new THREE.Mesh(unitDodecaGeo, goldGiltMat);
      star.scale.setScalar(0.115);
      star.position.set(0, 0.44, 0);
      star.userData.animateRotateY = 0.7;
      group.add(star);

      const ring = new THREE.Mesh(flatRingGeo, beaconGlowRingMat);
      ring.scale.setScalar(0.28);
      ring.position.set(0, 0.03, 0);
      ring.userData.animatePulse = true;
      group.add(ring);
    } else {
      // Crossed weathered timber stakes with crimson-brass X plaque
      for (const tilt of [-0.62, 0.62]) {
        const stake = new THREE.Mesh(unitBoxGeo, darkTimberMat);
        stake.scale.set(0.052, 0.4, 0.052);
        stake.position.set(0, 0.22, 0);
        stake.rotation.z = tilt;
        group.add(stake);
      }

      const binding = new THREE.Mesh(unitSphereGeo, crimsonClothMat);
      binding.scale.setScalar(0.058);
      binding.position.set(0, 0.22, 0);
      group.add(binding);
    }

    enableShadows(group);
    return group;
  };

  const dispose = (): void => {
    for (const geo of trackedGeometries) {
      geo.dispose();
    }
    trackedGeometries.length = 0;

    for (const mat of trackedMaterials) {
      mat.dispose();
    }
    trackedMaterials.length = 0;

    for (const tex of trackedTextures) {
      tex.dispose();
    }
    trackedTextures.length = 0;

    playerAccentCache.clear();
    portEmblemCache.clear();
    clothSignCache.clear();
    rewardMedallionCache.clear();
    batchPool.dispose();
  };

  const bakeEntity = (g: THREE.Group, tagStatic = false): THREE.Group => {
    const worldPos = g.position.clone();
    const worldRot = g.rotation.clone();
    const worldScale = g.scale.clone();
    g.position.set(0, 0, 0);
    g.rotation.set(0, 0, 0);
    g.scale.set(1, 1, 1);
    bakeStaticSubtree(g, batchPool, {
      freezeMatrices: true,
      tagBatchableStatic: tagStatic
    });
    g.position.copy(worldPos);
    g.rotation.copy(worldRot);
    g.scale.copy(worldScale);
    return g;
  };

  return {
    createRobber(): THREE.Group {
      return bakeEntity(createRobber());
    },
    createPirateShip(): THREE.Group {
      return bakeEntity(createPirateShip());
    },
    createPirateBlockadeRing(): THREE.Group {
      return bakeEntity(createPirateBlockadeRing());
    },
    createPirateCoveMarker(): THREE.Group {
      return bakeEntity(createPirateCoveMarker());
    },
    createHarbor(port, board, origin): THREE.Group {
      return bakeEntity(createHarbor(port, board, origin), true);
    },
    createWonder(site): THREE.Group {
      return bakeEntity(createWonder(site), true);
    },
    createClothVillage(site): THREE.Group {
      return bakeEntity(createClothVillage(site), true);
    },
    createPirateFortress(site): THREE.Group {
      return bakeEntity(createPirateFortress(site), true);
    },
    createLandingBeacon(site): THREE.Group {
      return bakeEntity(createLandingBeacon(site), true);
    },
    createScenarioMarker(marker, board, origin): THREE.Group {
      return bakeEntity(createScenarioMarker(marker, board, origin), true);
    },
    dispose
  };
}
