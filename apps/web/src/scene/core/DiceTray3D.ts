import * as THREE from "three";
import { WADA, wadaRgba } from "../../theme/wadaPalette";
import {
  bakeStaticSubtree,
  createBatchMaterialPool,
  type BatchMaterialPool
} from "./geometryBatcher";

const DIE_SIZE = 0.88;
const DIE_HALF = DIE_SIZE * 0.5;
const FELT_Y = 0.08;
const REST_Y = FELT_Y + DIE_HALF;
const ROLL_DURATION_SEC = 1.05;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

// BoxGeometry group indices: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
const BOX_FACE_VALUES: readonly number[] = [3, 4, 1, 6, 2, 5];
const DIE_ATLAS_COLS = 3;
const DIE_ATLAS_ROWS = 2;
const DIE_FACE_CELL = 256;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function createRoundedAtlasDieGeometry(
  size: number,
  bevelRadius: number,
  segments = 3
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(size, size, size, segments, segments, segments);
  const posAttr = geo.getAttribute("position");
  const normAttr = geo.getAttribute("normal");
  const uvAttr = geo.getAttribute("uv");
  const indexAttr = geo.getIndex();
  if (!posAttr || !normAttr) {
    return geo;
  }

  const half = size * 0.5;
  const inner = Math.max(0.01, half - bevelRadius);

  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);

    const cx = clamp(x, -inner, inner);
    const cy = clamp(y, -inner, inner);
    const cz = clamp(z, -inner, inner);

    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const len = Math.hypot(dx, dy, dz);

    if (len > 1e-6) {
      const nx = dx / len;
      const ny = dy / len;
      const nz = dz / len;
      posAttr.setXYZ(i, cx + nx * bevelRadius, cy + ny * bevelRadius, cz + nz * bevelRadius);
      normAttr.setXYZ(i, nx, ny, nz);
    }
  }

  // Remap each BoxGeometry face group into its 3x2 atlas cell so the entire die renders in 1 draw call
  if (uvAttr instanceof THREE.BufferAttribute && indexAttr) {
    const pad = 0.01;
    const idxArray = indexAttr.array;
    for (const grp of geo.groups) {
      const matIdx = grp.materialIndex ?? 0;
      const faceVal = BOX_FACE_VALUES[matIdx] ?? 1;
      const cellIdx = faceVal - 1;
      const col = cellIdx % DIE_ATLAS_COLS;
      const row = Math.floor(cellIdx / DIE_ATLAS_COLS);

      const visited = new Set<number>();
      const end = grp.start + grp.count;
      for (let k = grp.start; k < end; k += 1) {
        const vi = idxArray[k];
        if (vi === undefined || visited.has(vi)) {
          continue;
        }
        visited.add(vi);
        const u0 = uvAttr.getX(vi);
        const v0 = uvAttr.getY(vi);
        const uScaled = pad + u0 * (1 - 2 * pad);
        const vScaled = pad + v0 * (1 - 2 * pad);
        const u = (col + uScaled) / DIE_ATLAS_COLS;
        const v = (DIE_ATLAS_ROWS - 1 - row + vScaled) / DIE_ATLAS_ROWS;
        uvAttr.setXY(vi, u, v);
      }
    }
    uvAttr.needsUpdate = true;
    geo.clearGroups();
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

function paintDieFaceCell(
  ctx: CanvasRenderingContext2D,
  value: number,
  variant: "ivory" | "amber",
  offsetX: number,
  offsetY: number,
  size: number
): void {
  ctx.save();
  ctx.translate(offsetX, offsetY);

  // Tactile Sanzo Wada washi-ivory & buff carved bone face gradient
  const grad = ctx.createRadialGradient(
    size * 0.42,
    size * 0.38,
    12,
    size * 0.5,
    size * 0.5,
    size * 0.72
  );
  if (variant === "ivory") {
    grad.addColorStop(0, WADA.sulpherYellow.hex);
    grad.addColorStop(0.68, WADA.ivoryBuff.hex);
    grad.addColorStop(1, WADA.ecru.hex);
  } else {
    grad.addColorStop(0, WADA.naplesYellow.hex);
    grad.addColorStop(0.68, WADA.ivoryBuff.hex);
    grad.addColorStop(1, WADA.isabellaColor.hex);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle carved inlay border
  ctx.strokeStyle =
    variant === "ivory"
      ? wadaRgba(WADA.paleRawUmber, 0.24)
      : wadaRgba(WADA.rawSienna, 0.28);
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(18, 18, size - 36, size - 36, 28);
  ctx.stroke();

  const pipCoords: Record<number, ReadonlyArray<readonly [number, number]>> = {
    1: [[0.5, 0.5]],
    2: [
      [0.29, 0.29],
      [0.71, 0.71]
    ],
    3: [
      [0.28, 0.28],
      [0.5, 0.5],
      [0.72, 0.72]
    ],
    4: [
      [0.29, 0.29],
      [0.71, 0.29],
      [0.29, 0.71],
      [0.71, 0.71]
    ],
    5: [
      [0.28, 0.28],
      [0.72, 0.28],
      [0.5, 0.5],
      [0.28, 0.72],
      [0.72, 0.72]
    ],
    6: [
      [0.29, 0.26],
      [0.71, 0.26],
      [0.29, 0.5],
      [0.71, 0.5],
      [0.29, 0.74],
      [0.71, 0.74]
    ]
  };

  const pips = pipCoords[value] ?? pipCoords[1] ?? [];
  const pipRadius = value === 1 ? 27 : 20;
  const isCrimsonPip = value === 1 || value === 6;

  for (const [nx, ny] of pips) {
    const px = nx * size;
    const py = ny * size;

    // Subtle carved recess highlight underneath pip
    ctx.fillStyle = wadaRgba(WADA.sulpherYellow, 0.65);
    ctx.beginPath();
    ctx.arc(px + 2, py + 2.5, pipRadius + 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Recessed pip body (Carmine Red for 1/6, Sumi Black for others)
    const pipGrad = ctx.createRadialGradient(px - 4, py - 4, 2, px, py, pipRadius);
    if (isCrimsonPip) {
      pipGrad.addColorStop(0, WADA.scarlet.hex);
      pipGrad.addColorStop(0.65, WADA.carmineRed.hex);
      pipGrad.addColorStop(1, WADA.vandykeRed.hex);
    } else {
      pipGrad.addColorStop(0, WADA.slateColor.hex);
      pipGrad.addColorStop(0.65, WADA.deepIndigo.hex);
      pipGrad.addColorStop(1, WADA.sumiBlack.hex);
    }
    ctx.fillStyle = pipGrad;
    ctx.beginPath();
    ctx.arc(px, py, pipRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function createDieAtlasTexture(variant: "ivory" | "amber"): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = DIE_ATLAS_COLS * DIE_FACE_CELL;
  canvas.height = DIE_ATLAS_ROWS * DIE_FACE_CELL;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    for (let val = 1; val <= 6; val += 1) {
      const cellIdx = val - 1;
      const col = cellIdx % DIE_ATLAS_COLS;
      const row = Math.floor(cellIdx / DIE_ATLAS_COLS);
      paintDieFaceCell(
        ctx,
        val,
        variant,
        col * DIE_FACE_CELL,
        row * DIE_FACE_CELL,
        DIE_FACE_CELL
      );
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createFeltTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      16,
      size * 0.5,
      size * 0.5,
      size * 0.55
    );
    grad.addColorStop(0, WADA.duskyGreen.hex);
    grad.addColorStop(0.75, WADA.deepSlateGreen.hex);
    grad.addColorStop(1, WADA.deepIndigo.hex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle inlaid golden compass ring in center of baize
    ctx.strokeStyle = wadaRgba(WADA.yellowOcher, 0.24);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.5, size * 0.34, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = wadaRgba(WADA.yellowOcher, 0.16);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.5, size * 0.28, 0, Math.PI * 2);
    ctx.stroke();

    // Fine deterministic woven felt grain
    let seed = 1337;
    for (let i = 0; i < 1800; i += 1) {
      seed = (seed * 16807) % 2147483647;
      const x = seed % size;
      seed = (seed * 16807) % 2147483647;
      const y = seed % size;
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.05)";
      ctx.fillRect(x, y, 2, 2);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      6,
      size * 0.5,
      size * 0.5,
      size * 0.48
    );
    grad.addColorStop(0, wadaRgba(WADA.deepSlateGreen, 0.58));
    grad.addColorStop(0.58, wadaRgba(WADA.deepSlateGreen, 0.28));
    grad.addColorStop(1, wadaRgba(WADA.deepSlateGreen, 0.0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function getFaceUpQuaternion(value: number): THREE.Quaternion {
  const q = new THREE.Quaternion();
  switch (clamp(Math.round(value), 1, 6)) {
    case 1:
      return q;
    case 6:
      return q.setFromAxisAngle(X_AXIS, Math.PI);
    case 2:
      return q.setFromAxisAngle(X_AXIS, -Math.PI * 0.5);
    case 5:
      return q.setFromAxisAngle(X_AXIS, Math.PI * 0.5);
    case 3:
      return q.setFromAxisAngle(Z_AXIS, Math.PI * 0.5);
    case 4:
      return q.setFromAxisAngle(Z_AXIS, -Math.PI * 0.5);
    default:
      return q;
  }
}

interface DieAnimState {
  mesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  spinAxis: THREE.Vector3;
  spinTurns: number;
  bouncePhaseOffset: number;
}

export class DiceTray3D {
  private readonly batchPool: BatchMaterialPool;
  private readonly trayScene = new THREE.Scene();
  private readonly trayCamera = new THREE.PerspectiveCamera(35, 1, 0.1, 30);
  private readonly trayRoot = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly sharedDieGeo: THREE.BoxGeometry;
  private readonly sharedShadowGeo: THREE.PlaneGeometry;
  private readonly sharedShadowTex: THREE.CanvasTexture;

  private readonly diceStates: [DieAnimState, DieAnimState];
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempSpinQuat = new THREE.Quaternion();
  private readonly savedViewport = new THREE.Vector4();
  private readonly savedScissor = new THREE.Vector4();

  private currentDice: [number, number] | null = null;
  private visible = false;
  private visibilityBlend = 0;
  private mobileVisibilityBlend = 0;
  private mobileHoldSec = 0;
  private rolling = false;
  private rollElapsed = 0;
  private rollSeed = 17;
  private reducedMotion = false;
  private lowQualityMode = false;

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled && this.rolling && this.currentDice) {
      this.rolling = false;
      this.snapToDice(this.currentDice);
    }
  }

  public setLowQualityMode(enabled: boolean): void {
    this.lowQualityMode = enabled;
  }

  constructor() {
    this.batchPool = createBatchMaterialPool();
    this.trayCamera.position.set(0, 5.2, 4.1);
    this.trayCamera.lookAt(0, 0.25, 0.05);

    // Warm Sanzo Wada studio lighting tailored for the dice inset
    const keyLight = new THREE.DirectionalLight(WADA.sulpherYellow.num, 2.35);
    keyLight.position.set(3.5, 7.5, 4.2);
    this.trayScene.add(keyLight);

    const fillLight = new THREE.HemisphereLight(
      WADA.paleKingsBlue.num,
      WADA.vandykeBrown.num,
      1.15
    );
    this.trayScene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(WADA.naplesYellow.num, 0.85);
    rimLight.position.set(-4.2, 4.0, -3.5);
    this.trayScene.add(rimLight);

    this.trayScene.add(this.trayRoot);

    this.sharedDieGeo = this.trackGeo(createRoundedAtlasDieGeometry(DIE_SIZE, 0.095, 4));
    this.sharedShadowGeo = this.trackGeo(
      new THREE.PlaneGeometry(DIE_SIZE * 1.48, DIE_SIZE * 1.48)
    );
    this.sharedShadowGeo.rotateX(-Math.PI / 2);
    this.sharedShadowTex = this.trackTex(createContactShadowTexture());

    this.buildOctagonalTray();
    this.diceStates = [
      this.createDie("ivory", -0.62, 0.08),
      this.createDie("amber", 0.62, -0.08)
    ];

    this.trayRoot.scale.setScalar(0.001);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    geo.userData.shared = true;
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    mat.userData.shared = true;
    this.materials.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.textures.push(tex);
    return tex;
  }

  private buildOctagonalTray(): void {
    const trayStaticGroup = new THREE.Group();
    const walnutMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.paleRawUmber.num,
        roughness: 0.56,
        metalness: 0.08
      })
    );
    const darkWalnutMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.vandykeBrown.num,
        roughness: 0.68,
        metalness: 0.05
      })
    );
    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: WADA.yellowOcher.num,
        roughness: 0.28,
        metalness: 0.82
      })
    );
    const feltTex = this.trackTex(createFeltTexture());
    const feltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: feltTex,
        roughness: 0.94,
        metalness: 0.02
      })
    );

    // Solid carved walnut base slab
    const baseGeo = this.trackGeo(new THREE.CylinderGeometry(2.02, 2.12, 0.22, 8));
    const baseMesh = new THREE.Mesh(baseGeo, darkWalnutMat);
    baseMesh.position.y = -0.05;
    baseMesh.rotation.y = Math.PI / 8;
    trayStaticGroup.add(baseMesh);

    // Recessed emerald-teal baize felt floor
    const feltGeo = this.trackGeo(new THREE.CylinderGeometry(1.74, 1.74, 0.05, 8));
    const feltMesh = new THREE.Mesh(feltGeo, feltMat);
    feltMesh.position.y = FELT_Y - 0.025;
    feltMesh.rotation.y = Math.PI / 8;
    trayStaticGroup.add(feltMesh);

    // 8 carved walnut tray side rails forming a clean octagonal bowl wall
    const wallGeo = this.trackGeo(new THREE.BoxGeometry(1.52, 0.42, 0.24));
    const rivetGeo = this.trackGeo(new THREE.SphereGeometry(0.052, 10, 8));
    const wallRadius = 1.78;
    const cornerRadius = 1.92;

    for (let i = 0; i < 8; i += 1) {
      const wallAngle = (i / 8) * Math.PI * 2;
      const wall = new THREE.Mesh(wallGeo, walnutMat);
      wall.position.set(
        Math.sin(wallAngle) * wallRadius,
        0.22,
        Math.cos(wallAngle) * wallRadius
      );
      wall.rotation.y = wallAngle;
      trayStaticGroup.add(wall);

      // Burnished brass corner studs along the upper rim
      const cornerAngle = wallAngle + Math.PI / 8;
      const rivet = new THREE.Mesh(rivetGeo, brassMat);
      rivet.position.set(
        Math.sin(cornerAngle) * cornerRadius,
        0.43,
        Math.cos(cornerAngle) * cornerRadius
      );
      rivet.scale.y = 0.55;
      trayStaticGroup.add(rivet);
    }

    // Beveled brass inner & outer lip rings
    const innerBrassGeo = this.trackGeo(new THREE.TorusGeometry(1.69, 0.036, 10, 8));
    innerBrassGeo.rotateX(Math.PI / 2);
    innerBrassGeo.rotateY(Math.PI / 8);
    const innerBrass = new THREE.Mesh(innerBrassGeo, brassMat);
    innerBrass.position.y = 0.42;
    trayStaticGroup.add(innerBrass);

    const outerBrassGeo = this.trackGeo(new THREE.TorusGeometry(1.97, 0.03, 10, 8));
    outerBrassGeo.rotateX(Math.PI / 2);
    outerBrassGeo.rotateY(Math.PI / 8);
    const outerBrass = new THREE.Mesh(outerBrassGeo, brassMat);
    outerBrass.position.y = 0.09;
    trayStaticGroup.add(outerBrass);

    // Collapse all 20 static tray parts into 3 draw calls
    bakeStaticSubtree(trayStaticGroup, this.batchPool, {
      markGeometryShared: true,
      freezeMatrices: true,
      trackedGeometries: this.geometries
    });
    this.trayRoot.add(trayStaticGroup);
  }

  private createDie(variant: "ivory" | "amber", restX: number, restZ: number): DieAnimState {
    const atlasTex = this.trackTex(createDieAtlasTexture(variant));
    const dieMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: atlasTex,
        roughness: 0.36,
        metalness: 0.04
      })
    );

    const mesh = new THREE.Mesh(this.sharedDieGeo, dieMat);
    mesh.position.set(restX, REST_Y, restZ);
    this.trayRoot.add(mesh);

    const shadowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: this.sharedShadowTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false
      })
    );
    const shadowMesh = new THREE.Mesh(this.sharedShadowGeo, shadowMat);
    shadowMesh.position.set(restX, FELT_Y + 0.006, restZ);
    this.trayRoot.add(shadowMesh);

    return {
      mesh,
      shadowMesh,
      startPos: new THREE.Vector3(restX, REST_Y, restZ),
      endPos: new THREE.Vector3(restX, REST_Y, restZ),
      targetQuat: new THREE.Quaternion(),
      spinAxis: new THREE.Vector3(1, 0.4, 0.6).normalize(),
      spinTurns: 3,
      bouncePhaseOffset: 0
    };
  }

  private nextRand(): number {
    this.rollSeed = (this.rollSeed * 1664525 + 1013904223) >>> 0;
    return this.rollSeed / 4294967296;
  }

  public setDice(dice: [number, number] | null): void {
    if (!dice) {
      this.visible = false;
      this.mobileHoldSec = 0;
      this.currentDice = null;
      return;
    }

    const sameRoll =
      this.currentDice !== null &&
      this.currentDice[0] === dice[0] &&
      this.currentDice[1] === dice[1];

    this.visible = true;
    if (sameRoll) {
      return;
    }

    this.currentDice = [dice[0], dice[1]];
    if (!this.rolling) {
      this.snapToDice(dice);
    }
  }

  private snapToDice(dice: [number, number]): void {
    const restingSpots: readonly [readonly [number, number], readonly [number, number]] = [
      [-0.58, 0.14],
      [0.6, -0.12]
    ];
    for (let i = 0; i < 2; i += 1) {
      const state = this.diceStates[i];
      const spot = restingSpots[i];
      const val = dice[i];
      if (!state || !spot || val === undefined) {
        continue;
      }
      const yaw = i === 0 ? 0.24 : -0.32;
      const faceQuat = getFaceUpQuaternion(val);
      const yawQuat = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, yaw);
      state.targetQuat.copy(yawQuat).multiply(faceQuat);
      state.mesh.quaternion.copy(state.targetQuat);
      state.endPos.set(spot[0], REST_Y, spot[1]);
      state.mesh.position.copy(state.endPos);
      state.shadowMesh.position.set(spot[0], FELT_Y + 0.006, spot[1]);
      state.shadowMesh.scale.setScalar(1);
    }
  }

  public triggerRoll(dice: [number, number]): void {
    this.currentDice = [dice[0], dice[1]];
    this.visible = true;
    this.mobileHoldSec = ROLL_DURATION_SEC + 1.55;
    if (this.reducedMotion) {
      this.rolling = false;
      this.snapToDice(dice);
      return;
    }
    this.rolling = true;
    this.rollElapsed = 0;

    // Pick non-overlapping final positions inside the octagonal baize bed
    const spreadAngle = (this.nextRand() - 0.5) * 0.65;
    const dist = 0.64 + this.nextRand() * 0.14;
    const cosA = Math.cos(spreadAngle);
    const sinA = Math.sin(spreadAngle);

    const endTargets: readonly [THREE.Vector3, THREE.Vector3] = [
      new THREE.Vector3(-cosA * dist, REST_Y, -sinA * dist + (this.nextRand() - 0.5) * 0.18),
      new THREE.Vector3(cosA * dist, REST_Y, sinA * dist + (this.nextRand() - 0.5) * 0.18)
    ];

    const startOrigins: readonly [THREE.Vector3, THREE.Vector3] = [
      new THREE.Vector3(-1.15, REST_Y + 1.95, -0.92),
      new THREE.Vector3(1.12, REST_Y + 2.25, -0.78)
    ];

    for (let i = 0; i < 2; i += 1) {
      const state = this.diceStates[i];
      const startOrigin = startOrigins[i];
      const endTarget = endTargets[i];
      const val = dice[i];
      if (!state || !startOrigin || !endTarget || val === undefined) {
        continue;
      }

      state.startPos.copy(startOrigin);
      state.endPos.copy(endTarget);

      const yaw = (this.nextRand() - 0.5) * 1.1;
      const faceQuat = getFaceUpQuaternion(val);
      const yawQuat = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, yaw);
      state.targetQuat.copy(yawQuat).multiply(faceQuat);

      state.spinAxis
        .set(
          (this.nextRand() - 0.5) * 2.0 + (i === 0 ? 0.8 : -0.8),
          (this.nextRand() - 0.5) * 0.7,
          (this.nextRand() - 0.5) * 2.0 + 0.6
        )
        .normalize();
      state.spinTurns = 2.5 + this.nextRand() * 1.5;
      state.bouncePhaseOffset = i * 0.08;
    }
  }

  public update(deltaSec: number): void {
    const dt = Math.min(0.05, Math.max(0.0001, deltaSec));

    if (this.mobileHoldSec > 0) {
      this.mobileHoldSec = Math.max(0, this.mobileHoldSec - dt);
    }

    const targetBlend = this.visible ? 1 : 0;
    const blendRate = this.visible ? 9.0 : 6.5;
    this.visibilityBlend +=
      (targetBlend - this.visibilityBlend) * (1 - Math.exp(-blendRate * dt));
    if (Math.abs(this.visibilityBlend - targetBlend) < 0.002) {
      this.visibilityBlend = targetBlend;
    }

    const mobileActive = this.visible && (this.rolling || this.mobileHoldSec > 0);
    const mobileTarget = mobileActive ? 1 : 0;
    const mobileRate = mobileActive ? 10.0 : 7.0;
    this.mobileVisibilityBlend +=
      (mobileTarget - this.mobileVisibilityBlend) * (1 - Math.exp(-mobileRate * dt));
    if (Math.abs(this.mobileVisibilityBlend - mobileTarget) < 0.002) {
      this.mobileVisibilityBlend = mobileTarget;
    }

    // Subtle elastic spring scale for the wooden tray appearance
    const s = Math.max(0.001, this.visibilityBlend);
    const overshoot =
      this.visible && this.visibilityBlend < 0.99
        ? 1 + Math.sin(this.visibilityBlend * Math.PI) * 0.06
        : 1;
    this.trayRoot.scale.setScalar(s * overshoot);
    this.trayRoot.position.y = (1 - this.visibilityBlend) * -0.45;

    if (!this.rolling) {
      return;
    }

    this.rollElapsed += dt;
    const rawT = clamp(this.rollElapsed / ROLL_DURATION_SEC, 0, 1);

    for (const state of this.diceStates) {
      const localT = clamp(
        (rawT - state.bouncePhaseOffset * 0.4) / (1 - state.bouncePhaseOffset * 0.4),
        0,
        1
      );
      const horizEase = 1 - Math.pow(1 - localT, 3);
      const x = THREE.MathUtils.lerp(state.startPos.x, state.endPos.x, horizEase);
      const z = THREE.MathUtils.lerp(state.startPos.z, state.endPos.z, horizEase);

      let bounceHeight = 0;
      if (localT < 0.44) {
        const u = localT / 0.44;
        bounceHeight = (1 - u * u) * 1.85;
      } else if (localT < 0.72) {
        const u = (localT - 0.44) / 0.28;
        bounceHeight = Math.sin(u * Math.PI) * 0.68;
      } else if (localT < 0.9) {
        const u = (localT - 0.72) / 0.18;
        bounceHeight = Math.sin(u * Math.PI) * 0.22;
      } else if (localT < 1.0) {
        const u = (localT - 0.9) / 0.1;
        bounceHeight = Math.sin(u * Math.PI) * 0.05;
      }

      const y = REST_Y + bounceHeight;
      state.mesh.position.set(x, y, z);

      const remainingSpin = Math.pow(1 - localT, 2.35) * state.spinTurns * Math.PI * 2;
      this.tempSpinQuat.setFromAxisAngle(state.spinAxis, remainingSpin);
      this.tempQuat.copy(this.tempSpinQuat).multiply(state.targetQuat);
      state.mesh.quaternion.copy(this.tempQuat);

      const shadowScale = clamp(1 - bounceHeight * 0.22, 0.48, 1.04);
      state.shadowMesh.position.set(x, FELT_Y + 0.006, z);
      state.shadowMesh.scale.setScalar(shadowScale);
      const shadowMat = state.shadowMesh.material;
      if (shadowMat instanceof THREE.MeshBasicMaterial) {
        shadowMat.opacity = clamp(0.72 - bounceHeight * 0.24, 0.18, 0.72);
      }
    }

    if (rawT >= 1) {
      this.rolling = false;
      for (const state of this.diceStates) {
        state.mesh.position.copy(state.endPos);
        state.mesh.quaternion.copy(state.targetQuat);
        state.shadowMesh.position.set(state.endPos.x, FELT_Y + 0.006, state.endPos.z);
        state.shadowMesh.scale.setScalar(1);
        const shadowMat = state.shadowMesh.material;
        if (shadowMat instanceof THREE.MeshBasicMaterial) {
          shadowMat.opacity = 0.72;
        }
      }
    }
  }

  public render(renderer: THREE.WebGLRenderer, cssWidth: number, cssHeight: number): void {
    const autoHideIdle = cssWidth < 900 || cssHeight < 540 || this.lowQualityMode;
    const activeBlend = autoHideIdle ? this.mobileVisibilityBlend : this.visibilityBlend;
    if (activeBlend <= 0.01 || cssWidth < 160 || cssHeight < 160) {
      return;
    }

    const prevScale = this.trayRoot.scale.x;
    const prevPosY = this.trayRoot.position.y;
    if (autoHideIdle) {
      const s = Math.max(0.001, activeBlend);
      const overshoot =
        activeBlend < 0.99 && this.mobileHoldSec > 0
          ? 1 + Math.sin(activeBlend * Math.PI) * 0.05
          : 1;
      this.trayRoot.scale.setScalar(s * overshoot);
      this.trayRoot.position.y = (1 - activeBlend) * -0.45;
    }

    const insetSize = Math.round(clamp(Math.min(cssWidth, cssHeight) * 0.22, 114, 178));
    const marginRight = cssWidth < 640 || cssHeight < 540 ? 12 : 22;
    const marginBottom = cssHeight < 540 ? 64 : 112;
    const vx = Math.max(0, cssWidth - insetSize - marginRight);
    const vy = Math.max(0, marginBottom);

    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = renderer.getScissorTest();
    renderer.getViewport(this.savedViewport);
    renderer.getScissor(this.savedScissor);

    renderer.autoClear = false;
    renderer.setScissorTest(true);
    renderer.setViewport(vx, vy, insetSize, insetSize);
    renderer.setScissor(vx, vy, insetSize, insetSize);
    renderer.clearDepth();
    renderer.render(this.trayScene, this.trayCamera);

    if (autoHideIdle) {
      this.trayRoot.scale.setScalar(prevScale);
      this.trayRoot.position.y = prevPosY;
    }

    renderer.setViewport(this.savedViewport);
    renderer.setScissor(this.savedScissor);
    renderer.setScissorTest(prevScissorTest);
    renderer.autoClear = prevAutoClear;
  }

  public dispose(): void {
    for (const geo of this.geometries) {
      geo.dispose();
    }
    for (const mat of this.materials) {
      mat.dispose();
    }
    for (const tex of this.textures) {
      tex.dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
    this.batchPool.dispose();
    this.trayScene.clear();
  }
}
