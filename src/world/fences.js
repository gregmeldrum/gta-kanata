import * as THREE from 'three';
import { createCedarFenceTexture, createPvcFenceTexture } from './textures.js';

function hashId(id) {
  const s = String(id);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function polylineLength(points) {
  let len = 0;
  for (let i = 0; i < points.length - 1; i++) {
    len += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
  }
  return len;
}

function subdividePolyline(points, maxSegLen = 8) {
  if (points.length < 2) return points;
  const out = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(len / maxSegLen));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
    }
  }
  return out;
}

function appendFenceWall(positions, uvs, points, height, getHeight) {
  const pts = subdividePolyline(points, 8);
  let dist = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[i + 1];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.15) continue;

    // 1 texture bay ≈ 2.4m wide
    const u0 = dist / 2.4;
    const u1 = (dist + segLen) / 2.4;
    dist += segLen;

    const y0 = getHeight(x0, z0);
    const y1 = getHeight(x1, z1);
    const bot0 = y0 - 0.25;
    const bot1 = y1 - 0.25;
    const top0 = y0 + height;
    const top1 = y1 + height;

    positions.push(
      x0, bot0, z0,
      x0, top0, z0,
      x1, top1, z1,

      x0, bot0, z0,
      x1, top1, z1,
      x1, bot1, z1
    );

    uvs.push(
      u0, 0,
      u0, 1,
      u1, 1,

      u0, 0,
      u1, 1,
      u1, 0
    );
  }
}

/**
 * Renders City of Ottawa surveyed Urban Fences draped across Bridlewood's 3D
 * terrain. Groups touching fence polylines into connected runs so each fence
 * stays consistently cedar or off-white PVC, and strips isolated < 3.5m stubs.
 */
export function buildFences(fencesData, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'fences';

  const list = (fencesData?.fences || []).filter((f) => f.points && f.points.length >= 2);
  const n = list.length;
  if (!n) return { group, count: 0 };

  // Union-Find to group touching/adjacent fence polylines (within ~1.2m) into continuous runs
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;

  function find(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }

  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  }

  // Spatial hash of endpoints (checking 3x3 neighbor cells catches all touches within ~1.2m)
  const cellSize = 1.4;
  const grid = new Map();
  const addPointToGrid = (x, z, idx) => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const key = `${cx + dx},${cz + dz}`;
        const bucket = grid.get(key);
        if (bucket) {
          for (let k = 0; k < bucket.length; k++) {
            const other = bucket[k];
            if ((x - other.x) ** 2 + (z - other.z) ** 2 <= 1.3 * 1.3) {
              union(idx, other.idx);
            }
          }
        }
      }
    }
    const ownKey = `${cx},${cz}`;
    let own = grid.get(ownKey);
    if (!own) {
      own = [];
      grid.set(ownKey, own);
    }
    own.push({ x, z, idx });
  };

  const lengths = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pts = list[i].points;
    lengths[i] = polylineLength(pts);
    addPointToGrid(pts[0][0], pts[0][1], i);
    const last = pts[pts.length - 1];
    addPointToGrid(last[0], last[1], i);
  }

  // Sum total length per connected fence run so we can drop isolated < 3.5m stubs
  const compLen = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    compLen.set(root, (compLen.get(root) || 0) + lengths[i]);
  }

  const cedarPos = [];
  const cedarUV = [];
  const pvcPos = [];
  const pvcUV = [];
  let kept = 0;

  for (let i = 0; i < n; i++) {
    const root = find(i);
    if ((compLen.get(root) || 0) < 3.5) continue;

    // One consistent material per connected fence run
    const r = hashId(list[root].id);
    const isPvc = r > 0.72; // ~28% slightly off-white PVC, ~72% weathered cedar
    const height = isPvc ? 1.85 : 1.78;

    if (isPvc) {
      appendFenceWall(pvcPos, pvcUV, list[i].points, height, getHeight);
    } else {
      appendFenceWall(cedarPos, cedarUV, list[i].points, height, getHeight);
    }
    kept++;
  }

  if (cedarPos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(cedarPos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(cedarUV, 2));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      map: createCedarFenceTexture(),
      roughness: 0.9,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  if (pvcPos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pvcPos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(pvcUV, 2));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      map: createPvcFenceTexture(),
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return { group, count: kept };
}
