import * as THREE from "three";
import {
  HEX_RADIUS,
  TOKEN_BASE_Y,
  WATER_LEVEL_Y,
  type BoardOrigin
} from "../artSpec";
import { WADA, wadaRgba } from "../../theme/wadaPalette";
import {
  bakeStaticSubtree,
  cloneBakedTemplate,
  createBatchMaterialPool,
  type BatchMaterialPool
} from "../core/geometryBatcher";

const PIP_COUNTS: Record<number, number> = {
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  8: 5,
  9: 4,
  10: 3,
  11: 2,
  12: 1
};

const ATLAS_TOKEN_VALUES: readonly number[] = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
const ATLAS_COLS = 4;
const ATLAS_ROWS = 3;
const ATLAS_CELL_SIZE = 256;

function paintTokenCell(
  ctx: CanvasRenderingContext2D,
  value: number,
  offsetX: number,
  offsetY: number,
  size: number
): void {
  ctx.save();
  ctx.translate(offsetX, offsetY);

  // Fill cell background with edge wood tone to prevent any mip/bilinear seam bleed
  ctx.fillStyle = WADA.isabellaColor.hex;
  ctx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  const isHot = value === 6 || value === 8;

  // Warm carved washi-ivory wooden disc background (Sanzo Wada Sulpher Yellow -> Ivory Buff -> Isabella)
  const bgGrad = ctx.createRadialGradient(cx - 16, cy - 18, 14, cx, cy, size * 0.5);
  bgGrad.addColorStop(0, WADA.sulpherYellow.hex);
  bgGrad.addColorStop(0.68, WADA.ivoryBuff.hex);
  bgGrad.addColorStop(1, WADA.isabellaColor.hex);
  ctx.fillStyle = bgGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
  ctx.fill();

  // Subtle lathe-turned wood concentric micro-rings
  ctx.strokeStyle = wadaRgba(WADA.paleRawUmber, 0.16);
  ctx.lineWidth = 2;
  for (const r of [size * 0.43, size * 0.39]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Crisp ornamental inner ring
  ctx.strokeStyle = isHot
    ? wadaRgba(WADA.carmineRed, 0.38)
    : wadaRgba(WADA.vandykeBrown, 0.28);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.415, 0, Math.PI * 2);
  ctx.stroke();

  // Bold classic serif numeral (Carmine Red for 6/8, Sumi Black for others)
  const inkColor = isHot ? WADA.carmineRed.hex : WADA.sumiBlack.hex;
  ctx.fillStyle = inkColor;
  ctx.font = `900 ${value >= 10 ? 114 : 128}px Georgia, "Palatino Linotype", "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(value), cx, cy - 16);

  // Exact official Catan probability pips directly beneath the numeral
  const pipCount = PIP_COUNTS[value] ?? 0;
  if (pipCount > 0) {
    const pipRadius = 8.4;
    const spacing = 23;
    const totalWidth = (pipCount - 1) * spacing;
    const startX = cx - totalWidth * 0.5;
    const pipY = cy + 64;

    for (let i = 0; i < pipCount; i += 1) {
      ctx.beginPath();
      ctx.arc(startX + i * spacing, pipY, pipRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function createTokenAtlasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_COLS * ATLAS_CELL_SIZE;
  canvas.height = ATLAS_ROWS * ATLAS_CELL_SIZE;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = WADA.isabellaColor.hex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ATLAS_TOKEN_VALUES.forEach((val, idx) => {
      const col = idx % ATLAS_COLS;
      const row = Math.floor(idx / ATLAS_COLS);
      paintTokenCell(ctx, val, col * ATLAS_CELL_SIZE, row * ATLAS_CELL_SIZE, ATLAS_CELL_SIZE);
    });
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createTokenCapGeometryForAtlasIndex(cellIndex: number): THREE.CircleGeometry {
  const col = cellIndex % ATLAS_COLS;
  const row = Math.floor(cellIndex / ATLAS_COLS);
  const geo = new THREE.CircleGeometry(0.422, 32);
  geo.rotateX(-Math.PI / 2);

  const uvAttr = geo.getAttribute("uv");
  if (uvAttr instanceof THREE.BufferAttribute) {
    for (let i = 0; i < uvAttr.count; i += 1) {
      const u0 = uvAttr.getX(i);
      const v0 = uvAttr.getY(i);
      const uScaled = 0.5 + (u0 - 0.5) * 0.95;
      const vScaled = 0.5 + (v0 - 0.5) * 0.95;
      const u = (col + uScaled) / ATLAS_COLS;
      const v = (ATLAS_ROWS - 1 - row + vScaled) / ATLAS_ROWS;
      uvAttr.setXY(i, u, v);
    }
    uvAttr.needsUpdate = true;
  }

  return geo;
}

function createSingleTokenFallbackTexture(value: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_CELL_SIZE;
  canvas.height = ATLAS_CELL_SIZE;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    paintTokenCell(ctx, value, 0, 0, ATLAS_CELL_SIZE);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createCompassDialTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Deep maritime Wada indigo-slate cartographic dial
    const bgGrad = ctx.createRadialGradient(cx, cy, 18, cx, cy, size * 0.5);
    bgGrad.addColorStop(0, WADA.vandarPoelsBlue.hex);
    bgGrad.addColorStop(0.65, WADA.darkTyrianBlue.hex);
    bgGrad.addColorStop(1, WADA.deepIndigo.hex);
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
    ctx.fill();

    // Engraved golden degree rings
    ctx.strokeStyle = wadaRgba(WADA.yellowOcher, 0.78);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.44, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = wadaRgba(WADA.yellowOcher, 0.38);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.35, 0, Math.PI * 2);
    ctx.stroke();

    // 32 nautical compass ticks
    for (let i = 0; i < 32; i += 1) {
      const a = (i / 32) * Math.PI * 2;
      const major = i % 8 === 0;
      const mid = i % 4 === 0;
      const rOuter = size * 0.44;
      const rInner = major ? size * 0.36 : mid ? size * 0.39 : size * 0.41;
      ctx.strokeStyle = major ? WADA.naplesYellow.hex : wadaRgba(WADA.yellowOcher, 0.58);
      ctx.lineWidth = major ? 4 : mid ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rInner, cy + Math.sin(a) * rInner);
      ctx.lineTo(cx + Math.cos(a) * rOuter, cy + Math.sin(a) * rOuter);
      ctx.stroke();
    }

    // Crisp cardinal letters N / E / S / W
    ctx.font = `700 44px Georgia, "Times New Roman", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const cardinals: ReadonlyArray<readonly [string, number, number, string]> = [
      ["N", cx, cy - size * 0.275, WADA.naplesYellow.hex],
      ["S", cx, cy + size * 0.275, WADA.ivoryBuff.hex],
      ["E", cx + size * 0.275, cy, WADA.ivoryBuff.hex],
      ["W", cx - size * 0.275, cy, WADA.ivoryBuff.hex]
    ];
    for (const [label, x, y, color] of cardinals) {
      ctx.fillStyle = color;
      ctx.fillText(label, x, y);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export interface TokenHandle {
  readonly value: number;
  readonly group: THREE.Group;
  isHighlighted(): boolean;
  setHighlighted(active: boolean): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

export class TokenAndFrameFactory {
  private readonly batchPool: BatchMaterialPool;
  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];
  private readonly sharedTextures: THREE.Texture[] = [];

  private readonly pulseRingGeo: THREE.TorusGeometry;
  private readonly defaultCapGeo: THREE.CircleGeometry;
  private readonly sideWoodMat: THREE.MeshStandardMaterial;
  private readonly brassMat: THREE.MeshStandardMaterial;
  private readonly tokenAtlasMat: THREE.MeshStandardMaterial;
  private readonly pulseMat: THREE.MeshStandardMaterial;
  private readonly tokenBodyTemplate: THREE.Group;
  private readonly atlasCapGeoByValue = new Map<number, THREE.BufferGeometry>();
  private readonly fallbackFaceMatCache = new Map<number, THREE.MeshStandardMaterial>();

  private compassMats: {
    dial: THREE.MeshStandardMaterial;
    walnut: THREE.MeshStandardMaterial;
    crimson: THREE.MeshStandardMaterial;
    ivory: THREE.MeshStandardMaterial;
  } | null = null;

  constructor() {
    this.batchPool = createBatchMaterialPool();

    const discGeo = this.trackSharedGeo(new THREE.CylinderGeometry(0.425, 0.445, 0.085, 32));
    const rimGeo = this.trackSharedGeo(new THREE.TorusGeometry(0.435, 0.032, 10, 32));
    rimGeo.rotateX(Math.PI / 2);

    this.pulseRingGeo = this.trackSharedGeo(new THREE.TorusGeometry(0.51, 0.036, 10, 32));
    this.pulseRingGeo.rotateX(Math.PI / 2);

    this.defaultCapGeo = this.trackSharedGeo(new THREE.CircleGeometry(0.422, 32));
    this.defaultCapGeo.rotateX(-Math.PI / 2);

    this.sideWoodMat = this.trackSharedMat(
      new THREE.MeshStandardMaterial({
        color: WADA.isabellaColor.num,
        roughness: 0.62,
        metalness: 0.04
      })
    );

    this.brassMat = this.trackSharedMat(
      new THREE.MeshStandardMaterial({
        color: WADA.yellowOcher.num,
        roughness: 0.3,
        metalness: 0.78
      })
    );

    const atlasTex = createTokenAtlasTexture();
    this.sharedTextures.push(atlasTex);
    this.tokenAtlasMat = this.trackSharedMat(
      new THREE.MeshStandardMaterial({
        map: atlasTex,
        roughness: 0.48,
        metalness: 0.03
      })
    );

    ATLAS_TOKEN_VALUES.forEach((val, idx) => {
      const capGeo = this.trackSharedGeo(createTokenCapGeometryForAtlasIndex(idx));
      this.atlasCapGeoByValue.set(val, capGeo);
    });

    this.pulseMat = this.trackSharedMat(
      new THREE.MeshStandardMaterial({
        color: WADA.naplesYellow.num,
        emissive: WADA.orangeYellow.num,
        emissiveIntensity: 0.85,
        roughness: 0.25,
        metalness: 0.65,
        transparent: true,
        opacity: 0.0
      })
    );

    // Pre-bake token wood body + brass rim into reusable 2-mesh template
    const bodyGroup = new THREE.Group();
    const discMesh = new THREE.Mesh(discGeo, this.sideWoodMat);
    discMesh.position.y = 0.042;
    discMesh.castShadow = true;
    discMesh.receiveShadow = true;
    bodyGroup.add(discMesh);

    const rimMesh = new THREE.Mesh(rimGeo, this.brassMat);
    rimMesh.position.y = 0.072;
    rimMesh.castShadow = true;
    bodyGroup.add(rimMesh);

    this.tokenBodyTemplate = bakeStaticSubtree(bodyGroup, this.batchPool, {
      markGeometryShared: true,
      freezeMatrices: true,
      trackedGeometries: this.sharedGeometries
    });
  }

  private trackSharedGeo<T extends THREE.BufferGeometry>(geo: T): T {
    geo.userData.shared = true;
    this.sharedGeometries.push(geo);
    return geo;
  }

  private trackSharedMat<T extends THREE.Material>(mat: T): T {
    mat.userData.shared = true;
    this.sharedMaterials.push(mat);
    return mat;
  }

  private getFallbackFaceMaterial(value: number): THREE.MeshStandardMaterial {
    const existing = this.fallbackFaceMatCache.get(value);
    if (existing) {
      return existing;
    }
    const tex = createSingleTokenFallbackTexture(value);
    this.sharedTextures.push(tex);
    const mat = this.trackSharedMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.48,
        metalness: 0.03
      })
    );
    this.fallbackFaceMatCache.set(value, mat);
    return mat;
  }

  public createToken(value: number): TokenHandle {
    const group = cloneBakedTemplate(this.tokenBodyTemplate);
    group.name = `NumberToken-${value}`;
    group.position.y = TOKEN_BASE_Y;
    group.userData.isTokenGroup = true;

    const atlasCapGeo = this.atlasCapGeoByValue.get(value);
    const capMesh = atlasCapGeo
      ? new THREE.Mesh(atlasCapGeo, this.tokenAtlasMat)
      : new THREE.Mesh(this.defaultCapGeo, this.getFallbackFaceMaterial(value));
    capMesh.position.y = 0.085;
    capMesh.receiveShadow = true;
    capMesh.matrixAutoUpdate = false;
    capMesh.updateMatrix();
    group.add(capMesh);

    const pulseMat = this.pulseMat;
    const pulseMesh = new THREE.Mesh(this.pulseRingGeo, pulseMat);
    pulseMesh.position.y = 0.045;
    pulseMesh.visible = false;
    pulseMesh.userData.dynamic = true;
    group.add(pulseMesh);

    let highlighted = false;

    return {
      value,
      group,
      isHighlighted(): boolean {
        return highlighted;
      },
      setHighlighted(active: boolean): void {
        highlighted = active;
        pulseMesh.visible = active;
        if (active) {
          group.position.y = TOKEN_BASE_Y + 0.06;
          group.scale.set(1.05, 1, 1.05);
          pulseMesh.position.y = 0.05;
          pulseMesh.scale.set(1.08, 1, 1.08);
          pulseMat.opacity = 0.78;
          pulseMat.emissiveIntensity = 1.05;
        } else {
          group.position.y = TOKEN_BASE_Y;
          group.scale.setScalar(1);
          pulseMesh.position.y = 0.045;
          pulseMesh.scale.setScalar(1);
        }
      },
      update(elapsedSec: number): void {
        if (!highlighted) {
          return;
        }
        const wave = 0.5 + 0.5 * Math.sin(elapsedSec * 5.2);
        group.position.y = TOKEN_BASE_Y + 0.04 + wave * 0.07;
        const scale = 1.03 + wave * 0.045;
        group.scale.set(scale, 1, scale);
        pulseMesh.position.y = 0.03 + wave * 0.08;
        const ringScale = 1.0 + wave * 0.16;
        pulseMesh.scale.set(ringScale, 1, ringScale);
        pulseMat.opacity = 0.48 + wave * 0.44;
        pulseMat.emissiveIntensity = 0.75 + wave * 0.65;
      },
      dispose(): void {
        // Shared geometries/materials/textures are disposed centrally in TokenAndFrameFactory.dispose()
      }
    };
  }

  private getCompassMaterials(): {
    dial: THREE.MeshStandardMaterial;
    walnut: THREE.MeshStandardMaterial;
    crimson: THREE.MeshStandardMaterial;
    ivory: THREE.MeshStandardMaterial;
  } {
    if (this.compassMats) {
      return this.compassMats;
    }
    const dialTex = createCompassDialTexture();
    this.sharedTextures.push(dialTex);
    this.compassMats = {
      dial: this.trackSharedMat(
        new THREE.MeshStandardMaterial({
          map: dialTex,
          roughness: 0.42,
          metalness: 0.35
        })
      ),
      walnut: this.trackSharedMat(
        new THREE.MeshStandardMaterial({
          color: WADA.vandykeBrown.num,
          roughness: 0.6,
          metalness: 0.08
        })
      ),
      crimson: this.trackSharedMat(
        new THREE.MeshStandardMaterial({
          color: WADA.carmineRed.num,
          roughness: 0.34,
          metalness: 0.45
        })
      ),
      ivory: this.trackSharedMat(
        new THREE.MeshStandardMaterial({
          color: WADA.sulpherYellow.num,
          roughness: 0.42,
          metalness: 0.12
        })
      )
    };
    return this.compassMats;
  }

  public createCompassRose(origin: BoardOrigin): THREE.Group {
    const mats = this.getCompassMaterials();

    const group = new THREE.Group();
    group.name = "NauticalCompassRose";

    const radius = Math.min(1.65, Math.max(1.15, origin.radius * 0.11));

    // Carved walnut floating medallion base
    const baseGeo = new THREE.CylinderGeometry(radius * 1.06, radius * 1.14, 0.12, 32);
    const baseMesh = new THREE.Mesh(baseGeo, mats.walnut);
    baseMesh.position.y = 0.04;
    baseMesh.receiveShadow = true;
    group.add(baseMesh);

    // Engraved dark nautical dial cylinder + single-material top plate
    const dialRimGeo = new THREE.CylinderGeometry(radius * 0.94, radius * 0.94, 0.04, 32);
    const dialRimMesh = new THREE.Mesh(dialRimGeo, this.brassMat);
    dialRimMesh.position.y = 0.1;
    group.add(dialRimMesh);

    const dialFaceGeo = new THREE.CircleGeometry(radius * 0.935, 32);
    dialFaceGeo.rotateX(-Math.PI / 2);
    const dialFaceMesh = new THREE.Mesh(dialFaceGeo, mats.dial);
    dialFaceMesh.position.y = 0.121;
    dialFaceMesh.receiveShadow = true;
    group.add(dialFaceMesh);

    // Burnished brass bezel ring
    const bezelGeo = new THREE.TorusGeometry(radius * 0.98, radius * 0.055, 12, 36);
    bezelGeo.rotateX(Math.PI / 2);
    const bezelMesh = new THREE.Mesh(bezelGeo, this.brassMat);
    bezelMesh.position.y = 0.115;
    group.add(bezelMesh);

    // 4 primary + 4 secondary sculpted 3D compass star points
    const majorNeedleGeo = new THREE.ConeGeometry(radius * 0.13, radius * 0.64, 4);
    majorNeedleGeo.rotateX(-Math.PI / 2);
    const minorNeedleGeo = new THREE.ConeGeometry(radius * 0.09, radius * 0.42, 4);
    minorNeedleGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i += 1) {
      const yaw = (i * Math.PI) / 2;
      const isNorth = i === 0;
      const mat = isNorth ? mats.crimson : mats.ivory;
      const needle = new THREE.Mesh(majorNeedleGeo, mat);
      needle.position.set(
        -Math.sin(yaw) * radius * 0.3,
        0.155,
        -Math.cos(yaw) * radius * 0.3
      );
      needle.rotation.y = yaw;
      needle.scale.y = 0.42;
      needle.castShadow = true;
      group.add(needle);
    }

    for (let i = 0; i < 4; i += 1) {
      const yaw = Math.PI / 4 + (i * Math.PI) / 2;
      const needle = new THREE.Mesh(minorNeedleGeo, this.brassMat);
      needle.position.set(
        -Math.sin(yaw) * radius * 0.21,
        0.145,
        -Math.cos(yaw) * radius * 0.21
      );
      needle.rotation.y = yaw;
      needle.scale.y = 0.38;
      group.add(needle);
    }

    // Center brass cap pin
    const pinGeo = new THREE.SphereGeometry(radius * 0.12, 14, 10);
    const pinMesh = new THREE.Mesh(pinGeo, this.brassMat);
    pinMesh.position.y = 0.16;
    pinMesh.scale.y = 0.55;
    group.add(pinMesh);

    // Bake all 15 compass parts into 3 draw calls while preserving local origin
    bakeStaticSubtree(group, this.batchPool, { freezeMatrices: true });

    // Float gently off the southwest water margin outside the archipelago
    const posX = origin.minX - HEX_RADIUS * 1.48;
    const posZ = origin.maxZ + HEX_RADIUS * 0.96;
    group.position.set(posX, WATER_LEVEL_Y + 0.02, posZ);

    return group;
  }

  public dispose(): void {
    for (const geo of this.sharedGeometries) {
      geo.dispose();
    }
    for (const mat of this.sharedMaterials) {
      mat.dispose();
    }
    for (const tex of this.sharedTextures) {
      tex.dispose();
    }
    this.sharedGeometries.length = 0;
    this.sharedMaterials.length = 0;
    this.sharedTextures.length = 0;
    this.atlasCapGeoByValue.clear();
    this.fallbackFaceMatCache.clear();
    this.compassMats = null;
    this.batchPool.dispose();
  }
}
