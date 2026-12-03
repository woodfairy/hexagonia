import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface BatchMaterialPool {
  readonly fastLambertMat: THREE.MeshLambertMaterial;
  dispose(): void;
}

export function createBatchMaterialPool(): BatchMaterialPool {
  const fastLambertMat = new THREE.MeshLambertMaterial({
    vertexColors: true
  });
  fastLambertMat.userData.shared = true;

  return {
    fastLambertMat,
    dispose(): void {
      fastLambertMat.dispose();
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

function materialUsesTexture(mat: THREE.Material): boolean {
  const m = mat as unknown as Record<string, unknown>;
  return Boolean(
    m.map ||
      m.alphaMap ||
      m.normalMap ||
      m.bumpMap ||
      m.roughnessMap ||
      m.metalnessMap ||
      m.emissiveMap ||
      m.aoMap
  );
}

function canUseSoftwareLambertFallback(mat: THREE.Material): mat is THREE.MeshStandardMaterial {
  if (!(mat instanceof THREE.MeshStandardMaterial)) {
    return false;
  }
  if (
    materialUsesTexture(mat) ||
    mat.transparent ||
    mat.opacity < 0.999 ||
    mat.side !== THREE.FrontSide
  ) {
    return false;
  }
  const hasEmissive =
    mat.emissiveIntensity > 0.001 &&
    (mat.emissive.r > 0.001 || mat.emissive.g > 0.001 || mat.emissive.b > 0.001);
  return !hasEmissive;
}

function prepareSoftwareLambertGeometry(
  srcGeo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  mat: THREE.MeshStandardMaterial
): THREE.BufferGeometry | null {
  let geo = srcGeo.clone();
  geo.userData = {};
  geo.clearGroups();

  const detNegative = relMatrix.determinant() < 0;
  if (mat.flatShading) {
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
  const geo = srcGeo.clone();
  geo.userData = {};
  geo.clearGroups();

  const detNegative = relMatrix.determinant() < 0;
  if (detNegative) {
    flipTriangleWinding(geo);
  }
  geo.applyMatrix4(relMatrix);
  if (!geo.getAttribute("normal")) {
    geo.computeVertexNormals();
  }
  ensureSequentialIndex(geo);

  const pos = geo.getAttribute("position");
  if (!pos || pos.count === 0) {
    geo.dispose();
    return null;
  }

  const needsUv = materialUsesTexture(mat);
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
  material: THREE.Material;
  geos: THREE.BufferGeometry[];
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
}

function getExactBucketKey(
  mat: THREE.Material,
  castShadow: boolean,
  receiveShadow: boolean,
  renderOrder: number
): string {
  return `${mat.uuid}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}|${renderOrder}`;
}

export interface BakeSubtreeOptions {
  markGeometryShared?: boolean;
  freezeMatrices?: boolean;
  tagBatchableStatic?: boolean;
  trackedGeometries?: THREE.BufferGeometry[];
}

/**
 * Losslessly merges static single-material Meshes inside `root` that share the exact same
 * `(Material, castShadow, receiveShadow, renderOrder)` tuple — preserving 100% of original
 * Sanzo Wada PBR roughness, metalness, flatShading, emissive, textures, and shadow flags.
 * Preserves any child subtree marked with `userData.dynamic === true`, `passiveTileHit`, or `pickTarget`.
 */
export function bakeStaticSubtree(
  root: THREE.Group,
  _pool: BatchMaterialPool,
  options: BakeSubtreeOptions = {}
): THREE.Group {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();

  const exactBuckets = new Map<string, ExactMatBucket>();
  const removableMeshes: THREE.Mesh[] = [];

  const visit = (node: THREE.Object3D): void => {
    if (node !== root && isSkippedSubtree(node)) {
      return;
    }

    if (node instanceof THREE.Mesh && !Array.isArray(node.material) && node.material) {
      const mat = node.material;
      relMatrix.multiplyMatrices(invRoot, node.matrixWorld);
      const prepared = prepareExactMaterialGeometry(node.geometry, relMatrix, mat);
      if (prepared) {
        const key = getExactBucketKey(mat, node.castShadow, node.receiveShadow, node.renderOrder);
        let bucket = exactBuckets.get(key);
        if (!bucket) {
          bucket = {
            material: mat,
            geos: [],
            castShadow: node.castShadow,
            receiveShadow: node.receiveShadow,
            renderOrder: node.renderOrder
          };
          exactBuckets.set(key, bucket);
        }
        bucket.geos.push(prepared);
        removableMeshes.push(node);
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

  for (const bucket of exactBuckets.values()) {
    const geos = bucket.geos;
    if (geos.length === 0) {
      continue;
    }
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (geos.length > 1) {
      for (const g of geos) {
        g.dispose();
      }
    }
    if (!merged) {
      continue;
    }
    merged.computeBoundingSphere();
    if (options.markGeometryShared) {
      merged.userData.shared = true;
    }
    if (options.trackedGeometries) {
      options.trackedGeometries.push(merged);
    }

    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.renderOrder = bucket.renderOrder;
    if (options.tagBatchableStatic) {
      mesh.userData.batchableStatic = true;
    }
    if (options.freezeMatrices) {
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
    }
    root.add(mesh);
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
 * Builds a non-destructive board-level merged Group across multiple positioned entity Groups:
 * - On all hardware GPUs (`useSoftwareFallback = false`), merges strictly by exact
 *   `(Material, castShadow, receiveShadow, renderOrder)` with zero visual approximation.
 * - On CPU software rasterizers (`useSoftwareFallback = true`, e.g. SwiftShader/llvmpipe),
 *   collapses opaque untextured materials into a single vertex-colored `MeshLambertMaterial`.
 */
export function buildCrossGroupStaticBatch(
  sources: Iterable<THREE.Object3D>,
  pool: BatchMaterialPool,
  onlyTaggedBatchable = false,
  useSoftwareFallback = false
): { group: THREE.Group; geometries: THREE.BufferGeometry[]; hiddenSourceMeshes: THREE.Mesh[] } {
  const outGroup = new THREE.Group();
  outGroup.matrixAutoUpdate = false;
  outGroup.updateMatrix();

  const softwareGeos: THREE.BufferGeometry[] = [];
  const exactBuckets = new Map<string, ExactMatBucket>();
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
        if (useSoftwareFallback && canUseSoftwareLambertFallback(mat)) {
          const prepared = prepareSoftwareLambertGeometry(node.geometry, node.matrixWorld, mat);
          if (prepared) {
            softwareGeos.push(prepared);
            node.visible = false;
            hiddenSourceMeshes.push(node);
          }
        } else {
          const prepared = prepareExactMaterialGeometry(node.geometry, node.matrixWorld, mat);
          if (prepared) {
            const key = getExactBucketKey(
              mat,
              node.castShadow,
              node.receiveShadow,
              node.renderOrder
            );
            let bucket = exactBuckets.get(key);
            if (!bucket) {
              bucket = {
                material: mat,
                geos: [],
                castShadow: node.castShadow,
                receiveShadow: node.receiveShadow,
                renderOrder: node.renderOrder
              };
              exactBuckets.set(key, bucket);
            }
            bucket.geos.push(prepared);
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

  if (softwareGeos.length > 0) {
    attach(softwareGeos, pool.fastLambertMat, false, false, 0);
  }
  for (const bucket of exactBuckets.values()) {
    attach(
      bucket.geos,
      bucket.material,
      bucket.castShadow,
      bucket.receiveShadow,
      bucket.renderOrder
    );
  }

  return { group: outGroup, geometries, hiddenSourceMeshes };
}
