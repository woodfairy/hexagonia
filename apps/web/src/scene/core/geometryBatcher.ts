import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface BatchMaterialPool {
  readonly matteMat: THREE.MeshStandardMaterial;
  readonly metalMat: THREE.MeshStandardMaterial;
  readonly fastMatteMat: THREE.MeshLambertMaterial;
  readonly fastMetalMat: THREE.MeshLambertMaterial;
  dispose(): void;
}

export function createBatchMaterialPool(): BatchMaterialPool {
  const matteMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.05
  });
  matteMat.userData.shared = true;

  const metalMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.8
  });
  metalMat.userData.shared = true;

  const fastMatteMat = new THREE.MeshLambertMaterial({
    vertexColors: true
  });
  fastMatteMat.userData.shared = true;

  const fastMetalMat = new THREE.MeshLambertMaterial({
    vertexColors: true
  });
  fastMetalMat.userData.shared = true;

  return {
    matteMat,
    metalMat,
    fastMatteMat,
    fastMetalMat,
    dispose(): void {
      matteMat.dispose();
      metalMat.dispose();
      fastMatteMat.dispose();
      fastMetalMat.dispose();
    }
  };
}

function isSkippedSubtree(node: THREE.Object3D): boolean {
  if (!node.visible) {
    return true;
  }
  const ud = node.userData;
  return (
    ud.dynamic === true ||
    ud.passiveTileHit === true ||
    ud.pickTarget !== undefined ||
    ud.pirateCoveCollider === true
  );
}

function flipTriangleWinding(geo: THREE.BufferGeometry): void {
  const index = geo.getIndex();
  if (index) {
    const arr = index.array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1]!;
      arr[i + 1] = arr[i + 2]!;
      arr[i + 2] = tmp;
    }
    index.needsUpdate = true;
    return;
  }

  for (const attrName of Object.keys(geo.attributes)) {
    const attr = geo.getAttribute(attrName);
    if (!(attr instanceof THREE.BufferAttribute)) {
      continue;
    }
    const itemSize = attr.itemSize;
    const arr = attr.array as Float32Array;
    for (let tri = 0; tri + 2 < attr.count; tri += 3) {
      const b1 = (tri + 1) * itemSize;
      const b2 = (tri + 2) * itemSize;
      for (let k = 0; k < itemSize; k += 1) {
        const tmp = arr[b1 + k]!;
        arr[b1 + k] = arr[b2 + k]!;
        arr[b2 + k] = tmp;
      }
    }
    attr.needsUpdate = true;
  }
}

function ensureSequentialIndex(geo: THREE.BufferGeometry): void {
  if (geo.getIndex() !== null) {
    return;
  }
  const pos = geo.getAttribute("position");
  if (!pos) {
    return;
  }
  const count = pos.count;
  const indices = count <= 65535 ? new Uint16Array(count) : new Uint32Array(count);
  for (let i = 0; i < count; i += 1) {
    indices[i] = i;
  }
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
}

function canBakeIntoVertexColors(
  mat: THREE.Material,
  pool: BatchMaterialPool
): "matte" | "metal" | null {
  if (mat === pool.matteMat || mat === pool.fastMatteMat) {
    return "matte";
  }
  if (mat === pool.metalMat || mat === pool.fastMetalMat) {
    return "metal";
  }
  if (!(mat instanceof THREE.MeshStandardMaterial)) {
    return null;
  }
  if (
    mat.map !== null ||
    mat.alphaMap !== null ||
    mat.normalMap !== null ||
    mat.bumpMap !== null ||
    mat.transparent ||
    mat.opacity < 0.999 ||
    mat.side !== THREE.FrontSide
  ) {
    return null;
  }
  const hasEmissive =
    mat.emissiveIntensity > 0.001 &&
    (mat.emissive.r > 0.001 || mat.emissive.g > 0.001 || mat.emissive.b > 0.001);
  if (hasEmissive) {
    return null;
  }
  return mat.metalness >= 0.35 ? "metal" : "matte";
}

function prepareVertexColoredGeometry(
  srcGeo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  mat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial
): THREE.BufferGeometry | null {
  let geo = srcGeo.clone();
  geo.userData = {};
  geo.clearGroups();

  const detNegative = relMatrix.determinant() < 0;
  const flatShaded = mat instanceof THREE.MeshStandardMaterial && mat.flatShading;

  if (flatShaded) {
    if (geo.getIndex() !== null) {
      const nonIdx = geo.toNonIndexed();
      nonIdx.userData = {};
      geo.dispose();
      geo = nonIdx;
    }
    geo.applyMatrix4(relMatrix);
    if (detNegative) {
      flipTriangleWinding(geo);
    }
    geo.computeVertexNormals();
    ensureSequentialIndex(geo);
  } else {
    if (detNegative) {
      flipTriangleWinding(geo);
    }
    geo.applyMatrix4(relMatrix);
    if (!geo.getAttribute("normal")) {
      geo.computeVertexNormals();
    }
    ensureSequentialIndex(geo);
  }

  const pos = geo.getAttribute("position");
  if (!pos || pos.count === 0) {
    geo.dispose();
    return null;
  }

  const vertexCount = pos.count;
  const cr = mat.color.r;
  const cg = mat.color.g;
  const cb = mat.color.b;

  const existingColor = geo.getAttribute("color");
  const colorArray = new Float32Array(vertexCount * 3);
  if (existingColor && mat.vertexColors) {
    for (let i = 0; i < vertexCount; i += 1) {
      colorArray[i * 3] = existingColor.getX(i) * cr;
      colorArray[i * 3 + 1] = existingColor.getY(i) * cg;
      colorArray[i * 3 + 2] = existingColor.getZ(i) * cb;
    }
  } else {
    for (let i = 0; i < vertexCount; i += 1) {
      colorArray[i * 3] = cr;
      colorArray[i * 3 + 1] = cg;
      colorArray[i * 3 + 2] = cb;
    }
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colorArray, 3));

  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== "position" && attrName !== "normal" && attrName !== "color") {
      geo.deleteAttribute(attrName);
    }
  }

  return geo;
}

function prepareExactMaterialGeometry(
  srcGeo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  mat: THREE.Material
): THREE.BufferGeometry | null {
  let geo = srcGeo.clone();
  geo.userData = {};
  geo.clearGroups();

  const detNegative = relMatrix.determinant() < 0;
  const flatShaded = mat instanceof THREE.MeshStandardMaterial && mat.flatShading;

  if (flatShaded) {
    if (geo.getIndex() !== null) {
      const nonIdx = geo.toNonIndexed();
      nonIdx.userData = {};
      geo.dispose();
      geo = nonIdx;
    }
    geo.applyMatrix4(relMatrix);
    if (detNegative) {
      flipTriangleWinding(geo);
    }
    geo.computeVertexNormals();
    ensureSequentialIndex(geo);
  } else {
    if (detNegative) {
      flipTriangleWinding(geo);
    }
    geo.applyMatrix4(relMatrix);
    if (!geo.getAttribute("normal")) {
      geo.computeVertexNormals();
    }
    ensureSequentialIndex(geo);
  }

  const pos = geo.getAttribute("position");
  if (!pos || pos.count === 0) {
    geo.dispose();
    return null;
  }

  const needsUv = Boolean(
    ("map" in mat && mat.map) || ("alphaMap" in mat && mat.alphaMap)
  );
  const needsColor = Boolean(mat.vertexColors);

  if (needsUv && !geo.getAttribute("uv")) {
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  if (needsColor && !geo.getAttribute("color")) {
    const ones = new Float32Array(pos.count * 3);
    ones.fill(1);
    geo.setAttribute("color", new THREE.Float32BufferAttribute(ones, 3));
  }

  for (const attrName of Object.keys(geo.attributes)) {
    const keep =
      attrName === "position" ||
      attrName === "normal" ||
      (needsUv && attrName === "uv") ||
      (needsColor && attrName === "color");
    if (!keep) {
      geo.deleteAttribute(attrName);
    }
  }

  return geo;
}

interface ExactMatBucket {
  geos: THREE.BufferGeometry[];
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
}

export interface BakeSubtreeOptions {
  markGeometryShared?: boolean;
  freezeMatrices?: boolean;
  tagBatchableStatic?: boolean;
  trackedGeometries?: THREE.BufferGeometry[];
}

/**
 * Merges all static single-material Meshes inside `root` into minimal draw calls:
 * - Opaque untextured non-emissive MeshStandardMaterials collapse into 1 matte + 1 metallic vertex-colored mesh
 * - Emissive, textured, double-sided, or transparent meshes collapse into 1 mesh per unique Material
 * Preserves any child subtree marked with `userData.dynamic === true`, `passiveTileHit`, or `pickTarget`.
 */
export function bakeStaticSubtree(
  root: THREE.Group,
  pool: BatchMaterialPool,
  options: BakeSubtreeOptions = {}
): THREE.Group {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();

  const matteGeos: THREE.BufferGeometry[] = [];
  let matteCast = false;
  let matteReceive = false;

  const metalGeos: THREE.BufferGeometry[] = [];
  let metalCast = false;
  let metalReceive = false;

  const exactBuckets = new Map<THREE.Material, ExactMatBucket>();
  const removableMeshes: THREE.Mesh[] = [];

  const visit = (node: THREE.Object3D): void => {
    if (node !== root && isSkippedSubtree(node)) {
      return;
    }

    if (node instanceof THREE.Mesh && !Array.isArray(node.material) && node.material) {
      const mat = node.material;
      relMatrix.multiplyMatrices(invRoot, node.matrixWorld);

      const vcKind = canBakeIntoVertexColors(mat, pool);
      if (vcKind !== null && mat instanceof THREE.MeshStandardMaterial) {
        const prepared = prepareVertexColoredGeometry(node.geometry, relMatrix, mat);
        if (prepared) {
          if (vcKind === "matte") {
            matteGeos.push(prepared);
            matteCast = matteCast || node.castShadow;
            matteReceive = matteReceive || node.receiveShadow;
          } else {
            metalGeos.push(prepared);
            metalCast = metalCast || node.castShadow;
            metalReceive = metalReceive || node.receiveShadow;
          }
          removableMeshes.push(node);
        }
      } else {
        const prepared = prepareExactMaterialGeometry(node.geometry, relMatrix, mat);
        if (prepared) {
          let bucket = exactBuckets.get(mat);
          if (!bucket) {
            bucket = {
              geos: [],
              castShadow: false,
              receiveShadow: false,
              renderOrder: node.renderOrder
            };
            exactBuckets.set(mat, bucket);
          }
          bucket.geos.push(prepared);
          bucket.castShadow = bucket.castShadow || node.castShadow;
          bucket.receiveShadow = bucket.receiveShadow || node.receiveShadow;
          removableMeshes.push(node);
        }
      }
    }

    for (const child of node.children) {
      visit(child);
    }
  };

  visit(root);

  if (removableMeshes.length === 0) {
    return root;
  }

  // Remove original unmerged meshes and dispose non-shared temporary geometries
  const nonSharedGeosToDispose = new Set<THREE.BufferGeometry>();
  for (const mesh of removableMeshes) {
    if (mesh.geometry && !mesh.geometry.userData.shared) {
      nonSharedGeosToDispose.add(mesh.geometry);
    }
    mesh.parent?.remove(mesh);
  }
  for (const g of nonSharedGeosToDispose) {
    g.dispose();
  }

  // Prune empty intermediate static Groups
  const pruneEmptyGroups = (parent: THREE.Object3D): void => {
    for (let i = parent.children.length - 1; i >= 0; i -= 1) {
      const child = parent.children[i];
      if (!child || isSkippedSubtree(child)) {
        continue;
      }
      pruneEmptyGroups(child);
      if (
        child instanceof THREE.Group &&
        child.children.length === 0 &&
        child.userData.dynamic !== true
      ) {
        parent.remove(child);
      }
    }
  };
  pruneEmptyGroups(root);

  const attachMerged = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    renderOrder = 0
  ): void => {
    if (geos.length === 0) {
      return;
    }
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (geos.length > 1) {
      for (const g of geos) {
        g.dispose();
      }
    }
    if (!merged) {
      return;
    }
    merged.computeBoundingSphere();
    if (options.markGeometryShared) {
      merged.userData.shared = true;
    }
    if (options.trackedGeometries) {
      options.trackedGeometries.push(merged);
    }

    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.renderOrder = renderOrder;
    if (options.tagBatchableStatic) {
      mesh.userData.batchableStatic = true;
    }
    if (options.freezeMatrices) {
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
    }
    root.add(mesh);
  };

  attachMerged(matteGeos, pool.matteMat, matteCast, matteReceive);
  attachMerged(metalGeos, pool.metalMat, metalCast, metalReceive);
  for (const [mat, bucket] of exactBuckets.entries()) {
    attachMerged(
      bucket.geos,
      mat,
      bucket.castShadow,
      bucket.receiveShadow,
      bucket.renderOrder
    );
  }

  return root;
}

/**
 * Shallow-clones a pre-baked template Group whose child Meshes all share `userData.shared = true`
 * geometries and materials, avoiding any per-instance geometry allocation or traversal overhead.
 */
export function cloneBakedTemplate(template: THREE.Group): THREE.Group {
  const clone = new THREE.Group();
  clone.name = template.name;
  clone.userData = { ...template.userData };

  for (const child of template.children) {
    if (child instanceof THREE.Mesh) {
      const m = new THREE.Mesh(child.geometry, child.material);
      m.position.copy(child.position);
      m.quaternion.copy(child.quaternion);
      m.scale.copy(child.scale);
      m.castShadow = child.castShadow;
      m.receiveShadow = child.receiveShadow;
      m.renderOrder = child.renderOrder;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      clone.add(m);
    } else {
      clone.add(child.clone(true));
    }
  }
  return clone;
}

/**
 * Builds a non-destructive board-level merged Group from static `batchableStatic` (or static child)
 * meshes across multiple positioned entity Groups (e.g. all tiles on the board, or all ports).
 * Returns the merged Group plus the list of owned BufferGeometries for clean disposal on rebuild.
 */
export function buildCrossGroupStaticBatch(
  sources: Iterable<THREE.Object3D>,
  pool: BatchMaterialPool,
  onlyTaggedBatchable = false,
  useFastShading = false
): { group: THREE.Group; geometries: THREE.BufferGeometry[]; hiddenSourceMeshes: THREE.Mesh[] } {
  const outGroup = new THREE.Group();
  outGroup.matrixAutoUpdate = false;
  outGroup.updateMatrix();

  const matteGeos: THREE.BufferGeometry[] = [];
  let matteCast = false;
  let matteReceive = false;

  const metalGeos: THREE.BufferGeometry[] = [];
  let metalCast = false;
  let metalReceive = false;

  const exactBuckets = new Map<THREE.Material, ExactMatBucket>();
  const hiddenSourceMeshes: THREE.Mesh[] = [];

  for (const srcRoot of sources) {
    if (!srcRoot.visible) {
      continue;
    }
    srcRoot.updateMatrixWorld(true);

    const visit = (node: THREE.Object3D): void => {
      if (node !== srcRoot && isSkippedSubtree(node)) {
        return;
      }
      if (
        node instanceof THREE.Mesh &&
        !Array.isArray(node.material) &&
        node.material &&
        (!onlyTaggedBatchable || node.userData.batchableStatic === true)
      ) {
        const mat = node.material;
        const vcKind = canBakeIntoVertexColors(mat, pool);
        if (
          vcKind !== null &&
          (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshLambertMaterial)
        ) {
          const prepared = prepareVertexColoredGeometry(node.geometry, node.matrixWorld, mat);
          if (prepared) {
            if (vcKind === "matte") {
              matteGeos.push(prepared);
              matteCast = matteCast || node.castShadow;
              matteReceive = matteReceive || node.receiveShadow;
            } else {
              metalGeos.push(prepared);
              metalCast = metalCast || node.castShadow;
              metalReceive = metalReceive || node.receiveShadow;
            }
            node.visible = false;
            hiddenSourceMeshes.push(node);
          }
        } else {
          const prepared = prepareExactMaterialGeometry(node.geometry, node.matrixWorld, mat);
          if (prepared) {
            let bucket = exactBuckets.get(mat);
            if (!bucket) {
              bucket = {
                geos: [],
                castShadow: false,
                receiveShadow: false,
                renderOrder: node.renderOrder
              };
              exactBuckets.set(mat, bucket);
            }
            bucket.geos.push(prepared);
            bucket.castShadow = bucket.castShadow || node.castShadow;
            bucket.receiveShadow = bucket.receiveShadow || node.receiveShadow;
            node.visible = false;
            hiddenSourceMeshes.push(node);
          }
        }
      }
      for (const child of node.children) {
        visit(child);
      }
    };

    visit(srcRoot);
  }

  const geometries: THREE.BufferGeometry[] = [];
  const attach = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    renderOrder = 0
  ): void => {
    if (geos.length === 0) {
      return;
    }
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (geos.length > 1) {
      for (const g of geos) {
        g.dispose();
      }
    }
    if (!merged) {
      return;
    }
    merged.computeBoundingSphere();
    geometries.push(merged);

    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.renderOrder = renderOrder;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    outGroup.add(mesh);
  };

  attach(
    matteGeos,
    useFastShading ? pool.fastMatteMat : pool.matteMat,
    matteCast,
    matteReceive
  );
  attach(
    metalGeos,
    useFastShading ? pool.fastMetalMat : pool.metalMat,
    metalCast,
    metalReceive
  );
  for (const [mat, bucket] of exactBuckets.entries()) {
    attach(bucket.geos, mat, bucket.castShadow, bucket.receiveShadow, bucket.renderOrder);
  }

  return { group: outGroup, geometries, hiddenSourceMeshes };
}
