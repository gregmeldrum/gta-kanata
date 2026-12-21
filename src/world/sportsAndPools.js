import * as THREE from 'three';
import {
  createBaseballFieldTexture,
  createBasketballCourtTexture,
  createSoccerFieldTexture,
} from './textures.js';
import { mergeAndDispose } from './mergeHelper.js';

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

function subdivideTrianglesXZ(triangles, maxEdge = 10, maxDepth = 5) {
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

/**
 * Builds a terrain-draped polygon whose UVs span [0, 1] x [0, 1] along its
 * oriented bounding box (aligned to the longest edge), so court/pitch markings
 * fit edge-to-edge cleanly.
 */
function buildOrientedFieldGeometry(points, yOffset, getHeight) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i];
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

  const angle = dominantEdgeAngle(points);
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of points) {
    const u = x * cosA + z * sinA;
    const v = -x * sinA + z * cosA;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const spanU = Math.max(1, maxU - minU);
  const spanV = Math.max(1, maxV - minV);

  const subTris = subdivideTrianglesXZ(baseTris, 8);
  const positions = new Float32Array(subTris.length * 9);
  const uvs = new Float32Array(subTris.length * 6);

  for (let i = 0; i < subTris.length; i++) {
    const [a, b, c] = subTris[i];
    const pOff = i * 9;
    const uOff = i * 6;
    const pts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const [px, pz] = pts[k];
      positions[pOff + k * 3] = px;
      positions[pOff + k * 3 + 1] = getHeight(px, pz) + yOffset;
      positions[pOff + k * 3 + 2] = pz;

      const u = (px * cosA + pz * sinA - minU) / spanU;
      const v = (-px * sinA + pz * cosA - minV) / spanV;
      uvs[uOff + k * 2] = u;
      uvs[uOff + k * 2 + 1] = v;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();

  // Oriented center and half-extents for placing 3D goals / hoops / ramps
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5;
  const cx = midU * cosA - midV * sinA;
  const cz = midU * sinA + midV * cosA;

  return { geo, cx, cz, angle, cosA, sinA, spanU, spanV };
}

function appendBox(bucket, w, h, d, x, y, z, rotY = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4()
    .makeRotationY(rotY)
    .setPosition(x, y, z);
  geo.applyMatrix4(m);
  bucket.push(geo);
}

/**
 * Renders Bridlewood's 20 real OSM sports fields & courts (soccer, baseball,
 * basketball, skatepark) with 3D goals/hoops/ramps, plus turquoise backyard
 * swimming pools (OSM pools + realistic backyard placement opposite driveways).
 */
export function buildSportsAndPools(data, backyardPoolSpots = [], getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'sports-and-pools';

  const soccerGeos = [];
  const basketballGeos = [];
  const baseballGeos = [];
  const skateGeos = [];
  const playgroundPadGeos = [];
  const whiteMetalGeos = [];
  const concretePropGeos = [];
  const playRedGeos = [];
  const playBlueGeos = [];
  const playYellowGeos = [];
  const playWoodGeos = [];

  for (const p of data.pitches || []) {
    if (!p.points || p.points.length < 3) continue;
    const sport = (p.sport || '').toLowerCase();

    const field = buildOrientedFieldGeometry(p.points, 0.135, getHeight);

    if (sport.includes('soccer') || sport.includes('football')) {
      soccerGeos.push(field.geo);
      // Add 3D white goalposts at both ends along the long U axis
      const goalOffset = Math.max(4, field.spanU * 0.44);
      for (const sign of [-1, 1]) {
        const gx = field.cx + field.cosA * goalOffset * sign;
        const gz = field.cz + field.sinA * goalOffset * sign;
        const gy = getHeight(gx, gz);
        const goalW = Math.min(6.4, field.spanV * 0.22);
        const goalH = 2.4;
        // Left post, right post, crossbar
        const pxL = gx - field.sinA * (goalW * 0.5);
        const pzL = gz + field.cosA * (goalW * 0.5);
        const pxR = gx + field.sinA * (goalW * 0.5);
        const pzR = gz - field.cosA * (goalW * 0.5);
        appendBox(whiteMetalGeos, 0.16, goalH, 0.16, pxL, gy + goalH * 0.5, pzL, -field.angle);
        appendBox(whiteMetalGeos, 0.16, goalH, 0.16, pxR, gy + goalH * 0.5, pzR, -field.angle);
        appendBox(whiteMetalGeos, 0.16, 0.16, goalW, gx, gy + goalH, gz, -field.angle);
      }
    } else if (sport.includes('basketball')) {
      basketballGeos.push(field.geo);
      // Add 3D basketball stanchions + backboards at both ends
      const hoopOffset = Math.max(3, field.spanU * 0.42);
      for (const sign of [-1, 1]) {
        const hx = field.cx + field.cosA * hoopOffset * sign;
        const hz = field.cz + field.sinA * hoopOffset * sign;
        const hy = getHeight(hx, hz);
        appendBox(whiteMetalGeos, 0.18, 3.2, 0.18, hx, hy + 1.6, hz, -field.angle);
        const bx = hx - field.cosA * 0.45 * sign;
        const bz = hz - field.sinA * 0.45 * sign;
        appendBox(whiteMetalGeos, 0.12, 1.05, 1.7, bx, hy + 3.1, bz, -field.angle);
      }
    } else if (sport.includes('baseball') || sport.includes('softball')) {
      baseballGeos.push(field.geo);
      // Add stylized curved/angled backstop behind home plate
      const gy = getHeight(field.cx, field.cz);
      const bx = field.cx - field.cosA * field.spanU * 0.26 + field.sinA * field.spanV * 0.24;
      const bz = field.cz - field.sinA * field.spanU * 0.26 - field.cosA * field.spanV * 0.24;
      appendBox(whiteMetalGeos, 0.2, 3.8, 7.0, bx, gy + 1.9, bz, -field.angle + Math.PI * 0.25);
    } else if (sport.includes('skateboard')) {
      skateGeos.push(field.geo);
      // Add stylized concrete skate ramps / quarter-pipes
      const gy = getHeight(field.cx, field.cz);
      appendBox(concretePropGeos, 3.2, 1.2, 6.5, field.cx - field.cosA * 6, gy + 0.6, field.cz - field.sinA * 6, -field.angle);
      appendBox(concretePropGeos, 3.2, 1.2, 6.5, field.cx + field.cosA * 6, gy + 0.6, field.cz + field.sinA * 6, -field.angle);
      appendBox(concretePropGeos, 4.0, 0.7, 2.4, field.cx, gy + 0.35, field.cz, -field.angle);
    } else {
      soccerGeos.push(field.geo);
    }
  }

  // Playgrounds (16 real OSM playgrounds: tan woodchip pad + stylized climbing fort, slide & swing set)
  for (const p of data.parks || []) {
    if (p.type !== 'playground' || !p.points || p.points.length < 3) continue;
    const pg = buildOrientedFieldGeometry(p.points, 0.14, getHeight);
    playgroundPadGeos.push(pg.geo);

    const gy = getHeight(pg.cx, pg.cz);
    const rot = -pg.angle;
    const cosR = Math.cos(pg.angle);
    const sinR = Math.sin(pg.angle);

    // 1. Climbing fort platform + 4 posts + red pitched canopy
    const fx = pg.cx - cosR * 2.2;
    const fz = pg.cz - sinR * 2.2;
    const fy = getHeight(fx, fz);
    appendBox(playWoodGeos, 2.4, 0.25, 2.4, fx, fy + 1.5, fz, rot);
    for (const ox of [-1.05, 1.05]) {
      for (const oz of [-1.05, 1.05]) {
        const px = fx + cosR * ox - sinR * oz;
        const pz = fz + sinR * ox + cosR * oz;
        appendBox(playWoodGeos, 0.2, 3.2, 0.2, px, fy + 1.6, pz, rot);
      }
    }
    // Bright red roof canopy
    appendBox(playRedGeos, 2.7, 0.55, 2.7, fx, fy + 3.35, fz, rot);
    // Blue safety side railings
    appendBox(playBlueGeos, 2.3, 0.75, 0.14, fx - sinR * 1.1, fy + 2.0, fz + cosR * 1.1, rot);
    appendBox(playBlueGeos, 2.3, 0.75, 0.14, fx + sinR * 1.1, fy + 2.0, fz - cosR * 1.1, rot);

    // Bright yellow slide extending out from platform
    const slideGeo = new THREE.BoxGeometry(2.6, 0.18, 0.85);
    const slideMat = new THREE.Matrix4()
      .makeRotationZ(-0.55)
      .premultiply(new THREE.Matrix4().makeRotationY(rot))
      .setPosition(fx + cosR * 2.1, fy + 0.9, fz + sinR * 2.1);
    slideGeo.applyMatrix4(slideMat);
    playYellowGeos.push(slideGeo);

    // 2. Swing set frame beside the fort
    const sx = pg.cx + cosR * 2.8;
    const sz = pg.cz + sinR * 2.8;
    const sy = getHeight(sx, sz);
    // Top bar
    appendBox(playBlueGeos, 0.18, 0.18, 4.2, sx, sy + 2.6, sz, rot);
    // End legs
    for (const end of [-2.0, 2.0]) {
      const ex = sx - sinR * end;
      const ez = sz + cosR * end;
      appendBox(playBlueGeos, 0.16, 2.7, 0.16, ex + cosR * 0.5, sy + 1.3, ez + sinR * 0.5, rot);
      appendBox(playBlueGeos, 0.16, 2.7, 0.16, ex - cosR * 0.5, sy + 1.3, ez - sinR * 0.5, rot);
    }
    // 2 yellow swing seats
    for (const seat of [-0.75, 0.75]) {
      const qx = sx - sinR * seat;
      const qz = sz + cosR * seat;
      appendBox(playYellowGeos, 0.55, 0.12, 0.7, qx, sy + 0.75, qz, rot);
    }
  }

  // Helper to merge & attach each sport/prop bucket as 1 draw call
  const addMerged = (geos, mat, castShadow = false) => {
    const merged = mergeAndDispose(geos);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    group.add(mesh);
  };

  const playgroundPadMat = new THREE.MeshStandardMaterial({
    color: 0xc9a97c,
    roughness: 0.96,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  addMerged(playgroundPadGeos, playgroundPadMat);

  addMerged(playWoodGeos, new THREE.MeshStandardMaterial({ color: 0x9e7348, roughness: 0.88 }), true);
  addMerged(playRedGeos, new THREE.MeshStandardMaterial({ color: 0xd9483b, roughness: 0.55 }), true);
  addMerged(playBlueGeos, new THREE.MeshStandardMaterial({ color: 0x2b6cb0, roughness: 0.5 }), true);
  addMerged(playYellowGeos, new THREE.MeshStandardMaterial({ color: 0xebb134, roughness: 0.45 }), true);

  // Materials for each sport type
  const soccerTex = createSoccerFieldTexture();
  const soccerMat = new THREE.MeshStandardMaterial({
    map: soccerTex,
    roughness: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  addMerged(soccerGeos, soccerMat);

  const basketballTex = createBasketballCourtTexture();
  const basketballMat = new THREE.MeshStandardMaterial({
    map: basketballTex,
    roughness: 0.82,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  addMerged(basketballGeos, basketballMat);

  const baseballTex = createBaseballFieldTexture();
  const baseballMat = new THREE.MeshStandardMaterial({
    map: baseballTex,
    roughness: 0.94,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  addMerged(baseballGeos, baseballMat);

  const skateMat = new THREE.MeshStandardMaterial({
    color: 0xb8bab4,
    roughness: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  addMerged(skateGeos, skateMat);

  addMerged(
    whiteMetalGeos,
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4, metalness: 0.3 }),
    true
  );

  addMerged(
    concretePropGeos,
    new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.85 }),
    true
  );

  // Swimming pools (OSM-mapped + realistic backyard pools tucked behind detached homes)
  const poolDeckGeos = [];
  const poolWaterGeos = [];

  for (const osmPool of data.pools || []) {
    if (!osmPool.points || osmPool.points.length < 3) continue;
    const f = buildOrientedFieldGeometry(osmPool.points, 0.18, getHeight);
    poolWaterGeos.push(f.geo);
  }

  for (const spot of backyardPoolSpots) {
    const { x, z, angle, width, length } = spot;
    const y = getHeight(x, z);
    // Light concrete coping deck
    appendBox(poolDeckGeos, width + 1.5, 0.42, length + 1.5, x, y + 0.04, z, angle);
    // Bright shimmering turquoise pool water
    appendBox(poolWaterGeos, width, 0.46, length, x, y + 0.07, z, angle);
  }

  addMerged(
    poolDeckGeos,
    new THREE.MeshStandardMaterial({ color: 0xd8d6cf, roughness: 0.88 })
  );

  const poolWaterMat = new THREE.MeshStandardMaterial({
    color: 0x26c6da,
    emissive: 0x0b5563,
    emissiveIntensity: 0.25,
    roughness: 0.14,
    metalness: 0.18,
  });

  addMerged(poolWaterGeos, poolWaterMat);

  function setSnowMode(enabled) {
    // Snow-covered fields, playgrounds & winter-covered pools
    soccerMat.map = enabled ? null : soccerTex;
    soccerMat.color.setHex(enabled ? 0xe7eff6 : 0xffffff);
    soccerMat.needsUpdate = true;

    baseballMat.map = enabled ? null : baseballTex;
    baseballMat.color.setHex(enabled ? 0xe5edf4 : 0xffffff);
    baseballMat.needsUpdate = true;

    basketballMat.map = enabled ? null : basketballTex;
    basketballMat.color.setHex(enabled ? 0xdde7f0 : 0xffffff);
    basketballMat.needsUpdate = true;

    playgroundPadMat.color.setHex(enabled ? 0xe6edf4 : 0xc9a97c);
    skateMat.color.setHex(enabled ? 0xdce5ee : 0xb8bab4);

    poolWaterMat.color.setHex(enabled ? 0x8ea8ba : 0x26c6da);
    poolWaterMat.emissiveIntensity = enabled ? 0.05 : 0.25;
  }

  return {
    group,
    pitchCount: (data.pitches || []).length,
    poolCount: (data.pools || []).length + backyardPoolSpots.length,
    setSnowMode,
  };
}
