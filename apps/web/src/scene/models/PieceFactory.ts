import * as THREE from "three";
import type { PlayerColor } from "@hexagonia/shared";
import {
  HEX_EDGE_LENGTH,
  PLAYER_PALETTES,
  type PieceFactoryContract
} from "../artSpec";
import {
  bakeStaticSubtree,
  cloneBakedTemplate,
  createBatchMaterialPool
} from "../core/geometryBatcher";
import { WADA, wadaRgba } from "../../theme/wadaPalette";

type GhostKind = "road" | "ship" | "settlement" | "city" | "port" | "fortress" | "wonder";

interface PlayerMaterialSet {
  roof: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  banner: THREE.MeshStandardMaterial;
  shield: THREE.MeshStandardMaterial;
  caravelSail: THREE.MeshStandardMaterial;
  warshipSail: THREE.MeshStandardMaterial;
  ghostSolid: THREE.MeshStandardMaterial;
  ghostTrim: THREE.MeshStandardMaterial;
}

function colorToHexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, "0")}`;
}

function createSailTexture(
  primaryHex: number,
  secondaryHex: number,
  isWarship: boolean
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

  const primary = colorToHexCss(primaryHex);
  const secondary = colorToHexCss(secondaryHex);

  // Warm woven Wada washi sailcloth base
  ctx.fillStyle = isWarship ? primary : WADA.sulpherYellow.hex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle woven linen horizontal & vertical grain
  ctx.strokeStyle = isWarship ? "rgba(245,236,194,0.09)" : "rgba(75,51,23,0.08)";
  ctx.lineWidth = 2;
  for (let y = 16; y < 256; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  for (let x = 24; x < 256; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }

  if (isWarship) {
    // Bold reinforced border bands
    ctx.fillStyle = secondary;
    ctx.fillRect(0, 0, 256, 20);
    ctx.fillRect(0, 236, 256, 20);
    ctx.fillRect(0, 0, 18, 256);
    ctx.fillRect(238, 0, 18, 256);

    // Iconic Nordic/heraldic cross emblem in Sulpher Yellow & Yellow Ocher trim
    ctx.fillStyle = WADA.sulpherYellow.hex;
    ctx.fillRect(104, 20, 48, 216);
    ctx.fillRect(18, 102, 220, 48);

    ctx.strokeStyle = WADA.yellowOcher.hex;
    ctx.lineWidth = 6;
    ctx.strokeRect(104, 20, 48, 216);
    ctx.strokeRect(18, 102, 220, 48);

    // Center heraldic shield diamond
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.moveTo(128, 86);
    ctx.lineTo(166, 126);
    ctx.lineTo(128, 166);
    ctx.lineTo(90, 126);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = WADA.naplesYellow.hex;
    ctx.lineWidth = 5;
    ctx.stroke();
  } else {
    // Caravel broad vivid player-color horizontal field + trim stripes
    ctx.fillStyle = primary;
    ctx.fillRect(0, 44, 256, 168);

    // Upper & lower secondary heraldic bands
    ctx.fillStyle = secondary;
    ctx.fillRect(0, 34, 256, 14);
    ctx.fillRect(0, 208, 256, 14);

    // Center Sulpher Yellow nautical compass diamond emblem
    ctx.fillStyle = WADA.sulpherYellow.hex;
    ctx.beginPath();
    ctx.moveTo(128, 76);
    ctx.lineTo(170, 128);
    ctx.lineTo(128, 180);
    ctx.lineTo(86, 128);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.moveTo(128, 96);
    ctx.lineTo(152, 128);
    ctx.lineTo(128, 160);
    ctx.lineTo(104, 128);
    ctx.closePath();
    ctx.fill();

    // Fine stitched border
    ctx.strokeStyle = wadaRgba(WADA.vandykeBrown, 0.28);
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 240, 240);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Builds a gracefully curved billowing square sail geometry facing +X (bow forward).
 * Local Y spans [-height/2, +height/2], local Z spans [-width/2, +width/2],
 * and X bulges forward (+X) to catch the wind.
 */
function createBillowingSailGeometry(
  width: number,
  height: number,
  bulge: number
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 10, 8);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i); // along width
      const py = pos.getY(i); // along height
      const nx = px / (width * 0.5);
      const ny = py / (height * 0.5);
      const horizCurve = Math.max(0, 1 - nx * nx * 0.65);
      const vertCurve = Math.max(0, 1 - ny * ny);
      const belly = bulge * horizCurve * Math.pow(vertCurve, 0.72);
      // Slight taper narrower at top yardarm
      const taper = 1 - Math.max(0, ny) * 0.14;
      pos.setXYZ(i, px * taper, py, belly);
    }
    pos.needsUpdate = true;
  }
  // Rotate so sail width lies along Z and billowing belly projects along +X (ship forward)
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a real sculpted boat hull extending along local +X (pointed bow at +halfLen,
 * curved stern at -halfLen, flat keel at y=0, extruded up to deck height).
 */
function createBoatHullGeometry(
  length: number,
  beam: number,
  depth: number
): THREE.BufferGeometry {
  const halfLen = length * 0.5;
  const halfBeam = beam * 0.5;
  const shape = new THREE.Shape();

  // Shape defined in XY; we will rotate -PI/2 around X so shape X stays +X and shape Y maps to -Z
  shape.moveTo(halfLen, 0); // pointed bow
  shape.bezierCurveTo(
    halfLen * 0.62,
    halfBeam * 0.92,
    halfLen * 0.12,
    halfBeam,
    -halfLen * 0.45,
    halfBeam * 0.92
  );
  shape.quadraticCurveTo(-halfLen * 0.92, halfBeam * 0.82, -halfLen, halfBeam * 0.48);
  shape.lineTo(-halfLen, -halfBeam * 0.48);
  shape.quadraticCurveTo(-halfLen * 0.92, -halfBeam * 0.82, -halfLen * 0.45, -halfBeam * 0.92);
  shape.bezierCurveTo(
    halfLen * 0.12,
    -halfBeam,
    halfLen * 0.62,
    -halfBeam * 0.92,
    halfLen,
    0
  );

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.24,
    bevelSize: beam * 0.08,
    bevelSegments: 2,
    curveSegments: 14
  });

  // Rotate so extrusion goes upward along +Y, and flare upper hull slightly wider than keel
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
      const t = (py - minY) / spanY; // 0 at keel, 1 at gunwale
      // Taper keel narrower and add gentle sheer lift toward bow and stern
      const flare = 0.68 + 0.36 * Math.pow(t, 0.7);
      const longNorm = px / Math.max(0.001, halfLen);
      const sheerLift = (longNorm * longNorm) * depth * 0.36 * t;
      const bowRake = longNorm > 0 ? longNorm * t * length * 0.05 : 0;
      pos.setXYZ(i, px + bowRake, py - minY + sheerLift, pz * flare);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a pitched gable roof prism centered at X=0, Z=0, base at Y=0, peak at Y=height.
 * Ridge runs along local X axis.
 */
function createGableRoofGeometry(
  lengthX: number,
  widthZ: number,
  heightY: number
): THREE.BufferGeometry {
  const halfW = widthZ * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, 0);
  shape.lineTo(halfW, 0);
  shape.lineTo(0, heightY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: lengthX,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 1
  });
  geo.translate(0, 0, -lengthX * 0.5);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a swallowtail pennant shape extending along local -X (streaming aft) or +X.
 */
function createPennantGeometry(length: number, height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, height * 0.5);
  shape.lineTo(-length, height * 0.28);
  shape.lineTo(-length * 0.76, 0);
  shape.lineTo(-length, -height * 0.28);
  shape.lineTo(0, -height * 0.5);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape, 2);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const wave = Math.sin((px / Math.max(0.01, length)) * Math.PI * 1.6) * height * 0.14;
      pos.setZ(i, wave);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a triangular jib staysail geometry in the XY plane.
 */
function createJibSailGeometry(baseLen: number, height: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(baseLen, 0.04);
  shape.lineTo(0.02, height);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape, 3);
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const u = px / Math.max(0.01, baseLen);
      const v = py / Math.max(0.01, height);
      const puff = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.045;
      pos.setZ(i, puff);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds sculpted V-shaped wake foam arc hugging the waterline.
 */
function createWakeArcGeometry(length: number, spread: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(length * 0.54, 0);
  shape.quadraticCurveTo(0, spread * 0.72, -length * 0.58, spread);
  shape.lineTo(-length * 0.62, spread * 0.82);
  shape.quadraticCurveTo(-length * 0.02, spread * 0.54, length * 0.44, 0);
  shape.quadraticCurveTo(-length * 0.02, -spread * 0.54, -length * 0.62, -spread * 0.82);
  shape.lineTo(-length * 0.58, -spread);
  shape.quadraticCurveTo(0, -spread * 0.72, length * 0.54, 0);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape, 10);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function enableShadows(root: THREE.Object3D, cast = true, receive = true): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mat = obj.material;
      const isTransparent = !Array.isArray(mat) && Boolean(mat.transparent);
      obj.castShadow = cast && !isTransparent;
      obj.receiveShadow = receive && !isTransparent;
    }
  });
}

export function createPieceFactory(): PieceFactoryContract {
  const trackedGeometries: THREE.BufferGeometry[] = [];
  const trackedMaterials: THREE.Material[] = [];
  const trackedTextures: THREE.Texture[] = [];
  const batchPool = createBatchMaterialPool();
  const templateCache = new Map<string, THREE.Group>();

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

  // Shared tactile neutral materials (Sanzo Wada stone, washi plaster, umber/walnut timber, ocher brass)
  const warmStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.ivoryBuff.num,
      roughness: 0.86,
      metalness: 0.04
    })
  );
  const cobbleStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.warmGray.num,
      roughness: 0.9,
      metalness: 0.04
    })
  );
  const castleStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.ecru.num,
      roughness: 0.84,
      metalness: 0.05
    })
  );
  const darkSlateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.slateColor.num,
      roughness: 0.88,
      metalness: 0.08
    })
  );
  const plasterWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.sulpherYellow.num,
      roughness: 0.88,
      metalness: 0.02
    })
  );
  const walnutTimberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.vandykeBrown.num,
      roughness: 0.78,
      metalness: 0.04
    })
  );
  const oakHullMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.paleRawUmber.num,
      roughness: 0.72,
      metalness: 0.06
    })
  );
  const darkOakMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.vandykeBrown.num,
      roughness: 0.7,
      metalness: 0.1
    })
  );
  const deckPlankMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.isabellaColor.num,
      roughness: 0.82,
      metalness: 0.04
    })
  );
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.yellowOcher.num,
      roughness: 0.3,
      metalness: 0.84
    })
  );
  const bronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.rawSienna.num,
      roughness: 0.36,
      metalness: 0.78
    })
  );
  const windowGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.naplesYellow.num,
      emissive: WADA.yellowOrange.num,
      emissiveIntensity: 1.25,
      roughness: 0.24,
      metalness: 0.1
    })
  );
  const jibCanvasMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.sulpherYellow.num,
      roughness: 0.84,
      metalness: 0.02,
      side: THREE.DoubleSide
    })
  );
  const wakeFoamMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.nileBlue.num,
      emissive: WADA.veniceGreen.num,
      emissiveIntensity: 0.15,
      transparent: true,
      opacity: 0.68,
      roughness: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const ghostRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: WADA.naplesYellow.num,
      emissive: WADA.yellowOcher.num,
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.84,
      roughness: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );

  // Per-player cached materials
  const playerMatCache = new Map<PlayerColor, PlayerMaterialSet>();
  const getPlayerMaterials = (color: PlayerColor): PlayerMaterialSet => {
    const existing = playerMatCache.get(color);
    if (existing) {
      return existing;
    }

    const palette = PLAYER_PALETTES[color];
    const caravelTex = createSailTexture(palette.primary, palette.secondary, false);
    const warshipTex = createSailTexture(palette.primary, palette.secondary, true);
    if (caravelTex) trackTex(caravelTex);
    if (warshipTex) trackTex(warshipTex);

    const set: PlayerMaterialSet = {
      roof: trackMat(
        new THREE.MeshStandardMaterial({
          color: palette.primary,
          roughness: 0.6,
          metalness: 0.07
        })
      ),
      trim: trackMat(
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
      ),
      shield: trackMat(
        new THREE.MeshStandardMaterial({
          color: palette.primary,
          roughness: 0.46,
          metalness: 0.2
        })
      ),
      caravelSail: trackMat(
        new THREE.MeshStandardMaterial({
          color: caravelTex ? 0xffffff : palette.primary,
          ...(caravelTex ? { map: caravelTex } : {}),
          roughness: 0.78,
          metalness: 0.03,
          side: THREE.DoubleSide
        })
      ),
      warshipSail: trackMat(
        new THREE.MeshStandardMaterial({
          color: warshipTex ? 0xffffff : palette.primary,
          ...(warshipTex ? { map: warshipTex } : {}),
          roughness: 0.76,
          metalness: 0.04,
          side: THREE.DoubleSide
        })
      ),
      ghostSolid: trackMat(
        new THREE.MeshStandardMaterial({
          color: palette.primary,
          emissive: palette.primary,
          emissiveIntensity: 0.58,
          transparent: true,
          opacity: 0.44,
          roughness: 0.22,
          metalness: 0.12,
          depthWrite: false
        })
      ),
      ghostTrim: trackMat(
        new THREE.MeshStandardMaterial({
          color: WADA.naplesYellow.num,
          emissive: palette.primary,
          emissiveIntensity: 0.85,
          transparent: true,
          opacity: 0.72,
          roughness: 0.2,
          depthWrite: false,
          side: THREE.DoubleSide
        })
      )
    };

    playerMatCache.set(color, set);
    return set;
  };

  // Shared reusable primitives & sculpted geometries
  const unitBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const unitCylGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 12));
  const unitConeGeo = trackGeo(new THREE.ConeGeometry(1, 1, 12));
  const unitSphereGeo = trackGeo(new THREE.SphereGeometry(1, 10, 8));
  const unitRingGeo = trackGeo(new THREE.RingGeometry(0.76, 1.0, 28));
  unitRingGeo.rotateX(-Math.PI / 2);

  // Cottage & Castle geometries
  const settlementRoofGeo = trackGeo(createGableRoofGeometry(0.43, 0.36, 0.2));
  const cityKeepRoofGeo = trackGeo(new THREE.ConeGeometry(0.285, 0.28, 4));
  cityKeepRoofGeo.rotateY(Math.PI / 4);
  const cityWingRoofGeo = trackGeo(createGableRoofGeometry(0.26, 0.24, 0.15));
  const smallPennantGeo = trackGeo(createPennantGeometry(0.16, 0.075));
  const mediumPennantGeo = trackGeo(createPennantGeometry(0.24, 0.1));
  const battlePennantGeo = trackGeo(createPennantGeometry(0.34, 0.11));

  // Ship & Warship sculpted geometries
  const caravelHullGeo = trackGeo(createBoatHullGeometry(0.98, 0.29, 0.155));
  const caravelDeckGeo = trackGeo(createBoatHullGeometry(0.84, 0.23, 0.03));
  const caravelSailGeo = trackGeo(createBillowingSailGeometry(0.46, 0.36, 0.135));
  const caravelJibGeo = trackGeo(createJibSailGeometry(0.36, 0.44));
  const caravelWakeGeo = trackGeo(createWakeArcGeometry(1.06, 0.24));

  const warshipHullGeo = trackGeo(createBoatHullGeometry(1.16, 0.36, 0.19));
  const warshipDeckGeo = trackGeo(createBoatHullGeometry(1.0, 0.29, 0.035));
  const warshipMainSailGeo = trackGeo(createBillowingSailGeometry(0.5, 0.34, 0.15));
  const warshipTopSailGeo = trackGeo(createBillowingSailGeometry(0.38, 0.22, 0.11));
  const warshipForeSailGeo = trackGeo(createBillowingSailGeometry(0.42, 0.3, 0.13));
  const warshipWakeGeo = trackGeo(createWakeArcGeometry(1.28, 0.3));
  const shieldDiscGeo = trackGeo(new THREE.CylinderGeometry(0.052, 0.052, 0.018, 12));
  shieldDiscGeo.rotateX(Math.PI / 2);

  // Road milestone pennant
  const milestonePennantGeo = trackGeo(createPennantGeometry(0.14, 0.068));

  const createRoad = (color: PlayerColor, length: number): THREE.Group => {
    const group = new THREE.Group();
    group.name = `piece-road-${color}`;
    const pMats = getPlayerMaterials(color);
    const span = Math.max(0.46, length * 0.78);

    // Chamfered stone roadbed sitting flush at y = 0 (slight foundation skirt to -0.015)
    const stoneBase = new THREE.Mesh(unitBoxGeo, warmStoneMat);
    stoneBase.scale.set(span, 0.06, 0.23);
    stoneBase.position.set(0, 0.018, 0);
    group.add(stoneBase);

    // Chamfered dark walnut timber curb rails along both sides
    for (const side of [-1, 1] as const) {
      const curb = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
      curb.scale.set(span * 0.99, 0.048, 0.036);
      curb.position.set(0, 0.044, side * 0.105);
      group.add(curb);
    }

    // Center player-colored heraldic ridge runner stones so ownership reads cleanly from above
    const runner = new THREE.Mesh(unitBoxGeo, pMats.roof);
    runner.scale.set(span * 0.88, 0.022, 0.092);
    runner.position.set(0, 0.056, 0);
    group.add(runner);

    // Individual sculpted cobblestones flanking the central runner
    const cobbleCount = 6;
    const stepX = (span * 0.84) / cobbleCount;
    for (let i = 0; i < cobbleCount; i += 1) {
      const cx = -span * 0.42 + stepX * (i + 0.5);
      const isKeystone = i === 1 || i === 4;
      const stone = new THREE.Mesh(
        unitBoxGeo,
        isKeystone ? pMats.trim : i % 2 === 0 ? cobbleStoneMat : warmStoneMat
      );
      stone.scale.set(stepX * 0.76, 0.028, isKeystone ? 0.15 : 0.165);
      stone.position.set(cx, 0.054 + (i % 2) * 0.004, 0);
      group.add(stone);
    }

    // Twin player-colored milestone banner posts near both ends (opposite sides)
    for (const endSign of [-1, 1] as const) {
      const postX = endSign * span * 0.36;
      const postZ = endSign * 0.125;

      const plinth = new THREE.Mesh(unitBoxGeo, warmStoneMat);
      plinth.scale.set(0.075, 0.095, 0.075);
      plinth.position.set(postX, 0.048, postZ);
      group.add(plinth);

      const cap = new THREE.Mesh(unitBoxGeo, pMats.roof);
      cap.scale.set(0.084, 0.026, 0.084);
      cap.position.set(postX, 0.104, postZ);
      group.add(cap);

      const pole = new THREE.Mesh(unitCylGeo, brassMat);
      pole.scale.set(0.011, 0.16, 0.011);
      pole.position.set(postX, 0.18, postZ);
      group.add(pole);

      const finial = new THREE.Mesh(unitSphereGeo, brassMat);
      finial.scale.setScalar(0.018);
      finial.position.set(postX, 0.265, postZ);
      group.add(finial);

      const pennant = new THREE.Mesh(milestonePennantGeo, pMats.banner);
      pennant.position.set(postX, 0.22, postZ);
      pennant.rotation.y = endSign > 0 ? 0 : Math.PI;
      pennant.userData.animateFlutter = true;
      group.add(pennant);
    }

    enableShadows(group);
    return group;
  };

  const createSettlement = (color: PlayerColor): THREE.Group => {
    const group = new THREE.Group();
    group.name = `piece-settlement-${color}`;
    const pMats = getPlayerMaterials(color);

    // Warm limestone foundation plinth (slight -0.03 skirt for snug terrain seating)
    const foundation = new THREE.Mesh(unitBoxGeo, warmStoneMat);
    foundation.scale.set(0.42, 0.11, 0.34);
    foundation.position.set(0, 0.025, 0);
    group.add(foundation);

    // Cream half-timbered plaster walls
    const body = new THREE.Mesh(unitBoxGeo, plasterWallMat);
    body.scale.set(0.36, 0.21, 0.28);
    body.position.set(0, 0.185, 0);
    group.add(body);

    // Corner dark walnut timber framing posts
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const post = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
        post.scale.set(0.034, 0.22, 0.034);
        post.position.set(sx * 0.175, 0.185, sz * 0.135);
        group.add(post);
      }
    }

    // Horizontal half-timber belly band & gable trim beams
    const midBand = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
    midBand.scale.set(0.376, 0.026, 0.296);
    midBand.position.set(0, 0.185, 0);
    group.add(midBand);

    const eaveBand = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
    eaveBand.scale.set(0.382, 0.024, 0.302);
    eaveBand.position.set(0, 0.285, 0);
    group.add(eaveBand);

    // Front timber porch & warm recessed oak door
    const step = new THREE.Mesh(unitBoxGeo, cobbleStoneMat);
    step.scale.set(0.14, 0.045, 0.09);
    step.position.set(0, 0.028, 0.185);
    group.add(step);

    const door = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
    door.scale.set(0.085, 0.13, 0.025);
    door.position.set(0, 0.145, 0.142);
    group.add(door);

    const porchRoof = new THREE.Mesh(unitBoxGeo, pMats.trim);
    porchRoof.scale.set(0.15, 0.022, 0.1);
    porchRoof.position.set(0, 0.228, 0.175);
    porchRoof.rotation.x = 0.28;
    group.add(porchRoof);

    for (const sx of [-1, 1] as const) {
      const porchPost = new THREE.Mesh(unitCylGeo, walnutTimberMat);
      porchPost.scale.set(0.014, 0.17, 0.014);
      porchPost.position.set(sx * 0.058, 0.135, 0.205);
      group.add(porchPost);
    }

    // Warm glowing amber casement windows (front sides + both gables + rear)
    const windowPositions: Array<{ pos: [number, number, number]; scale: [number, number, number] }> = [
      { pos: [-0.11, 0.22, 0.142], scale: [0.056, 0.058, 0.016] },
      { pos: [0.11, 0.22, 0.142], scale: [0.056, 0.058, 0.016] },
      { pos: [-0.182, 0.22, 0], scale: [0.016, 0.06, 0.068] },
      { pos: [0.182, 0.22, 0], scale: [0.016, 0.06, 0.068] },
      { pos: [0, 0.215, -0.142], scale: [0.082, 0.06, 0.016] }
    ];
    for (const w of windowPositions) {
      const frame = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
      frame.scale.set(w.scale[0] + 0.014, w.scale[1] + 0.014, w.scale[2] + 0.008);
      frame.position.set(w.pos[0], w.pos[1], w.pos[2]);
      group.add(frame);

      const pane = new THREE.Mesh(unitBoxGeo, windowGlowMat);
      pane.scale.set(w.scale[0], w.scale[1], w.scale[2] + 0.012);
      pane.position.set(w.pos[0], w.pos[1], w.pos[2]);
      group.add(pane);
    }

    // Vivid pitched player-colored tiled roof
    const roof = new THREE.Mesh(settlementRoofGeo, pMats.roof);
    roof.position.set(0, 0.285, 0);
    group.add(roof);

    // Secondary colored roof ridge beam
    const ridge = new THREE.Mesh(unitBoxGeo, pMats.trim);
    ridge.scale.set(0.45, 0.03, 0.036);
    ridge.position.set(0, 0.488, 0);
    group.add(ridge);

    // Stone chimney rising through back roof slope
    const chimney = new THREE.Mesh(unitBoxGeo, warmStoneMat);
    chimney.scale.set(0.072, 0.21, 0.072);
    chimney.position.set(-0.11, 0.41, -0.075);
    group.add(chimney);

    const chimneyCap = new THREE.Mesh(unitBoxGeo, darkSlateMat);
    chimneyCap.scale.set(0.09, 0.025, 0.09);
    chimneyCap.position.set(-0.11, 0.52, -0.075);
    group.add(chimneyCap);

    // Fluttering player-colored roof pennant on brass pole
    const pole = new THREE.Mesh(unitCylGeo, brassMat);
    pole.scale.set(0.011, 0.18, 0.011);
    pole.position.set(0.14, 0.56, 0);
    group.add(pole);

    const finial = new THREE.Mesh(unitSphereGeo, brassMat);
    finial.scale.setScalar(0.018);
    finial.position.set(0.14, 0.655, 0);
    group.add(finial);

    const pennant = new THREE.Mesh(smallPennantGeo, pMats.banner);
    pennant.position.set(0.14, 0.61, 0);
    pennant.userData.animateFlutter = true;
    group.add(pennant);

    enableShadows(group);
    return group;
  };

  const createCity = (color: PlayerColor): THREE.Group => {
    const group = new THREE.Group();
    group.name = `piece-city-${color}`;
    const pMats = getPlayerMaterials(color);

    // Broad raised fortified stone bastion terrace (~1.65x taller & wider than settlement)
    const bastion = new THREE.Mesh(unitBoxGeo, castleStoneMat);
    bastion.scale.set(0.66, 0.14, 0.54);
    bastion.position.set(0, 0.035, 0);
    group.add(bastion);

    const bastionTrim = new THREE.Mesh(unitBoxGeo, warmStoneMat);
    bastionTrim.scale.set(0.69, 0.028, 0.57);
    bastionTrim.position.set(0, 0.105, 0);
    group.add(bastionTrim);

    // Crenelated curtain wall & merlons around perimeter
    const wallH = 0.16;
    const frontWall = new THREE.Mesh(unitBoxGeo, castleStoneMat);
    frontWall.scale.set(0.6, 0.14, 0.055);
    frontWall.position.set(0, 0.17, 0.22);
    group.add(frontWall);

    const backWall = new THREE.Mesh(unitBoxGeo, castleStoneMat);
    backWall.scale.set(0.6, wallH, 0.055);
    backWall.position.set(0, 0.18, -0.22);
    group.add(backWall);

    // Merlons along front & back battlements
    for (let i = -2; i <= 2; i += 1) {
      for (const sz of [-1, 1] as const) {
        const merlon = new THREE.Mesh(unitBoxGeo, warmStoneMat);
        merlon.scale.set(0.055, 0.042, 0.062);
        merlon.position.set(i * 0.115, 0.265, sz * 0.22);
        group.add(merlon);
      }
    }

    // Arched fortified oak portcullis gatehouse at front center
    const gateFrame = new THREE.Mesh(unitBoxGeo, warmStoneMat);
    gateFrame.scale.set(0.18, 0.2, 0.09);
    gateFrame.position.set(0, 0.2, 0.245);
    group.add(gateFrame);

    const gateDoor = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
    gateDoor.scale.set(0.11, 0.14, 0.04);
    gateDoor.position.set(0, 0.17, 0.28);
    group.add(gateDoor);

    const gateCrest = new THREE.Mesh(unitBoxGeo, pMats.roof);
    gateCrest.scale.set(0.12, 0.036, 0.025);
    gateCrest.position.set(0, 0.265, 0.292);
    group.add(gateCrest);

    // Imposing tall central stone Keep
    const keep = new THREE.Mesh(unitBoxGeo, warmStoneMat);
    keep.scale.set(0.34, 0.48, 0.3);
    keep.position.set(-0.04, 0.34, -0.02);
    group.add(keep);

    // Keep upper machicolation stone cornice
    const cornice = new THREE.Mesh(unitBoxGeo, castleStoneMat);
    cornice.scale.set(0.38, 0.045, 0.34);
    cornice.position.set(-0.04, 0.575, -0.02);
    group.add(cornice);

    // Keep glowing arched hall windows on all 4 facades
    const keepWindows: Array<{ pos: [number, number, number]; scale: [number, number, number] }> = [
      { pos: [-0.04, 0.44, 0.135], scale: [0.065, 0.1, 0.018] },
      { pos: [-0.04, 0.44, -0.175], scale: [0.065, 0.1, 0.018] },
      { pos: [-0.215, 0.44, -0.02], scale: [0.018, 0.1, 0.065] },
      { pos: [0.135, 0.44, -0.02], scale: [0.018, 0.1, 0.065] }
    ];
    for (const kw of keepWindows) {
      const win = new THREE.Mesh(unitBoxGeo, windowGlowMat);
      win.scale.set(kw.scale[0], kw.scale[1], kw.scale[2]);
      win.position.set(kw.pos[0], kw.pos[1], kw.pos[2]);
      group.add(win);
    }

    // Vivid steep player-colored hipped citadel roof crowning the keep
    const keepRoof = new THREE.Mesh(cityKeepRoofGeo, pMats.roof);
    keepRoof.position.set(-0.04, 0.735, -0.02);
    group.add(keepRoof);

    // Attached noble hall wing on the right side for rich asymmetric castle silhouette
    const hallBody = new THREE.Mesh(unitBoxGeo, plasterWallMat);
    hallBody.scale.set(0.22, 0.24, 0.22);
    hallBody.position.set(0.18, 0.23, 0.02);
    group.add(hallBody);

    const hallWindow = new THREE.Mesh(unitBoxGeo, windowGlowMat);
    hallWindow.scale.set(0.065, 0.065, 0.018);
    hallWindow.position.set(0.18, 0.25, 0.135);
    group.add(hallWindow);

    const hallRoof = new THREE.Mesh(cityWingRoofGeo, pMats.roof);
    hallRoof.position.set(0.18, 0.35, 0.02);
    group.add(hallRoof);

    // Two flanking cylindrical stone corner turrets with steep player-colored conical spires
    const turretCoords: Array<[number, number, number]> = [
      [-0.26, 0.44, 0.18],
      [0.25, 0.48, -0.17]
    ];
    for (const [tx, th, tz] of turretCoords) {
      const tower = new THREE.Mesh(unitCylGeo, castleStoneMat);
      tower.scale.set(0.095, th, 0.095);
      tower.position.set(tx, 0.1 + th * 0.5, tz);
      group.add(tower);

      const collar = new THREE.Mesh(unitCylGeo, warmStoneMat);
      collar.scale.set(0.112, 0.04, 0.112);
      collar.position.set(tx, 0.1 + th, tz);
      group.add(collar);

      const spire = new THREE.Mesh(unitConeGeo, pMats.roof);
      spire.scale.set(0.125, 0.24, 0.125);
      spire.position.set(tx, 0.1 + th + 0.13, tz);
      group.add(spire);

      const spireTip = new THREE.Mesh(unitSphereGeo, brassMat);
      spireTip.scale.setScalar(0.018);
      spireTip.position.set(tx, 0.1 + th + 0.255, tz);
      group.add(spireTip);

      // Tiny warm glowing slit window on turret
      const slit = new THREE.Mesh(unitBoxGeo, windowGlowMat);
      slit.scale.set(0.026, 0.062, 0.026);
      slit.position.set(tx, 0.1 + th * 0.68, tz + (tz > 0 ? 0.09 : -0.09));
      group.add(slit);
    }

    // Tall brass flagpole atop the central keep flying a vivid swallowtail banner
    const flagpole = new THREE.Mesh(unitCylGeo, brassMat);
    flagpole.scale.set(0.014, 0.27, 0.014);
    flagpole.position.set(-0.04, 0.96, -0.02);
    group.add(flagpole);

    const orb = new THREE.Mesh(unitSphereGeo, brassMat);
    orb.scale.setScalar(0.024);
    orb.position.set(-0.04, 1.1, -0.02);
    group.add(orb);

    const banner = new THREE.Mesh(mediumPennantGeo, pMats.banner);
    banner.position.set(-0.04, 1.03, -0.02);
    banner.userData.animateFlutter = true;
    group.add(banner);

    enableShadows(group);
    return group;
  };

  const createShip = (color: PlayerColor): THREE.Group => {
    const group = new THREE.Group();
    group.name = `piece-ship-${color}`;
    group.userData.animateBob = true;
    const pMats = getPlayerMaterials(color);

    // Graceful curved wooden caravel hull oriented along +X
    const hull = new THREE.Mesh(caravelHullGeo, oakHullMat);
    hull.position.set(0, -0.03, 0);
    group.add(hull);

    // Sun-bleached planked wooden deck nestled inside the gunwales
    const deck = new THREE.Mesh(caravelDeckGeo, deckPlankMat);
    deck.position.set(-0.01, 0.115, 0);
    group.add(deck);

    // Raised stern castle & dark walnut gunwale trim
    const sternCastle = new THREE.Mesh(unitBoxGeo, walnutTimberMat);
    sternCastle.scale.set(0.24, 0.095, 0.23);
    sternCastle.position.set(-0.33, 0.185, 0);
    group.add(sternCastle);

    const sternStripe = new THREE.Mesh(unitBoxGeo, pMats.roof);
    sternStripe.scale.set(0.25, 0.026, 0.245);
    sternStripe.position.set(-0.33, 0.215, 0);
    group.add(sternStripe);

    // Tiny glowing brass stern lantern
    const lanternCap = new THREE.Mesh(unitCylGeo, brassMat);
    lanternCap.scale.set(0.026, 0.06, 0.026);
    lanternCap.position.set(-0.46, 0.255, 0);
    group.add(lanternCap);

    const lanternGlass = new THREE.Mesh(unitSphereGeo, windowGlowMat);
    lanternGlass.scale.setScalar(0.024);
    lanternGlass.position.set(-0.46, 0.255, 0);
    group.add(lanternGlass);

    // Forward-raking wooden bowsprit spar
    const bowsprit = new THREE.Mesh(unitCylGeo, walnutTimberMat);
    bowsprit.scale.set(0.016, 0.34, 0.016);
    bowsprit.position.set(0.55, 0.22, 0);
    bowsprit.rotation.z = -1.16;
    group.add(bowsprit);

    // Central wooden mainmast + crow's nest + yardarms
    const mast = new THREE.Mesh(unitCylGeo, walnutTimberMat);
    mast.scale.set(0.022, 0.72, 0.022);
    mast.position.set(0.03, 0.45, 0);
    group.add(mast);

    const crowsNest = new THREE.Mesh(unitCylGeo, walnutTimberMat);
    crowsNest.scale.set(0.056, 0.05, 0.056);
    crowsNest.position.set(0.03, 0.62, 0);
    group.add(crowsNest);

    const topYard = new THREE.Mesh(unitCylGeo, walnutTimberMat);
    topYard.scale.set(0.014, 0.5, 0.014);
    topYard.position.set(0.05, 0.56, 0);
    topYard.rotation.x = Math.PI / 2;
    group.add(topYard);

    const lowYard = new THREE.Mesh(unitCylGeo, walnutTimberMat);
    lowYard.scale.set(0.012, 0.48, 0.012);
    lowYard.position.set(0.05, 0.22, 0);
    lowYard.rotation.x = Math.PI / 2;
    group.add(lowYard);

    // Full billowing curved canvas sail emblazoned with vivid player color + heraldic diamond
    const mainSail = new THREE.Mesh(caravelSailGeo, pMats.caravelSail);
    mainSail.position.set(0.06, 0.39, 0);
    group.add(mainSail);

    // Forward triangular jib staysail catching the breeze
    const jib = new THREE.Mesh(caravelJibGeo, jibCanvasMat);
    jib.position.set(0.18, 0.2, 0);
    group.add(jib);

    // Bright player-colored masthead pennant
    const pennant = new THREE.Mesh(mediumPennantGeo, pMats.banner);
    pennant.position.set(0.03, 0.79, 0);
    pennant.userData.animateFlutter = true;
    group.add(pennant);

    // Subtle white sculpted wake foam arcs along waterline
    const wake = new THREE.Mesh(caravelWakeGeo, wakeFoamMat);
    wake.position.set(0, 0.01, 0);
    group.add(wake);

    enableShadows(group);
    return group;
  };

  const createWarship = (color: PlayerColor): THREE.Group => {
    const group = new THREE.Group();
    group.name = `piece-warship-${color}`;
    group.userData.animateBob = true;
    const pMats = getPlayerMaterials(color);

    // Reinforced dark-oak galleon hull
    const hull = new THREE.Mesh(warshipHullGeo, darkOakMat);
    hull.position.set(0, -0.035, 0);
    group.add(hull);

    // Planked battle deck
    const deck = new THREE.Mesh(warshipDeckGeo, deckPlankMat);
    deck.position.set(-0.01, 0.145, 0);
    group.add(deck);

    // Armored bronze prow ram projecting forward from bow
    const prowRam = new THREE.Mesh(unitConeGeo, bronzeMat);
    prowRam.scale.set(0.058, 0.28, 0.058);
    prowRam.position.set(0.67, 0.09, 0);
    prowRam.rotation.z = -Math.PI / 2;
    group.add(prowRam);

    const bowsprit = new THREE.Mesh(unitCylGeo, darkOakMat);
    bowsprit.scale.set(0.019, 0.36, 0.019);
    bowsprit.position.set(0.62, 0.28, 0);
    bowsprit.rotation.z = -1.14;
    group.add(bowsprit);

    // Armored bronze stern castle with glowing admiral gallery windows
    const sternKeep = new THREE.Mesh(unitBoxGeo, darkOakMat);
    sternKeep.scale.set(0.3, 0.14, 0.29);
    sternKeep.position.set(-0.4, 0.23, 0);
    group.add(sternKeep);

    const sternTrim = new THREE.Mesh(unitBoxGeo, bronzeMat);
    sternTrim.scale.set(0.32, 0.026, 0.31);
    sternTrim.position.set(-0.4, 0.305, 0);
    group.add(sternTrim);

    const sternWindow = new THREE.Mesh(unitBoxGeo, windowGlowMat);
    sternWindow.scale.set(0.024, 0.068, 0.19);
    sternWindow.position.set(-0.552, 0.24, 0);
    group.add(sternWindow);

    // Rows of player-colored round heraldic shields along BOTH port & starboard bulwarks
    const shieldXs = [-0.26, -0.1, 0.06, 0.22, 0.36];
    for (const sx of shieldXs) {
      for (const side of [-1, 1] as const) {
        const zOff = side * (0.168 - Math.abs(sx) * 0.055);
        const shield = new THREE.Mesh(shieldDiscGeo, pMats.shield);
        shield.position.set(sx, 0.195, zOff);
        group.add(shield);

        const boss = new THREE.Mesh(unitSphereGeo, brassMat);
        boss.scale.setScalar(0.018);
        boss.position.set(sx, 0.195, zOff + side * 0.012);
        group.add(boss);
      }
    }

    // Miniature brass cannon barrels poking from gunports along both broadsides
    const cannonXs = [-0.18, 0.02, 0.22];
    for (const cx of cannonXs) {
      for (const side of [-1, 1] as const) {
        const cannon = new THREE.Mesh(unitCylGeo, brassMat);
        cannon.scale.set(0.017, 0.095, 0.017);
        cannon.position.set(cx, 0.125, side * 0.185);
        cannon.rotation.x = Math.PI / 2;
        group.add(cannon);
      }
    }

    // Twin masts: Foremast (+0.24) + tall Mainmast (-0.10)
    const mainMast = new THREE.Mesh(unitCylGeo, darkOakMat);
    mainMast.scale.set(0.025, 0.84, 0.025);
    mainMast.position.set(-0.1, 0.54, 0);
    group.add(mainMast);

    const mainNest = new THREE.Mesh(unitCylGeo, bronzeMat);
    mainNest.scale.set(0.062, 0.048, 0.062);
    mainNest.position.set(-0.1, 0.72, 0);
    group.add(mainNest);

    const mainLowerYard = new THREE.Mesh(unitCylGeo, darkOakMat);
    mainLowerYard.scale.set(0.015, 0.54, 0.015);
    mainLowerYard.position.set(-0.08, 0.56, 0);
    mainLowerYard.rotation.x = Math.PI / 2;
    group.add(mainLowerYard);

    const mainUpperYard = new THREE.Mesh(unitCylGeo, darkOakMat);
    mainUpperYard.scale.set(0.013, 0.42, 0.013);
    mainUpperYard.position.set(-0.08, 0.85, 0);
    mainUpperYard.rotation.x = Math.PI / 2;
    group.add(mainUpperYard);

    // Double billowing battle sails on mainmast (main sail + topsail)
    const mainSail = new THREE.Mesh(warshipMainSailGeo, pMats.warshipSail);
    mainSail.position.set(-0.07, 0.4, 0);
    group.add(mainSail);

    const topSail = new THREE.Mesh(warshipTopSailGeo, pMats.warshipSail);
    topSail.position.set(-0.07, 0.73, 0);
    group.add(topSail);

    // Foremast & billowing foresail
    const foreMast = new THREE.Mesh(unitCylGeo, darkOakMat);
    foreMast.scale.set(0.021, 0.66, 0.021);
    foreMast.position.set(0.24, 0.44, 0);
    group.add(foreMast);

    const foreYard = new THREE.Mesh(unitCylGeo, darkOakMat);
    foreYard.scale.set(0.013, 0.45, 0.013);
    foreYard.position.set(0.26, 0.57, 0);
    foreYard.rotation.x = Math.PI / 2;
    group.add(foreYard);

    const foreSail = new THREE.Mesh(warshipForeSailGeo, pMats.warshipSail);
    foreSail.position.set(0.27, 0.42, 0);
    group.add(foreSail);

    // Long vivid battle pennants on both masts
    const mainPennant = new THREE.Mesh(battlePennantGeo, pMats.banner);
    mainPennant.position.set(-0.1, 0.94, 0);
    mainPennant.userData.animateFlutter = true;
    group.add(mainPennant);

    const forePennant = new THREE.Mesh(smallPennantGeo, pMats.banner);
    forePennant.position.set(0.24, 0.75, 0);
    forePennant.userData.animateFlutter = true;
    group.add(forePennant);

    // Bold sculpted wake foam
    const wake = new THREE.Mesh(warshipWakeGeo, wakeFoamMat);
    wake.position.set(0, 0.012, 0);
    group.add(wake);

    enableShadows(group);
    return group;
  };

  const createPlacementGhost = (
    kind: GhostKind,
    color: PlayerColor,
    length?: number
  ): THREE.Group => {
    const group = new THREE.Group();
    group.name = `ghost-${kind}-${color}`;
    group.userData.animatePulse = true;
    group.userData.animRole = "placement_ghost";

    const pMats = getPlayerMaterials(color);
    const solidMat = pMats.ghostSolid;
    const rimMat = pMats.ghostTrim;

    if (kind === "road") {
      const span = Math.max(0.46, (length ?? HEX_EDGE_LENGTH) * 0.78);
      const slab = new THREE.Mesh(unitBoxGeo, solidMat);
      slab.scale.set(span, 0.07, 0.21);
      slab.position.set(0, 0.04, 0);
      group.add(slab);

      const strip = new THREE.Mesh(unitBoxGeo, rimMat);
      strip.scale.set(span * 0.94, 0.02, 0.075);
      strip.position.set(0, 0.082, 0);
      group.add(strip);

      const endGlowL = new THREE.Mesh(unitRingGeo, ghostRingMat);
      endGlowL.scale.setScalar(0.11);
      endGlowL.position.set(-span * 0.46, 0.02, 0);
      group.add(endGlowL);

      const endGlowR = new THREE.Mesh(unitRingGeo, ghostRingMat);
      endGlowR.scale.setScalar(0.11);
      endGlowR.position.set(span * 0.46, 0.02, 0);
      group.add(endGlowR);
    } else if (kind === "ship") {
      const hull = new THREE.Mesh(caravelHullGeo, solidMat);
      hull.position.set(0, -0.02, 0);
      group.add(hull);

      const sail = new THREE.Mesh(caravelSailGeo, rimMat);
      sail.position.set(0.05, 0.38, 0);
      group.add(sail);

      const ring = new THREE.Mesh(unitRingGeo, ghostRingMat);
      ring.scale.set(0.62, 1, 0.28);
      ring.position.set(0, 0.02, 0);
      group.add(ring);
    } else if (kind === "settlement") {
      const body = new THREE.Mesh(unitBoxGeo, solidMat);
      body.scale.set(0.36, 0.22, 0.28);
      body.position.set(0, 0.14, 0);
      group.add(body);

      const roof = new THREE.Mesh(settlementRoofGeo, rimMat);
      roof.position.set(0, 0.25, 0);
      group.add(roof);

      const ring = new THREE.Mesh(unitRingGeo, ghostRingMat);
      ring.scale.setScalar(0.34);
      ring.position.set(0, 0.02, 0);
      group.add(ring);
    } else if (kind === "city") {
      const base = new THREE.Mesh(unitBoxGeo, solidMat);
      base.scale.set(0.56, 0.2, 0.46);
      base.position.set(0, 0.1, 0);
      group.add(base);

      const keep = new THREE.Mesh(unitBoxGeo, solidMat);
      keep.scale.set(0.32, 0.42, 0.28);
      keep.position.set(-0.04, 0.36, 0);
      group.add(keep);

      const roof = new THREE.Mesh(cityKeepRoofGeo, rimMat);
      roof.position.set(-0.04, 0.7, 0);
      group.add(roof);

      const ring = new THREE.Mesh(unitRingGeo, ghostRingMat);
      ring.scale.setScalar(0.46);
      ring.position.set(0, 0.02, 0);
      group.add(ring);
    } else if (kind === "port") {
      const pier = new THREE.Mesh(unitBoxGeo, solidMat);
      pier.scale.set(0.46, 0.06, 0.18);
      pier.position.set(0, 0.06, 0);
      group.add(pier);

      const buoy = new THREE.Mesh(unitCylGeo, rimMat);
      buoy.scale.set(0.14, 0.12, 0.14);
      buoy.position.set(0, 0.18, 0);
      group.add(buoy);

      const ring = new THREE.Mesh(unitRingGeo, ghostRingMat);
      ring.scale.setScalar(0.36);
      ring.position.set(0, 0.02, 0);
      group.add(ring);
    } else if (kind === "fortress") {
      const ringOuter = new THREE.Mesh(unitRingGeo, ghostRingMat);
      ringOuter.scale.setScalar(0.56);
      ringOuter.position.set(0, 0.03, 0);
      group.add(ringOuter);

      const ringInner = new THREE.Mesh(unitRingGeo, rimMat);
      ringInner.scale.setScalar(0.38);
      ringInner.position.set(0, 0.04, 0);
      group.add(ringInner);

      const beacon = new THREE.Mesh(unitConeGeo, rimMat);
      beacon.scale.set(0.14, 0.32, 0.14);
      beacon.rotation.x = Math.PI;
      beacon.position.set(0, 0.96, 0);
      group.add(beacon);
    } else {
      // "wonder"
      const plinth = new THREE.Mesh(unitCylGeo, solidMat);
      plinth.scale.set(0.34, 0.1, 0.34);
      plinth.position.set(0, 0.06, 0);
      group.add(plinth);

      const obelisk = new THREE.Mesh(unitConeGeo, rimMat);
      obelisk.scale.set(0.15, 0.62, 0.15);
      obelisk.position.set(0, 0.42, 0);
      group.add(obelisk);

      const ring = new THREE.Mesh(unitRingGeo, ghostRingMat);
      ring.scale.setScalar(0.48);
      ring.position.set(0, 0.02, 0);
      group.add(ring);
    }

    return group;
  };

  const getOrBakeTemplate = (cacheKey: string, buildFn: () => THREE.Group): THREE.Group => {
    let tpl = templateCache.get(cacheKey);
    if (!tpl) {
      tpl = bakeStaticSubtree(buildFn(), batchPool, {
        markGeometryShared: true,
        freezeMatrices: true,
        trackedGeometries
      });
      templateCache.set(cacheKey, tpl);
    }
    return cloneBakedTemplate(tpl);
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

    templateCache.clear();
    playerMatCache.clear();
    batchPool.dispose();
  };

  return {
    createRoad(color: PlayerColor, length: number): THREE.Group {
      const qLen = Math.round(length * 20) / 20;
      return getOrBakeTemplate(`road:${color}:${qLen}`, () => createRoad(color, qLen));
    },
    createSettlement(color: PlayerColor): THREE.Group {
      return getOrBakeTemplate(`settlement:${color}`, () => createSettlement(color));
    },
    createCity(color: PlayerColor): THREE.Group {
      return getOrBakeTemplate(`city:${color}`, () => createCity(color));
    },
    createShip(color: PlayerColor): THREE.Group {
      return getOrBakeTemplate(`ship:${color}`, () => createShip(color));
    },
    createWarship(color: PlayerColor): THREE.Group {
      return getOrBakeTemplate(`warship:${color}`, () => createWarship(color));
    },
    createPlacementGhost(
      kind: GhostKind,
      color: PlayerColor,
      length?: number
    ): THREE.Group {
      const qLen = length !== undefined ? Math.round(length * 20) / 20 : 0;
      return getOrBakeTemplate(`ghost:${kind}:${color}:${qLen}`, () =>
        createPlacementGhost(kind, color, length)
      );
    },
    dispose
  };
}
