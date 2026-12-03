import * as THREE from "three";
import {
  HEX_RADIUS,
  TOKEN_BASE_Y,
  WATER_LEVEL_Y,
  type BoardOrigin
} from "../artSpec";
import { WADA, wadaRgba } from "../../theme/wadaPalette";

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

function createTokenFaceTexture(value: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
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
  setHighlighted(active: boolean): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

export class TokenAndFrameFactory {
  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];
  private readonly sharedTextures: THREE.Texture[] = [];

  private readonly discGeo: THREE.CylinderGeometry;
  private readonly rimGeo: THREE.TorusGeometry;
  private readonly pulseRingGeo: THREE.TorusGeometry;
  private readonly sideWoodMat: THREE.MeshStandardMaterial;
  private readonly brassMat: THREE.MeshStandardMaterial;
  private readonly faceMatCache = new Map<number, THREE.MeshStandardMaterial>();

  private compassMats: {
    dial: THREE.MeshStandardMaterial;
    walnut: THREE.MeshStandardMaterial;
    crimson: THREE.MeshStandardMaterial;
    ivory: THREE.MeshStandardMaterial;
  } | null = null;

  constructor() {
    this.discGeo = this.trackSharedGeo(new THREE.CylinderGeometry(0.425, 0.445, 0.085, 32));
    this.rimGeo = this.trackSharedGeo(new THREE.TorusGeometry(0.435, 0.032, 10, 32));
    this.rimGeo.rotateX(Math.PI / 2);

    this.pulseRingGeo = this.trackSharedGeo(new THREE.TorusGeometry(0.51, 0.036, 10, 32));
    this.pulseRingGeo.rotateX(Math.PI / 2);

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
        roughness: 0.30,
        metalness: 0.78
      })
    );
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

  private getFaceMaterial(value: number): THREE.MeshStandardMaterial {
    const existing = this.faceMatCache.get(value);
    if (existing) {
      return existing;
    }
    const tex = createTokenFaceTexture(value);
    this.sharedTextures.push(tex);
    const mat = this.trackSharedMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.48,
        metalness: 0.03
      })
    );
    this.faceMatCache.set(value, mat);
    return mat;
  }

  public createToken(value: number): TokenHandle {
    const group = new THREE.Group();
    group.name = `NumberToken-${value}`;
    group.position.y = TOKEN_BASE_Y;

    const topMat = this.getFaceMaterial(value);
    // CylinderGeometry groups: 0 = side, 1 = top cap, 2 = bottom cap
    const discMesh = new THREE.Mesh(this.discGeo, [this.sideWoodMat, topMat, this.sideWoodMat]);
    discMesh.position.y = 0.042;
    // Rotate +90° around Y so CylinderGeometry top-cap canvas reads upright toward North (-Z)
    discMesh.rotation.y = Math.PI * 0.5;
    discMesh.castShadow = true;
    discMesh.receiveShadow = true;
    group.add(discMesh);

    const rimMesh = new THREE.Mesh(this.rimGeo, this.brassMat);
    rimMesh.position.y = 0.072;
    rimMesh.castShadow = true;
    group.add(rimMesh);

    // Individual highlight pulse ring (own material so only active rolled tokens glow!)
    const pulseMat = new THREE.MeshStandardMaterial({
      color: WADA.naplesYellow.num,
      emissive: WADA.orangeYellow.num,
      emissiveIntensity: 0.85,
      roughness: 0.25,
      metalness: 0.65,
      transparent: true,
      opacity: 0.0
    });
    const pulseMesh = new THREE.Mesh(this.pulseRingGeo, pulseMat);
    pulseMesh.position.y = 0.045;
    pulseMesh.visible = false;
    group.add(pulseMesh);

    let highlighted = false;

    return {
      value,
      group,
      setHighlighted(active: boolean): void {
        highlighted = active;
        pulseMesh.visible = active;
        if (!active) {
          group.position.y = TOKEN_BASE_Y;
          group.scale.setScalar(1);
          pulseMat.opacity = 0;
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
        pulseMat.dispose();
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

    // Engraved dark nautical dial top plate
    const dialGeo = new THREE.CylinderGeometry(radius * 0.94, radius * 0.94, 0.04, 32);
    const dialMesh = new THREE.Mesh(dialGeo, [
      this.brassMat,
      mats.dial,
      mats.walnut
    ]);
    dialMesh.position.y = 0.10;
    // Rotate +90° around Y so 'N' aligns to -Z (north) and 'E' aligns to +X (east)
    dialMesh.rotation.y = Math.PI * 0.5;
    dialMesh.receiveShadow = true;
    group.add(dialMesh);

    // Burnished brass bezel ring
    const bezelGeo = new THREE.TorusGeometry(radius * 0.98, radius * 0.055, 12, 36);
    bezelGeo.rotateX(Math.PI / 2);
    const bezelMesh = new THREE.Mesh(bezelGeo, this.brassMat);
    bezelMesh.position.y = 0.115;
    group.add(bezelMesh);

    // 4 primary + 4 secondary sculpted 3D compass star points
    const majorNeedleGeo = new THREE.ConeGeometry(radius * 0.13, radius * 0.64, 4);
    majorNeedleGeo.rotateX(-Math.PI / 2); // Tip points toward -Z (North)
    const minorNeedleGeo = new THREE.ConeGeometry(radius * 0.09, radius * 0.42, 4);
    minorNeedleGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i += 1) {
      const yaw = (i * Math.PI) / 2;
      const isNorth = i === 0;
      const mat = isNorth ? mats.crimson : mats.ivory;
      const needle = new THREE.Mesh(majorNeedleGeo, mat);
      needle.position.set(
        -Math.sin(yaw) * radius * 0.30,
        0.155,
        -Math.cos(yaw) * radius * 0.30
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
    this.faceMatCache.clear();
    this.compassMats = null;
  }
}
