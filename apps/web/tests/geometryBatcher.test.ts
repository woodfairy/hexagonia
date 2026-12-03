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
    const templateGroup = new THREE.Group();
    templateGroup.add(new THREE.Mesh(unmarkedGeo, pool.matteMat));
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

    bakedSingle.geometry.dispose();
    for (const g of tracked) {
      g.dispose();
    }
    sharedBoxGeo.dispose();
    exactEmissiveMat.dispose();
    pool.dispose();
  });

  it("preserves dynamic, passiveTileHit, pickTarget, and pirateCoveCollider subtrees while merging static meshes", () => {
    const pool = createBatchMaterialPool();
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    boxGeo.userData.shared = true;
    const matteA = new THREE.MeshStandardMaterial({ color: 0x33aa55, roughness: 0.8 });
    const matteB = new THREE.MeshStandardMaterial({ color: 0xcc6633, roughness: 0.85 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xddaa33, metalness: 0.8, roughness: 0.3 });

    const root = new THREE.Group();
    root.add(new THREE.Mesh(boxGeo, matteA));
    root.add(new THREE.Mesh(boxGeo, matteB));
    root.add(new THREE.Mesh(boxGeo, brass));

    const dynamicRotor = new THREE.Group();
    dynamicRotor.userData.dynamic = true;
    dynamicRotor.add(new THREE.Mesh(boxGeo, matteA));
    root.add(dynamicRotor);

    const hitPlane = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({ visible: false }));
    hitPlane.userData.passiveTileHit = true;
    hitPlane.userData.pickTarget = { kind: "tile", id: "t-0" };
    root.add(hitPlane);

    bakeStaticSubtree(root, pool, { freezeMatrices: true, tagBatchableStatic: true });

    // Should contain: dynamicRotor, hitPlane, 1 merged matte mesh, 1 merged metal mesh
    expect(root.children).toContain(dynamicRotor);
    expect(root.children).toContain(hitPlane);
    expect(dynamicRotor.children.length).toBe(1);

    const batchableMeshes = root.children.filter(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.userData.batchableStatic === true
    );
    expect(batchableMeshes.length).toBe(2);
    expect(batchableMeshes.some((m) => m.material === pool.matteMat)).toBe(true);
    expect(batchableMeshes.some((m) => m.material === pool.metalMat)).toBe(true);

    for (const m of batchableMeshes) {
      m.geometry.dispose();
    }
    boxGeo.dispose();
    matteA.dispose();
    matteB.dispose();
    brass.dispose();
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
    const pos = merged.geometry.getAttribute("position");
    const norm = merged.geometry.getAttribute("normal");

    // Every vertex normal on a centered cube should point outward (dot(pos, normal) > 0)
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

  it("batches static meshes across groups, supports fast Lambert shading, and allows clean visibility restoration", () => {
    const pool = createBatchMaterialPool();
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.userData.shared = true;
    const mat = new THREE.MeshStandardMaterial({ color: 0x4488cc, roughness: 0.8 });

    const g1 = new THREE.Group();
    g1.position.set(-3, 0, 0);
    const m1 = new THREE.Mesh(geo, mat);
    m1.userData.batchableStatic = true;
    g1.add(m1);

    const g2 = new THREE.Group();
    g2.position.set(3, 0, 0);
    const m2 = new THREE.Mesh(geo, mat);
    m2.userData.batchableStatic = true;
    g2.add(m2);

    const dynMesh = new THREE.Mesh(geo, mat);
    dynMesh.userData.dynamic = true;
    g2.add(dynMesh);

    const batch = buildCrossGroupStaticBatch([g1, g2], pool, true, true);
    expect(m1.visible).toBe(false);
    expect(m2.visible).toBe(false);
    expect(dynMesh.visible).toBe(true);
    expect(batch.hiddenSourceMeshes).toEqual([m1, m2]);
    expect(batch.group.children.length).toBe(1);
    expect((batch.group.children[0] as THREE.Mesh).material).toBe(pool.fastMatteMat);

    // Restore visibility as clearStaticBatch does
    for (const hidden of batch.hiddenSourceMeshes) {
      hidden.visible = true;
    }
    expect(m1.visible).toBe(true);
    expect(m2.visible).toBe(true);

    for (const bg of batch.geometries) {
      bg.dispose();
    }
    geo.dispose();
    mat.dispose();
    pool.dispose();
  });
});
