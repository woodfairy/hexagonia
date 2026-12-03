import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  bakeStaticSubtree,
  buildCrossGroupStaticBatch,
  cloneBakedTemplate,
  createBatchMaterialPool
} from "../src/scene/core/geometryBatcher";

describe("geometryBatcher", () => {
  it("isolates userData.shared across single-mesh and multi-mesh bakes without mutating source primitives", () => {
    const pool = createBatchMaterialPool();
    const sharedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    sharedBoxGeo.userData.shared = true;

    const exactEmissiveMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffaa00,
      emissiveIntensity: 1.0
    });
    exactEmissiveMat.userData.shared = true;

    // 1. Single-mesh bucket WITHOUT markGeometryShared: merged geometry must NOT inherit shared=true
    const singleGroup = new THREE.Group();
    const singleMesh = new THREE.Mesh(sharedBoxGeo, exactEmissiveMat);
    singleGroup.add(singleMesh);

    bakeStaticSubtree(singleGroup, pool);
    expect(singleGroup.children.length).toBe(1);
    const bakedSingle = singleGroup.children[0] as THREE.Mesh;
    expect(bakedSingle.geometry).not.toBe(sharedBoxGeo);
    expect(bakedSingle.geometry.userData.shared).toBeUndefined();
    expect(sharedBoxGeo.userData.shared).toBe(true);

    // 2. Unmarked source geometry WITH markGeometryShared=true: source userData must remain untouched
    const unmarkedGeo = new THREE.BoxGeometry(1, 1, 1);
    const templateMat = new THREE.MeshStandardMaterial({ color: 0xccaa66, roughness: 0.65 });
    const templateGroup = new THREE.Group();
    templateGroup.add(new THREE.Mesh(unmarkedGeo, templateMat));
    const tracked: THREE.BufferGeometry[] = [];

    bakeStaticSubtree(templateGroup, pool, {
      markGeometryShared: true,
      freezeMatrices: true,
      trackedGeometries: tracked
    });

    expect(unmarkedGeo.userData.shared).toBeUndefined();
    expect(tracked.length).toBe(1);
    expect(tracked[0]?.userData.shared).toBe(true);

    const cloned = cloneBakedTemplate(templateGroup);
    expect(cloned.children.length).toBe(1);
    expect((cloned.children[0] as THREE.Mesh).geometry).toBe(tracked[0]);
    expect((cloned.children[0] as THREE.Mesh).material).toBe(templateMat);

    bakedSingle.geometry.dispose();
    for (const g of tracked) {
      g.dispose();
    }
    sharedBoxGeo.dispose();
    exactEmissiveMat.dispose();
    templateMat.dispose();
    pool.dispose();
  });

  it("preserves exact PBR materials, separates castShadow/receiveShadow flags, and skips dynamic/collider subtrees", () => {
    const pool = createBatchMaterialPool();
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    boxGeo.userData.shared = true;

    const oasisWaterMat = new THREE.MeshStandardMaterial({
      color: 0x2299aa,
      roughness: 0.14,
      metalness: 0.18
    });
    const duneSandMat = new THREE.MeshStandardMaterial({
      color: 0xddcc99,
      roughness: 0.9,
      metalness: 0.02
    });

    const root = new THREE.Group();

    // Two sand dunes that cast and receive shadows -> must merge into 1 duneSandMat mesh with castShadow=true
    const duneA = new THREE.Mesh(boxGeo, duneSandMat);
    duneA.position.x = -1;
    duneA.castShadow = true;
    duneA.receiveShadow = true;
    const duneB = new THREE.Mesh(boxGeo, duneSandMat);
    duneB.position.x = 1;
    duneB.castShadow = true;
    duneB.receiveShadow = true;
    root.add(duneA, duneB);

    // Terrain ground using duneSandMat with castShadow=false -> must NEVER gain castShadow=true
    const ground = new THREE.Mesh(boxGeo, duneSandMat);
    ground.castShadow = false;
    ground.receiveShadow = true;
    root.add(ground);

    // Glossy oasis water -> must retain exact oasisWaterMat (roughness 0.14)
    const oasis = new THREE.Mesh(boxGeo, oasisWaterMat);
    oasis.castShadow = false;
    oasis.receiveShadow = true;
    root.add(oasis);

    const dynamicRotor = new THREE.Group();
    dynamicRotor.userData.dynamic = true;
    dynamicRotor.add(new THREE.Mesh(boxGeo, duneSandMat));
    root.add(dynamicRotor);

    const hitPlane = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({ visible: false }));
    hitPlane.userData.passiveTileHit = true;
    hitPlane.userData.pickTarget = { kind: "tile", id: "t-0" };
    root.add(hitPlane);

    bakeStaticSubtree(root, pool, { freezeMatrices: true, tagBatchableStatic: true });

    expect(root.children).toContain(dynamicRotor);
    expect(root.children).toContain(hitPlane);
    expect(dynamicRotor.children.length).toBe(1);

    const batchableMeshes = root.children.filter(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.userData.batchableStatic === true
    );
    // 3 exact buckets: (duneSandMat, cast=true, receive=true), (duneSandMat, cast=false, receive=true), (oasisWaterMat, cast=false, receive=true)
    expect(batchableMeshes.length).toBe(3);

    const waterMesh = batchableMeshes.find((m) => m.material === oasisWaterMat);
    expect(waterMesh).toBeDefined();
    expect((waterMesh?.material as THREE.MeshStandardMaterial).roughness).toBe(0.14);
    expect(waterMesh?.castShadow).toBe(false);

    const sandReceiveOnly = batchableMeshes.find(
      (m) => m.material === duneSandMat && !m.castShadow
    );
    const sandCaster = batchableMeshes.find(
      (m) => m.material === duneSandMat && m.castShadow
    );
    expect(sandReceiveOnly).toBeDefined();
    expect(sandReceiveOnly?.receiveShadow).toBe(true);
    expect(sandCaster).toBeDefined();
    expect(sandCaster?.geometry.getAttribute("position").count).toBe(48);

    for (const m of batchableMeshes) {
      m.geometry.dispose();
    }
    boxGeo.dispose();
    oasisWaterMat.dispose();
    duneSandMat.dispose();
    (hitPlane.material as THREE.Material).dispose();
    pool.dispose();
  });

  it("maintains outward-facing triangle winding under negative mirror scale", () => {
    const pool = createBatchMaterialPool();
    const boxGeo = new THREE.BoxGeometry(2, 2, 2);
    boxGeo.userData.shared = true;
    const flatMat = new THREE.MeshStandardMaterial({
      color: 0x8899aa,
      roughness: 0.8,
      flatShading: true
    });

    const group = new THREE.Group();
    const mirrored = new THREE.Mesh(boxGeo, flatMat);
    mirrored.scale.set(-1, 1, 1);
    group.add(mirrored);

    bakeStaticSubtree(group, pool);
    const merged = group.children[0] as THREE.Mesh;
    expect(merged.material).toBe(flatMat);
    const pos = merged.geometry.getAttribute("position");
    const norm = merged.geometry.getAttribute("normal");

    let outwardCount = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const dot =
        pos.getX(i) * norm.getX(i) +
        pos.getY(i) * norm.getY(i) +
        pos.getZ(i) * norm.getZ(i);
      if (dot > 0) {
        outwardCount += 1;
      }
    }
    expect(outwardCount).toBe(pos.count);

    merged.geometry.dispose();
    boxGeo.dispose();
    flatMat.dispose();
    pool.dispose();
  });

  it("batches cross-group meshes losslessly on hardware GPUs and supports software Lambert fallback", () => {
    const pool = createBatchMaterialPool();
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.userData.shared = true;
    const mat = new THREE.MeshStandardMaterial({ color: 0x4488cc, roughness: 0.32, metalness: 0.12 });

    const g1 = new THREE.Group();
    g1.position.set(-3, 0, 0);
    const m1 = new THREE.Mesh(geo, mat);
    m1.userData.batchableStatic = true;
    m1.castShadow = true;
    g1.add(m1);

    const g2 = new THREE.Group();
    g2.position.set(3, 0, 0);
    const m2 = new THREE.Mesh(geo, mat);
    m2.userData.batchableStatic = true;
    m2.castShadow = true;
    g2.add(m2);

    const dynMesh = new THREE.Mesh(geo, mat);
    dynMesh.userData.dynamic = true;
    g2.add(dynMesh);

    // 1. Default hardware GPU path: preserves exact `mat` and `castShadow = true`
    const hwBatch = buildCrossGroupStaticBatch([g1, g2], pool, true, false);
    expect(m1.visible).toBe(false);
    expect(m2.visible).toBe(false);
    expect(dynMesh.visible).toBe(true);
    expect(hwBatch.group.children.length).toBe(1);
    const hwMerged = hwBatch.group.children[0] as THREE.Mesh;
    expect(hwMerged.material).toBe(mat);
    expect(hwMerged.castShadow).toBe(true);

    for (const hidden of hwBatch.hiddenSourceMeshes) {
      hidden.visible = true;
    }
    for (const bg of hwBatch.geometries) {
      bg.dispose();
    }

    // 2. Software rasterizer fallback path: uses `pool.fastLambertMat`
    const swBatch = buildCrossGroupStaticBatch([g1, g2], pool, true, true);
    expect(swBatch.group.children.length).toBe(1);
    expect((swBatch.group.children[0] as THREE.Mesh).material).toBe(pool.fastLambertMat);

    for (const hidden of swBatch.hiddenSourceMeshes) {
      hidden.visible = true;
    }
    expect(m1.visible).toBe(true);
    expect(m2.visible).toBe(true);

    for (const bg of swBatch.geometries) {
      bg.dispose();
    }
    geo.dispose();
    mat.dispose();
    pool.dispose();
  });
});
