import * as THREE from 'three';
import { createAsphaltTexture } from './textures.js';
import { mergeAndDispose } from './mergeHelper.js';

const ROAD_SPECS = {
  primary: { width: 14, sidewalk: 3.4, y: 0.22, centerLine: 'yellow-double' },
  primary_link: { width: 8, sidewalk: 1.8, y: 0.21, centerLine: 'yellow-dash' },
  secondary: { width: 12, sidewalk: 3.0, y: 0.20, centerLine: 'yellow-double' },
  secondary_link: { width: 7.5, sidewalk: 1.6, y: 0.19, centerLine: 'none' },
  tertiary: { width: 9.5, sidewalk: 2.6, y: 0.18, centerLine: 'yellow-dash' },
  tertiary_link: { width: 6.5, sidewalk: 1.5, y: 0.17, centerLine: 'none' },
  unclassified: { width: 7.5, sidewalk: 2.0, y: 0.16, centerLine: 'white-dash' },
  residential: { width: 7.2, sidewalk: 2.2, y: 0.15, centerLine: 'none' },
  living_street: { width: 5.5, sidewalk: 1.4, y: 0.145, centerLine: 'none' },
  service: { width: 4.0, sidewalk: 0, y: 0.135, centerLine: 'none' },
  cycleway: { width: 2.4, sidewalk: 0, y: 0.09, centerLine: 'none', path: true },
  footway: { width: 1.8, sidewalk: 0, y: 0.085, centerLine: 'none', path: true },
  path: { width: 1.8, sidewalk: 0, y: 0.085, centerLine: 'none', path: true },
  pedestrian: { width: 2.8, sidewalk: 0, y: 0.09, centerLine: 'none', path: true },
  track: { width: 2.6, sidewalk: 0, y: 0.08, centerLine: 'none', path: true },
};

function subdividePolyline(points, maxSegLen = 14) {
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

function makeRibbon(points, width, yOffset, getHeight, uvScale = 0.08, lateralOffset = 0) {
  const pts = subdividePolyline(points, 14);
  const positions = [];
  const uvs = [];
  const indices = [];
  const halfW = width / 2;
  let dist = 0;

  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];

    if (i > 0) dist += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);

    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;

    const nx = -dz;
    const nz = dx;

    const cx = curr[0] + nx * lateralOffset;
    const cz = curr[1] + nz * lateralOffset;
    const lx = cx + nx * halfW;
    const lz = cz + nz * halfW;
    const rx = cx - nx * halfW;
    const rz = cz - nz * halfW;

    positions.push(lx, getHeight(lx, lz) + yOffset, lz);
    positions.push(rx, getHeight(rx, rz) + yOffset, rz);
    uvs.push(0, dist * uvScale, 1, dist * uvScale);

    if (i < pts.length - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeCrosswalkGeometry(points, yOffset, getHeight, crossingWidth = 2.6) {
  const positions = [];
  const indices = [];
  let vIdx = 0;
  const halfW = crossingWidth / 2;
  const barLen = 0.55;
  const barGap = 0.65;

  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 1.2) continue;

    const dx = (x1 - x0) / segLen;
    const dz = (z1 - z0) / segLen;
    const nx = -dz;
    const nz = dx;

    let d = 0.4;
    while (d < segLen - 0.4) {
      const dEnd = Math.min(d + barLen, segLen - 0.4);
      if (dEnd - d > 0.25) {
        const ax = x0 + dx * d;
        const az = z0 + dz * d;
        const bx = x0 + dx * dEnd;
        const bz = z0 + dz * dEnd;

        const aLx = ax + nx * halfW;
        const aLz = az + nz * halfW;
        const aRx = ax - nx * halfW;
        const aRz = az - nz * halfW;
        const bLx = bx + nx * halfW;
        const bLz = bz + nz * halfW;
        const bRx = bx - nx * halfW;
        const bRz = bz - nz * halfW;

        positions.push(aLx, getHeight(aLx, aLz) + yOffset, aLz);
        positions.push(aRx, getHeight(aRx, aRz) + yOffset, aRz);
        positions.push(bLx, getHeight(bLx, bLz) + yOffset, bLz);
        positions.push(bRx, getHeight(bRx, bRz) + yOffset, bRz);

        indices.push(vIdx, vIdx + 2, vIdx + 1, vIdx + 1, vIdx + 2, vIdx + 3);
        vIdx += 4;
      }
      d += barLen + barGap;
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeDashedLineGeometry(points, yOffset, getHeight, dashLen = 3.5, gapLen = 4.0, lineWidth = 0.22) {
  const positions = [];
  const indices = [];
  let vIdx = 0;
  const halfW = lineWidth / 2;

  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 1.5) continue;

    const dx = (x1 - x0) / segLen;
    const dz = (z1 - z0) / segLen;
    const nx = -dz;
    const nz = dx;

    let d = 0.5;
    while (d < segLen - 0.5) {
      const dEnd = Math.min(d + dashLen, segLen - 0.5);
      if (dEnd - d > 0.6) {
        const ax = x0 + dx * d;
        const az = z0 + dz * d;
        const bx = x0 + dx * dEnd;
        const bz = z0 + dz * dEnd;

        const aLx = ax + nx * halfW;
        const aLz = az + nz * halfW;
        const aRx = ax - nx * halfW;
        const aRz = az - nz * halfW;
        const bLx = bx + nx * halfW;
        const bLz = bz + nz * halfW;
        const bRx = bx - nx * halfW;
        const bRz = bz - nz * halfW;

        positions.push(aLx, getHeight(aLx, aLz) + yOffset, aLz);
        positions.push(aRx, getHeight(aRx, aRz) + yOffset, aRz);
        positions.push(bLx, getHeight(bLx, bLz) + yOffset, bLz);
        positions.push(bRx, getHeight(bRx, bRz) + yOffset, bRz);

        indices.push(vIdx, vIdx + 2, vIdx + 1, vIdx + 1, vIdx + 2, vIdx + 3);
        vIdx += 4;
      }
      d += dashLen + gapLen;
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function distSqPointToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return (px - ax) ** 2 + (pz - az) ** 2;
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const x = ax + dx * t;
  const z = az + dz * t;
  return (px - x) ** 2 + (pz - z) ** 2;
}

export function buildRoads(data, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'roads';

  const asphaltTex = createAsphaltTexture();
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.88,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });

  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xc7c9c3,
    roughness: 0.92,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const curbMat = new THREE.MeshStandardMaterial({
    color: 0x4e5259,
    roughness: 0.92,
    metalness: 0.03,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const pathMat = new THREE.MeshStandardMaterial({
    color: 0xbfb39e,
    roughness: 0.95,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const cycleMat = new THREE.MeshStandardMaterial({
    color: 0x4b5057,
    roughness: 0.9,
    metalness: 0.03,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const yellowLineMat = new THREE.MeshStandardMaterial({
    color: 0xebb134,
    roughness: 0.6,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -8,
    polygonOffsetUnits: -8,
  });

  const whiteLineMat = new THREE.MeshStandardMaterial({
    color: 0xe6e6e0,
    roughness: 0.6,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -8,
    polygonOffsetUnits: -8,
  });

  const buckets = new Map();
  const pushGeo = (mat, geo) => {
    if (!geo) return;
    let list = buckets.get(mat);
    if (!list) {
      list = [];
      buckets.set(mat, list);
    }
    list.push(geo);
  };

  // Precompute all separately mapped sidewalk/footway segments so roads tagged sidewalk=both/left/right
  // NEVER draw a duplicate attached sidewalk next to an already-mapped boulevard sidewalk or parallel path.
  const mappedSidewalkSegs = [];
  for (const r of data.roads || []) {
    const isMappedWalk =
      r.footway === 'sidewalk' ||
      (r.type === 'footway' && r.footway !== 'crossing');
    if (!isMappedWalk || !r.points || r.points.length < 2) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      mappedSidewalkSegs.push({
        ax,
        az,
        bx,
        bz,
        minX: Math.min(ax, bx) - 18,
        maxX: Math.max(ax, bx) + 18,
        minZ: Math.min(az, bz) - 18,
        maxZ: Math.max(az, bz) + 18,
      });
    }
  }

  const hasMappedSidewalkNearPoint = (px, pz, radius = 16) => {
    const rSq = radius * radius;
    for (let i = 0; i < mappedSidewalkSegs.length; i++) {
      const s = mappedSidewalkSegs[i];
      if (px < s.minX || px > s.maxX || pz < s.minZ || pz > s.maxZ) continue;
      if (distSqPointToSegment(px, pz, s.ax, s.az, s.bx, s.bz) <= rSq) return true;
    }
    return false;
  };

  const hasMappedSidewalkAlongRoad = (pts) => {
    if (!mappedSidewalkSegs.length || pts.length < 2) return false;
    // Sample 3 points along the road polyline (25%, 50%, 75%)
    const samples = [
      pts[Math.floor((pts.length - 1) * 0.25)],
      pts[Math.floor((pts.length - 1) * 0.5)],
      pts[Math.floor((pts.length - 1) * 0.75)],
    ];
    for (const [x, z] of samples) {
      if (hasMappedSidewalkNearPoint(x, z, 16)) return true;
    }
    // Also check midpoint of first & last segments in case the road has only 2 vertices
    const mid0x = (pts[0][0] + pts[pts.length - 1][0]) * 0.5;
    const mid0z = (pts[0][1] + pts[pts.length - 1][1]) * 0.5;
    return hasMappedSidewalkNearPoint(mid0x, mid0z, 16);
  };

  for (const r of data.roads || []) {
    if (!r.points || r.points.length < 2) continue;
    const spec = ROAD_SPECS[r.type] || ROAD_SPECS.residential;

    if (spec.path) {
      if (r.footway === 'crossing') {
        pushGeo(whiteLineMat, makeCrosswalkGeometry(r.points, 0.23, getHeight, 2.6));
        continue;
      }

      const isSidewalk =
        r.footway === 'sidewalk' ||
        r.footway === 'traffic_island' ||
        (r.type === 'footway' && (r.surface === 'concrete' || r.surface === 'paving_stones'));
      const isCycle = r.type === 'cycleway';

      const w = isSidewalk ? 1.85 : spec.width;
      const y = isSidewalk ? 0.12 : spec.y;
      const mat = isSidewalk ? sidewalkMat : isCycle ? cycleMat : pathMat;

      pushGeo(mat, makeRibbon(r.points, w, y, getHeight));
      continue;
    }

    // Subtle dark curb edge + attached sidewalk ONLY when OSM didn't already map a separate sidewalk nearby
    if (spec.sidewalk > 0) {
      pushGeo(curbMat, makeRibbon(r.points, spec.width + 0.6, 0.08, getHeight));

      const swTag = (r.sidewalk || '').toLowerCase();
      if (swTag && swTag !== 'no' && swTag !== 'none' && swTag !== 'separate' && !hasMappedSidewalkAlongRoad(r.points)) {
        const swWidth = 1.8;
        const swOffset = spec.width / 2 + swWidth / 2 + 0.25;
        if (swTag === 'both' || swTag === 'yes') {
          for (const sign of [-1, 1]) {
            pushGeo(sidewalkMat, makeRibbon(r.points, swWidth, 0.115, getHeight, 0.08, sign * swOffset));
          }
        } else if (swTag === 'right') {
          pushGeo(sidewalkMat, makeRibbon(r.points, swWidth, 0.115, getHeight, 0.08, swOffset));
        } else if (swTag === 'left') {
          pushGeo(sidewalkMat, makeRibbon(r.points, swWidth, 0.115, getHeight, 0.08, -swOffset));
        }
      }
    }

    // Asphalt roadbed
    pushGeo(asphaltMat, makeRibbon(r.points, spec.width, spec.y, getHeight));

    // Center markings
    if (spec.centerLine === 'yellow-double') {
      pushGeo(yellowLineMat, makeRibbon(r.points, 0.24, spec.y + 0.04, getHeight));
    } else if (spec.centerLine === 'yellow-dash') {
      pushGeo(yellowLineMat, makeDashedLineGeometry(r.points, spec.y + 0.04, getHeight, 3.8, 4.2, 0.22));
    } else if (spec.centerLine === 'white-dash') {
      pushGeo(whiteLineMat, makeDashedLineGeometry(r.points, spec.y + 0.04, getHeight, 3.0, 4.5, 0.16));
    }
  }

  for (const [mat, geos] of buckets.entries()) {
    const merged = mergeAndDispose(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = mat !== yellowLineMat && mat !== whiteLineMat;
    group.add(mesh);
  }

  return group;
}
