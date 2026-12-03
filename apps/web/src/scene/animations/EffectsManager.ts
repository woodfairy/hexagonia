import * as THREE from "three";
import type {
  BoardView,
  EdgeView,
  MatchEvent,
  PlayerColor,
  TileTerrain,
  TileView,
  VertexView
} from "@hexagonia/shared";
import {
  BIOME_PALETTES,
  BUILDING_BASE_Y,
  FOG_CLOUD_Y,
  LAND_SURFACE_Y,
  PLAYER_PALETTES,
  SHIP_WATER_Y,
  WATER_LEVEL_Y,
  boardToWorld,
  type BoardOrigin,
  type EffectsManagerContract
} from "../artSpec";
import { WADA } from "../../theme/wadaPalette";

interface DropInAnimation {
  object: THREE.Object3D;
  targetY: number;
  startOffsetY: number;
  elapsed: number;
  duration: number;
  rippleSpawned: boolean;
}

interface TransientEffect {
  elapsed: number;
  duration: number;
  root: THREE.Group;
  ownedMaterials: THREE.Material[];
  step: (progress: number, deltaSec: number, elapsedSec: number) => void;
}

function easeOutBackBounce(t: number): number {
  if (t >= 1) return 1;
  if (t <= 0) return 0;
  // Crisp fall + elastic tabletop bounce settling cleanly at 1.0
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) {
    return n1 * t * t;
  }
  if (t < 2 / d1) {
    const u = t - 1.5 / d1;
    return n1 * u * u + 0.78;
  }
  if (t < 2.5 / d1) {
    const u = t - 2.25 / d1;
    return n1 * u * u + 0.945;
  }
  const u = t - 2.625 / d1;
  return Math.min(1, n1 * u * u + 0.985);
}

function resolveTileTerrain(tile: TileView): TileTerrain {
  if (tile.terrain) {
    return tile.terrain;
  }
  if (tile.kind === "sea") {
    return "sea";
  }
  return tile.resource;
}

function computeEdgeMidpoint(
  edge: EdgeView,
  verticesById: Map<string, VertexView>,
  origin: BoardOrigin,
  y: number
): THREE.Vector3 | null {
  const vA = verticesById.get(edge.vertexIds[0]);
  const vB = verticesById.get(edge.vertexIds[1]);
  if (!vA || !vB) {
    return null;
  }
  const pA = boardToWorld(vA.x, vA.y, origin);
  const pB = boardToWorld(vB.x, vB.y, origin);
  return new THREE.Vector3((pA.x + pB.x) * 0.5, y, (pA.z + pB.z) * 0.5);
}

export function createEffectsManager(scene: THREE.Scene): EffectsManagerContract {
  const fxRoot = new THREE.Group();
  fxRoot.name = "hexagonia-effects-root";
  scene.add(fxRoot);

  // Shared reusable base geometries (disposed cleanly in dispose())
  const sphereGeo = new THREE.SphereGeometry(1, 10, 8);
  const puffGeo = new THREE.DodecahedronGeometry(1, 1);
  const sparkGeo = new THREE.OctahedronGeometry(1, 0);
  const ringGeo = new THREE.RingGeometry(0.7, 1.0, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const coneGeo = new THREE.ConeGeometry(1, 1, 10);

  const dropIns: DropInAnimation[] = [];
  const activeEffects: TransientEffect[] = [];

  const registerEffect = (effect: TransientEffect): void => {
    fxRoot.add(effect.root);
    activeEffects.push(effect);
  };

  const spawnRippleRing = (
    pos: THREE.Vector3,
    colorHex: number,
    maxRadius: number,
    durationSec: number,
    startOpacity = 0.72
  ): void => {
    const root = new THREE.Group();
    root.position.copy(pos);

    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: startOpacity,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.scale.setScalar(0.12);
    root.add(mesh);

    registerEffect({
      elapsed: 0,
      duration: durationSec,
      root,
      ownedMaterials: [mat],
      step: (t) => {
        const eased = 1 - Math.pow(1 - t, 2.2);
        const s = 0.14 + maxRadius * eased;
        mesh.scale.set(s, 1, s);
        mat.opacity = startOpacity * (1 - t);
      }
    });
  };

  const triggerDropIn = (
    object: THREE.Object3D,
    startOffsetY = 1.15,
    durationSec = 0.44
  ): void => {
    const existingIndex = dropIns.findIndex((item) => item.object === object);
    let targetY = object.position.y;
    if (existingIndex >= 0) {
      const existing = dropIns[existingIndex];
      if (existing) {
        targetY = existing.targetY;
      }
      dropIns.splice(existingIndex, 1);
    }

    object.position.y = targetY + startOffsetY;
    dropIns.push({
      object,
      targetY,
      startOffsetY,
      elapsed: 0,
      duration: Math.max(0.12, durationSec),
      rippleSpawned: false
    });
  };

  const triggerShipSail = (
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    color: PlayerColor,
    isWarship = false
  ): void => {
    const palette = PLAYER_PALETTES[color];
    const root = new THREE.Group();
    const ownedMaterials: THREE.Material[] = [];

    const vesselGroup = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: isWarship ? WADA.vandykeBrown.num : WADA.paleRawUmber.num,
      emissive: palette.emissive,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.84,
      roughness: 0.55
    });
    const sailMat = new THREE.MeshStandardMaterial({
      color: palette.primary,
      emissive: palette.primary,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.88,
      roughness: 0.4,
      side: THREE.DoubleSide
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: WADA.yellowOcher.num,
      emissive: WADA.rawSienna.num,
      emissiveIntensity: 0.4,
      transparent: true,
      opacity: 0.88
    });
    ownedMaterials.push(hullMat, sailMat, trimMat);

    // Stylized sailing ghost hull + mast + billowing sail(s) oriented along +X
    const hull = new THREE.Mesh(boxGeo, hullMat);
    hull.scale.set(isWarship ? 0.78 : 0.64, 0.12, isWarship ? 0.24 : 0.2);
    hull.position.set(0, 0.06, 0);
    vesselGroup.add(hull);

    const bow = new THREE.Mesh(coneGeo, isWarship ? trimMat : hullMat);
    bow.scale.set(0.1, 0.26, 0.1);
    bow.rotation.z = -Math.PI / 2;
    bow.position.set(isWarship ? 0.48 : 0.38, 0.08, 0);
    vesselGroup.add(bow);

    const sailOffsets = isWarship ? [-0.14, 0.16] : [0.02];
    for (const sx of sailOffsets) {
      const mast = new THREE.Mesh(boxGeo, hullMat);
      mast.scale.set(0.03, 0.56, 0.03);
      mast.position.set(sx, 0.34, 0);
      vesselGroup.add(mast);

      const sail = new THREE.Mesh(boxGeo, sailMat);
      sail.scale.set(0.05, 0.32, 0.34);
      sail.position.set(sx + 0.03, 0.38, 0);
      vesselGroup.add(sail);
    }

    root.add(vesselGroup);

    const start = fromPos.clone();
    const end = toPos.clone();
    const delta = end.clone().sub(start);
    const dist = Math.max(0.25, delta.length());
    // Gentle lateral curve perpendicular to path for a graceful nautical sail arc
    const lateral = new THREE.Vector3(-delta.z, 0, delta.x).normalize().multiplyScalar(Math.min(0.45, dist * 0.18));

    let wakeTimer = 0;
    const duration = Math.min(1.05, Math.max(0.62, dist * 0.28));

    registerEffect({
      elapsed: 0,
      duration,
      root,
      ownedMaterials,
      step: (t, dt, elapsedSec) => {
        const smooth = t * t * (3 - 2 * t);
        const arc = Math.sin(smooth * Math.PI);
        const curPos = start
          .clone()
          .lerp(end, smooth)
          .addScaledVector(lateral, arc);
        curPos.y = SHIP_WATER_Y + 0.03 + Math.sin(elapsedSec * 9) * 0.015;
        vesselGroup.position.copy(curPos);

        // Compute tangent heading for natural steering
        const nextSmooth = Math.min(1, smooth + 0.02);
        const nextArc = Math.sin(nextSmooth * Math.PI);
        const nextPos = start
          .clone()
          .lerp(end, nextSmooth)
          .addScaledVector(lateral, nextArc);
        const dirX = nextPos.x - curPos.x;
        const dirZ = nextPos.z - curPos.z;
        if (Math.hypot(dirX, dirZ) > 0.0001) {
          vesselGroup.rotation.y = Math.atan2(-dirZ, dirX);
        }
        vesselGroup.rotation.x = Math.sin(t * Math.PI * 2) * 0.1;

        // Fade smoothly in & out at endpoints
        const alpha = t < 0.12 ? t / 0.12 : t > 0.82 ? (1 - t) / 0.18 : 1;
        hullMat.opacity = 0.84 * alpha;
        sailMat.opacity = 0.88 * alpha;
        trimMat.opacity = 0.88 * alpha;

        // Emit expanding white wake ripple rings along the trajectory
        wakeTimer += dt;
        if (wakeTimer >= 0.14 && t < 0.88) {
          wakeTimer = 0;
          spawnRippleRing(
            new THREE.Vector3(curPos.x, WATER_LEVEL_Y + 0.025, curPos.z),
            WADA.nileBlue.num,
            0.48,
            0.55,
            0.62
          );
        }
      }
    });
  };

  const triggerFogReveal = (worldPos: THREE.Vector3, terrain: TileTerrain): void => {
    const root = new THREE.Group();
    root.position.copy(worldPos);
    const ownedMaterials: THREE.Material[] = [];

    const biomeColor = BIOME_PALETTES[terrain].accentA;

    // 10 billowing fog clouds bursting outward & rising as they dissipate
    interface PuffParticle {
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial;
      vx: number;
      vy: number;
      vz: number;
      baseScale: number;
    }
    const puffs: PuffParticle[] = [];
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2 + (i % 2) * 0.2;
      const r = 0.18 + (i % 3) * 0.16;
      const mat = new THREE.MeshStandardMaterial({
        color: i % 3 === 0 ? WADA.white.num : WADA.nileBlue.num,
        roughness: 0.92,
        transparent: true,
        opacity: 0.88,
        depthWrite: false
      });
      ownedMaterials.push(mat);

      const mesh = new THREE.Mesh(puffGeo, mat);
      const baseScale = 0.24 + (i % 3) * 0.08;
      mesh.scale.setScalar(baseScale);
      mesh.position.set(Math.cos(a) * r, (i % 3) * 0.08, Math.sin(a) * r);
      root.add(mesh);

      puffs.push({
        mesh,
        mat,
        vx: Math.cos(a) * (0.9 + (i % 3) * 0.35),
        vy: 0.75 + (i % 4) * 0.22,
        vz: Math.sin(a) * (0.9 + (i % 3) * 0.35),
        baseScale
      });
    }

    // 14 golden & biome-tinted discovery sparkles rising in a spiral fountain
    interface SparkParticle {
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      angle: number;
      radius: number;
      speedY: number;
      phase: number;
    }
    const sparks: SparkParticle[] = [];
    for (let i = 0; i < 14; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? WADA.naplesYellow.num : biomeColor,
        transparent: true,
        opacity: 0.95,
        depthWrite: false
      });
      ownedMaterials.push(mat);

      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.scale.setScalar(0.075);
      root.add(mesh);

      sparks.push({
        mesh,
        mat,
        angle: (i / 14) * Math.PI * 2,
        radius: 0.28 + (i % 4) * 0.18,
        speedY: 1.35 + (i % 3) * 0.4,
        phase: i * 0.7
      });
    }

    // Expanding golden discovery halo on the newly revealed hex
    spawnRippleRing(
      new THREE.Vector3(worldPos.x, LAND_SURFACE_Y + 0.06, worldPos.z),
      WADA.yellowOcher.num,
      1.55,
      0.9,
      0.8
    );

    registerEffect({
      elapsed: 0,
      duration: 1.15,
      root,
      ownedMaterials,
      step: (t, dt) => {
        for (const p of puffs) {
          p.mesh.position.x += p.vx * dt * (1 - t * 0.55);
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt * (1 - t * 0.55);
          p.mesh.rotation.y += dt * 1.1;
          const s = p.baseScale * (1 + t * 1.15);
          p.mesh.scale.setScalar(s);
          p.mat.opacity = 0.88 * Math.pow(1 - t, 1.45);
        }

        for (const sp of sparks) {
          const a = sp.angle + t * 3.2;
          const r = sp.radius * (1 + t * 0.45);
          sp.mesh.position.set(
            Math.cos(a) * r,
            0.12 + t * sp.speedY,
            Math.sin(a) * r
          );
          sp.mesh.rotation.y += dt * 5;
          sp.mesh.rotation.x += dt * 3;
          const pulse = 0.05 + Math.sin(t * Math.PI) * 0.065;
          sp.mesh.scale.setScalar(Math.max(0.005, pulse));
          sp.mat.opacity = Math.sin(Math.min(1, t) * Math.PI);
        }
      }
    });
  };

  const triggerResourceOrbs = (
    worldPos: THREE.Vector3,
    terrain: TileTerrain,
    count = 4
  ): void => {
    const palette = BIOME_PALETTES[terrain];
    const orbCount = Math.max(1, Math.min(8, Math.round(count)));
    const root = new THREE.Group();
    root.position.copy(worldPos);
    const ownedMaterials: THREE.Material[] = [];

    interface OrbItem {
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial;
      angle: number;
      radius: number;
      height: number;
      delay: number;
    }
    const orbs: OrbItem[] = [];

    for (let i = 0; i < orbCount; i += 1) {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? palette.accentA : palette.baseTop,
        emissive: palette.accentA,
        emissiveIntensity: 1.25,
        roughness: 0.22,
        metalness: 0.2,
        transparent: true,
        opacity: 0.94,
        depthWrite: false
      });
      ownedMaterials.push(mat);

      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.scale.setScalar(0.11);
      root.add(mesh);

      orbs.push({
        mesh,
        mat,
        angle: (i / orbCount) * Math.PI * 2,
        radius: 0.22 + (i % 2) * 0.14,
        height: 1.45 + (i % 3) * 0.22,
        delay: i * 0.06
      });
    }

    spawnRippleRing(
      new THREE.Vector3(worldPos.x, LAND_SURFACE_Y + 0.05, worldPos.z),
      palette.accentA,
      1.12,
      0.85,
      0.62
    );

    registerEffect({
      elapsed: 0,
      duration: 1.35,
      root,
      ownedMaterials,
      step: (t) => {
        for (const orb of orbs) {
          const localT = Math.max(0, Math.min(1, (t - orb.delay) / Math.max(0.2, 1 - orb.delay)));
          const eased = 1 - Math.pow(1 - localT, 1.8);
          const swirl = orb.angle + localT * 2.8;
          const r = orb.radius * (1 - localT * 0.25);
          orb.mesh.position.set(
            Math.cos(swirl) * r,
            eased * orb.height,
            Math.sin(swirl) * r
          );
          const scaleEnv = Math.sin(localT * Math.PI);
          orb.mesh.scale.setScalar(Math.max(0.01, 0.125 * scaleEnv));
          orb.mat.opacity = 0.95 * scaleEnv;
        }
      }
    });
  };

  const triggerCannonFlash = (worldPos: THREE.Vector3): void => {
    const root = new THREE.Group();
    root.position.copy(worldPos);
    const ownedMaterials: THREE.Material[] = [];

    // Instant fiery orange-gold muzzle flash core
    const flashMat = new THREE.MeshBasicMaterial({
      color: WADA.orangeYellow.num,
      transparent: true,
      opacity: 1.0,
      depthWrite: false
    });
    const innerFireMat = new THREE.MeshBasicMaterial({
      color: WADA.peachRed.num,
      transparent: true,
      opacity: 0.95,
      depthWrite: false
    });
    ownedMaterials.push(flashMat, innerFireMat);

    const flashCore = new THREE.Mesh(sphereGeo, flashMat);
    flashCore.scale.setScalar(0.32);
    root.add(flashCore);

    const flashBurst = new THREE.Mesh(puffGeo, innerFireMat);
    flashBurst.scale.setScalar(0.42);
    root.add(flashBurst);

    // 8 expanding charcoal/gray cannon smoke puffs drifting upward
    interface SmokePuff {
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial;
      vx: number;
      vy: number;
      vz: number;
    }
    const smokes: SmokePuff[] = [];
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + 0.3;
      const mat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? WADA.slateColor.num : WADA.plumbeous.num,
        roughness: 0.95,
        transparent: true,
        opacity: 0.82,
        depthWrite: false
      });
      ownedMaterials.push(mat);

      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.scale.setScalar(0.16);
      root.add(mesh);

      smokes.push({
        mesh,
        mat,
        vx: Math.cos(a) * (0.45 + (i % 3) * 0.25),
        vy: 0.65 + (i % 3) * 0.28,
        vz: Math.sin(a) * (0.45 + (i % 3) * 0.25)
      });
    }

    // 6 hot ember sparks arcing outward under gravity
    interface Ember {
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      vx: number;
      vy: number;
      vz: number;
    }
    const embers: Ember[] = [];
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? WADA.orangeYellow.num : WADA.orange.num,
        transparent: true,
        opacity: 1.0,
        depthWrite: false
      });
      ownedMaterials.push(mat);

      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.scale.setScalar(0.055);
      root.add(mesh);

      embers.push({
        mesh,
        mat,
        vx: Math.cos(a) * 1.4,
        vy: 1.3 + (i % 2) * 0.5,
        vz: Math.sin(a) * 1.4
      });
    }

    spawnRippleRing(
      new THREE.Vector3(worldPos.x, worldPos.y - 0.1, worldPos.z),
      WADA.orange.num,
      1.15,
      0.52,
      0.85
    );

    registerEffect({
      elapsed: 0,
      duration: 1.05,
      root,
      ownedMaterials,
      step: (t, dt) => {
        // Muzzle flash peaks sharply then vanishes by t = 0.24
        const flashT = Math.min(1, t / 0.24);
        const flashScale = 0.28 + Math.sin(flashT * Math.PI) * 0.42;
        flashCore.scale.setScalar(Math.max(0.001, flashScale));
        flashBurst.scale.setScalar(Math.max(0.001, flashScale * 1.25));
        flashBurst.rotation.y += dt * 8;
        const flashAlpha = Math.max(0, 1 - flashT);
        flashMat.opacity = flashAlpha;
        innerFireMat.opacity = flashAlpha * 0.9;

        for (const s of smokes) {
          s.mesh.position.x += s.vx * dt * (1 - t * 0.4);
          s.mesh.position.y += s.vy * dt;
          s.mesh.position.z += s.vz * dt * (1 - t * 0.4);
          s.mesh.rotation.x += dt * 1.4;
          s.mesh.scale.setScalar(0.16 + t * 0.42);
          s.mat.opacity = 0.82 * Math.pow(1 - t, 1.35);
        }

        const emberT = Math.min(1, t / 0.65);
        for (const e of embers) {
          e.mesh.position.x += e.vx * dt;
          e.mesh.position.y += e.vy * dt;
          e.mesh.position.z += e.vz * dt;
          e.vy -= 4.2 * dt;
          e.mat.opacity = Math.max(0, 1 - emberT);
          e.mesh.scale.setScalar(Math.max(0.005, 0.06 * (1 - emberT)));
        }
      }
    });
  };

  const triggerWonderSparks = (worldPos: THREE.Vector3): void => {
    const root = new THREE.Group();
    root.position.copy(worldPos);
    const ownedMaterials: THREE.Material[] = [];

    interface WonderSpark {
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      angle: number;
      radius: number;
      height: number;
      delay: number;
      spin: number;
    }
    const sparks: WonderSpark[] = [];
    const sparkColors = [
      WADA.naplesYellow.num,
      WADA.yellowOcher.num,
      WADA.sulpherYellow.num,
      WADA.orangeYellow.num
    ] as const;

    for (let i = 0; i < 22; i += 1) {
      const color = sparkColors[i % sparkColors.length] ?? WADA.naplesYellow.num;
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        depthWrite: false
      });
      ownedMaterials.push(mat);

      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.scale.setScalar(0.075);
      root.add(mesh);

      sparks.push({
        mesh,
        mat,
        angle: (i / 22) * Math.PI * 2,
        radius: 0.25 + (i % 5) * 0.14,
        height: 1.55 + (i % 4) * 0.35,
        delay: (i % 6) * 0.045,
        spin: 2.5 + (i % 3) * 1.4
      });
    }

    // Two concentric celebratory rising golden rings
    const ringMatA = new THREE.MeshBasicMaterial({
      color: WADA.yellowOcher.num,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const ringMatB = new THREE.MeshBasicMaterial({
      color: WADA.naplesYellow.num,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    ownedMaterials.push(ringMatA, ringMatB);

    const ringA = new THREE.Mesh(ringGeo, ringMatA);
    const ringB = new THREE.Mesh(ringGeo, ringMatB);
    root.add(ringA, ringB);

    registerEffect({
      elapsed: 0,
      duration: 1.55,
      root,
      ownedMaterials,
      step: (t, dt) => {
        for (const sp of sparks) {
          const lt = Math.max(0, Math.min(1, (t - sp.delay) / Math.max(0.25, 1 - sp.delay)));
          const a = sp.angle + lt * sp.spin;
          const r = sp.radius * (1 + lt * 0.55);
          sp.mesh.position.set(
            Math.cos(a) * r,
            lt * sp.height,
            Math.sin(a) * r
          );
          sp.mesh.rotation.y += dt * 6;
          sp.mesh.rotation.z += dt * 4;
          const env = Math.sin(lt * Math.PI);
          sp.mesh.scale.setScalar(Math.max(0.005, 0.08 * env));
          sp.mat.opacity = env;
        }

        const rScaleA = 0.28 + t * 1.15;
        ringA.scale.set(rScaleA, 1, rScaleA);
        ringA.position.y = t * 0.85;
        ringMatA.opacity = 0.84 * (1 - t);

        const tB = Math.max(0, (t - 0.18) / 0.82);
        const rScaleB = 0.2 + tB * 0.95;
        ringB.scale.set(rScaleB, 1, rScaleB);
        ringB.position.y = tB * 1.25;
        ringMatB.opacity = t > 0.18 ? 0.72 * (1 - tB) : 0;
      }
    });
  };

  const handleMatchEvent = (
    event: MatchEvent,
    board: BoardView,
    origin: BoardOrigin
  ): void => {
    const tilesById = new Map<string, TileView>();
    for (const tile of board.tiles) {
      tilesById.set(tile.id, tile);
    }
    const verticesById = new Map<string, VertexView>();
    for (const vertex of board.vertices) {
      verticesById.set(vertex.id, vertex);
    }
    const edgesById = new Map<string, EdgeView>();
    for (const edge of board.edges) {
      edgesById.set(edge.id, edge);
    }

    switch (event.type) {
      case "resources_distributed": {
        for (const tileId of event.payload.tileIds) {
          const tile = tilesById.get(tileId);
          if (!tile) continue;
          const pt = boardToWorld(tile.x, tile.y, origin);
          const terrain = resolveTileTerrain(tile);
          triggerResourceOrbs(
            new THREE.Vector3(pt.x, LAND_SURFACE_Y + 0.28, pt.z),
            terrain,
            4
          );
        }
        break;
      }

      case "fog_tile_revealed": {
        const tile = tilesById.get(event.payload.tileId);
        if (!tile) break;
        const pt = boardToWorld(tile.x, tile.y, origin);
        triggerFogReveal(
          new THREE.Vector3(pt.x, FOG_CLOUD_Y, pt.z),
          event.payload.terrain
        );
        break;
      }

      case "ship_moved": {
        const fromEdge = edgesById.get(event.payload.fromEdgeId);
        const toEdge = edgesById.get(event.payload.toEdgeId);
        if (!fromEdge || !toEdge) break;
        const fromPos = computeEdgeMidpoint(fromEdge, verticesById, origin, SHIP_WATER_Y);
        const toPos = computeEdgeMidpoint(toEdge, verticesById, origin, SHIP_WATER_Y);
        if (!fromPos || !toPos) break;
        const color: PlayerColor = toEdge.color ?? fromEdge.color ?? "blue";
        const isWarship =
          toEdge.routeType === "warship" || fromEdge.routeType === "warship";
        triggerShipSail(fromPos, toPos, color, isWarship);
        break;
      }

      case "fortress_attacked": {
        const vertex = verticesById.get(event.payload.vertexId);
        if (!vertex) break;
        const pt = boardToWorld(vertex.x, vertex.y, origin);
        const worldPos = new THREE.Vector3(pt.x, BUILDING_BASE_Y + 0.36, pt.z);
        triggerCannonFlash(worldPos);
        if (event.payload.defeated) {
          triggerWonderSparks(new THREE.Vector3(pt.x, BUILDING_BASE_Y + 0.15, pt.z));
        }
        break;
      }

      case "pirate_fleet_attacked": {
        const tile = tilesById.get(event.payload.tileId);
        if (!tile) break;
        const pt = boardToWorld(tile.x, tile.y, origin);
        triggerCannonFlash(new THREE.Vector3(pt.x, SHIP_WATER_Y + 0.35, pt.z));
        break;
      }

      case "wonder_claimed":
      case "wonder_level_built": {
        const vertex = verticesById.get(event.payload.vertexId);
        if (!vertex) break;
        const pt = boardToWorld(vertex.x, vertex.y, origin);
        triggerWonderSparks(new THREE.Vector3(pt.x, BUILDING_BASE_Y + 0.18, pt.z));
        break;
      }

      case "scenario_reward_claimed": {
        const marker = board.scenarioMarkers?.find((m) => m.id === event.payload.markerId);
        if (!marker) break;
        if ("vertexId" in marker) {
          const vertex = verticesById.get(marker.vertexId);
          if (!vertex) break;
          const pt = boardToWorld(vertex.x, vertex.y, origin);
          triggerWonderSparks(new THREE.Vector3(pt.x, BUILDING_BASE_Y + 0.2, pt.z));
        } else {
          const edge = edgesById.get(marker.edgeId);
          if (!edge) break;
          const mid = computeEdgeMidpoint(edge, verticesById, origin, WATER_LEVEL_Y + 0.16);
          if (mid) {
            triggerWonderSparks(mid);
          }
        }
        break;
      }

      default:
        break;
    }
  };

  const update = (elapsedSec: number, deltaSec: number): void => {
    const dt = Math.min(0.1, Math.max(0, deltaSec));

    // Step active piece drop-in animations
    for (let i = dropIns.length - 1; i >= 0; i -= 1) {
      const anim = dropIns[i];
      if (!anim) continue;
      anim.elapsed += dt;
      const t = Math.min(1, anim.elapsed / anim.duration);
      const bounce = easeOutBackBounce(t);
      anim.object.position.y = anim.targetY + anim.startOffsetY * (1 - bounce);

      if (!anim.rippleSpawned && t >= 0.38) {
        anim.rippleSpawned = true;
        const worldPos = new THREE.Vector3();
        anim.object.getWorldPosition(worldPos);
        worldPos.y = anim.targetY + 0.025;
        const isWater = anim.targetY <= SHIP_WATER_Y + 0.05;
        spawnRippleRing(
          worldPos,
          isWater ? WADA.nileBlue.num : WADA.ivoryBuff.num,
          isWater ? 0.62 : 0.44,
          0.42,
          0.65
        );
      }

      if (t >= 1) {
        anim.object.position.y = anim.targetY;
        dropIns.splice(i, 1);
      }
    }

    // Step active transient particle effects
    for (let i = activeEffects.length - 1; i >= 0; i -= 1) {
      const fx = activeEffects[i];
      if (!fx) continue;
      fx.elapsed += dt;
      const t = Math.min(1, fx.elapsed / fx.duration);
      fx.step(t, dt, elapsedSec);

      if (fx.elapsed >= fx.duration) {
        fxRoot.remove(fx.root);
        for (const mat of fx.ownedMaterials) {
          mat.dispose();
        }
        activeEffects.splice(i, 1);
      }
    }
  };

  const dispose = (): void => {
    for (const anim of dropIns) {
      anim.object.position.y = anim.targetY;
    }
    dropIns.length = 0;

    for (const fx of activeEffects) {
      fxRoot.remove(fx.root);
      for (const mat of fx.ownedMaterials) {
        mat.dispose();
      }
    }
    activeEffects.length = 0;

    scene.remove(fxRoot);
    sphereGeo.dispose();
    puffGeo.dispose();
    sparkGeo.dispose();
    ringGeo.dispose();
    boxGeo.dispose();
    coneGeo.dispose();
  };

  return {
    triggerDropIn,
    triggerShipSail,
    triggerFogReveal,
    triggerResourceOrbs,
    triggerCannonFlash,
    triggerWonderSparks,
    handleMatchEvent,
    update,
    dispose
  };
}
