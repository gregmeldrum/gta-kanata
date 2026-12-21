import * as THREE from 'three';
import { createParkingLotTexture } from './textures.js';
import { mergeAndDispose } from './mergeHelper.js';

/**
 * Subdivides any triangle whose longest edge exceeds maxEdgeMeters using
 * longest-edge bisection so large polygons (parking lots, parks) conform
 * smoothly to curved 3D terrain without hills poking through the middle.
 */
function subdivideTrianglesXZ(triangles, maxEdge = 10, maxDepth = 6) {
  const maxEdgeSq = maxEdge * maxEdge;
  const out = [];
  const stack = triangles.map((t) => ({ tri: t, depth: 0 }));

  while (stack.length > 0) {
    const { tri, depth } = stack.pop();
    const [a, b, c] = tri;
    const dAB = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const dBC = (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2;
    const dCA = (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2;

    if (depth >= maxDepth || (dAB <= maxEdgeSq && dBC <= maxEdgeSq && dCA <= maxEdgeSq)) {
      out.push(tri);
      continue;
    }

    if (dAB >= dBC && dAB >= dCA) {
      const m = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
      stack.push({ tri: [a, m, c], depth: depth + 1 });
      stack.push({ tri: [m, b, c], depth: depth + 1 });
    } else if (dBC >= dAB && dBC >= dCA) {
      const m = [(b[0] + c[0]) * 0.5, (b[1] + c[1]) * 0.5];
      stack.push({ tri: [a, b, m], depth: depth + 1 });
      stack.push({ tri: [a, m, c], depth: depth + 1 });
    } else {
      const m = [(c[0] + a[0]) * 0.5, (c[1] + a[1]) * 0.5];
      stack.push({ tri: [a, b, m], depth: depth + 1 });
      stack.push({ tri: [m, b, c], depth: depth + 1 });
    }
  }
  return out;
}

function dominantEdgeAngle(points) {
  let bestLenSq = 0;
  let bestAngle = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % points.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const lenSq = dx * dx + dz * dz;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      bestAngle = Math.atan2(dz, dx);
    }
  }
  return bestAngle;
}

function makeFlatShapeGeometry(points, yOffset, getHeight, maxEdge = 10, alignUVToLongestEdge = false) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i];
    // Shape uses (x, -z) so rotating -PI/2 around X places vertices at (x, 0, z)
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();

  const rawGeo = new THREE.ShapeGeometry(shape);
  rawGeo.rotateX(-Math.PI / 2);

  const rawPos = rawGeo.attributes.position;
  const rawIdx = rawGeo.index;
  const baseTris = [];

  if (rawIdx) {
    for (let i = 0; i < rawIdx.count; i += 3) {
      const ia = rawIdx.getX(i);
      const ib = rawIdx.getX(i + 1);
      const ic = rawIdx.getX(i + 2);
      baseTris.push([
        [rawPos.getX(ia), rawPos.getZ(ia)],
        [rawPos.getX(ib), rawPos.getZ(ib)],
        [rawPos.getX(ic), rawPos.getZ(ic)],
      ]);
    }
  } else {
    for (let i = 0; i < rawPos.count; i += 3) {
      baseTris.push([
        [rawPos.getX(i), rawPos.getZ(i)],
        [rawPos.getX(i + 1), rawPos.getZ(i + 1)],
        [rawPos.getX(i + 2), rawPos.getZ(i + 2)],
      ]);
    }
  }
  rawGeo.dispose();

  const subTris = subdivideTrianglesXZ(baseTris, maxEdge);
  const positions = new Float32Array(subTris.length * 9);
  const uvs = new Float32Array(subTris.length * 6);

  const angle = alignUVToLongestEdge ? dominantEdgeAngle(points) : 0;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const ox = alignUVToLongestEdge ? points[0][0] : 0;
  const oz = alignUVToLongestEdge ? points[0][1] : 0;

  const projectUV = (x, z) => {
    if (!alignUVToLongestEdge) return [x, z];
    const dx = x - ox;
    const dz = z - oz;
    return [dx * cosA + dz * sinA, -dx * sinA + dz * cosA];
  };

  for (let i = 0; i < subTris.length; i++) {
    const [a, b, c] = subTris[i];
    const pOff = i * 9;
    const uOff = i * 6;

    positions[pOff] = a[0];
    positions[pOff + 1] = getHeight(a[0], a[1]) + yOffset;
    positions[pOff + 2] = a[1];

    positions[pOff + 3] = b[0];
    positions[pOff + 4] = getHeight(b[0], b[1]) + yOffset;
    positions[pOff + 5] = b[1];

    positions[pOff + 6] = c[0];
    positions[pOff + 7] = getHeight(c[0], c[1]) + yOffset;
    positions[pOff + 8] = c[1];

    const [ua, va] = projectUV(a[0], a[1]);
    const [ub, vb] = projectUV(b[0], b[1]);
    const [uc, vc] = projectUV(c[0], c[1]);

    uvs[uOff] = ua;
    uvs[uOff + 1] = va;
    uvs[uOff + 2] = ub;
    uvs[uOff + 3] = vb;
    uvs[uOff + 4] = uc;
    uvs[uOff + 5] = vc;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function makePolylineRibbon(points, width, yOffset, getHeight) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const halfW = width / 2;
  let dist = 0;

  for (let i = 0; i < points.length; i++) {
    const curr = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];

    if (i > 0) {
      dist += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    }

    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;

    const nx = -dz;
    const nz = dx;

    const lx = curr[0] + nx * halfW;
    const lz = curr[1] + nz * halfW;
    const rx = curr[0] - nx * halfW;
    const rz = curr[1] - nz * halfW;

    positions.push(lx, getHeight(lx, lz) + yOffset, lz);
    positions.push(rx, getHeight(rx, rz) + yOffset, rz);
    uvs.push(0, dist * 0.1, 1, dist * 0.1);

    if (i < points.length - 1) {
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

export function buildParksAndWater(data, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'parks-and-water';

  const parkMat = new THREE.MeshStandardMaterial({
    color: 0x6f9452,
    roughness: 0.95,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const pitchMat = new THREE.MeshStandardMaterial({
    color: 0x638c46,
    roughness: 0.92,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x455e36,
    roughness: 0.98,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2c6f8e,
    roughness: 0.16,
    metalness: 0.25,
    envMapIntensity: 1.0,
  });

  const parkingTex = createParkingLotTexture();
  const parkingMat = new THREE.MeshStandardMaterial({
    map: parkingTex,
    roughness: 0.9,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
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

  for (const lot of data.parking || []) {
    if (!lot.points || lot.points.length < 3) continue;
    pushGeo(parkingMat, makeFlatShapeGeometry(lot.points, 0.13, getHeight, 8, true));
  }

  for (const p of data.parks || []) {
    if (p.points.length < 3 || p.type === 'playground') continue;
    const isPitch = p.type === 'pitch';
    pushGeo(isPitch ? pitchMat : parkMat, makeFlatShapeGeometry(p.points, isPitch ? 0.10 : 0.07, getHeight, 12));
  }

  for (const w of data.woods || []) {
    if (w.points.length < 3) continue;
    pushGeo(woodMat, makeFlatShapeGeometry(w.points, 0.05, getHeight, 14));
  }

  for (const wt of data.water || []) {
    if (wt.points.length < 3) continue;
    pushGeo(waterMat, makeFlatShapeGeometry(wt.points, 0.14, getHeight));
  }

  for (const ww of data.waterways || []) {
    if (ww.points.length < 2) continue;
    const width = ww.type === 'stream' ? 3.5 : ww.type === 'river' ? 12 : 2.5;
    pushGeo(waterMat, makePolylineRibbon(ww.points, width, 0.14, getHeight));
  }

  for (const [mat, geos] of buckets.entries()) {
    const merged = mergeAndDispose(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  function setSnowMode(enabled) {
    parkMat.color.setHex(enabled ? 0xe8eff6 : 0x6f9452);
    pitchMat.color.setHex(enabled ? 0xe2eaf2 : 0x638c46);
    woodMat.color.setHex(enabled ? 0xcfdbe6 : 0x455e36);
    waterMat.color.setHex(enabled ? 0x9fc2d8 : 0x2c6f8e);
  }

  return { group, setSnowMode };
}
