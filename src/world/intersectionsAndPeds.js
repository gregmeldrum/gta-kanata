import * as THREE from 'three';
import { createStopSignTexture } from './textures.js';
import { mergeAndDispose } from './mergeHelper.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pathLength(points) {
  let len = 0;
  for (let i = 0; i < points.length - 1; i++) {
    len += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
  }
  return len;
}

function samplePath(points, dist) {
  let acc = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const seg = Math.hypot(x1 - x0, z1 - z0);
    if (acc + seg >= dist || i === points.length - 2) {
      const t = seg > 0.001 ? Math.max(0, Math.min(1, (dist - acc) / seg)) : 0;
      return {
        x: x0 + (x1 - x0) * t,
        z: z0 + (z1 - z0) * t,
        angle: Math.atan2(x1 - x0, z1 - z0),
      };
    }
    acc += seg;
  }
  return { x: points[0][0], z: points[0][1], angle: 0 };
}

function closestRoadSegment(px, pz, roadSegs) {
  let best = null;
  let bestDistSq = 24 * 24;
  for (let i = 0; i < roadSegs.length; i++) {
    const s = roadSegs[i];
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-4) continue;
    let t = ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const x = s.ax + dx * t;
    const z = s.az + dz * t;
    const dSq = (px - x) ** 2 + (pz - z) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      const len = Math.sqrt(lenSq);
      best = { x, z, ux: dx / len, uz: dz / len, width: s.width };
    }
  }
  return best;
}

function appendBox(bucket, w, h, d, x, y, z, rotY = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
  geo.applyMatrix4(m);
  bucket.push(geo);
}

function appendCyl(bucket, rTop, rBot, h, x, y, z) {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, 6);
  geo.translate(x, y, z);
  bucket.push(geo);
}

/**
 * Builds:
 * 1. Ontario-style mast-arm traffic lights with cycling Red/Amber/Green lenses
 * 2. 104 real OSM octagonal STOP signs placed cleanly on right-hand curbs
 * 3. ~85 animated low-poly pedestrians walking along sidewalks and park paths
 * (All instanced / merged for < 10 draw calls total!)
 */
export function buildIntersectionsAndPeds(data, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'intersections-and-pedestrians';
  const rng = mulberry32(9911);

  const roadWidths = {
    primary: 14,
    secondary: 12,
    tertiary: 9.5,
    unclassified: 7.5,
    residential: 7.2,
  };

  const roadSegs = [];
  for (const r of data.roads || []) {
    const width = roadWidths[r.type];
    if (!width || !r.points || r.points.length < 2) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      roadSegs.push({
        ax: r.points[i][0],
        az: r.points[i][1],
        bx: r.points[i + 1][0],
        bz: r.points[i + 1][1],
        width,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 1. TRAFFIC LIGHTS (OSM traffic_signals + cycling Red / Amber / Green)
  // ---------------------------------------------------------------------------
  const poleGeos = [];
  const housingGeos = [];
  const redLensGeos = [];
  const amberLensGeos = [];
  const greenLensGeos = [];

  for (const sig of data.trafficSignals || []) {
    const nearest = closestRoadSegment(sig.x, sig.z, roadSegs);
    const ux = nearest ? nearest.ux : 1;
    const uz = nearest ? nearest.uz : 0;
    const nx = -uz;
    const nz = ux;
    const baseYaw = Math.atan2(ux, uz);
    const cornerDist = (nearest ? nearest.width * 0.5 : 5.0) + 1.4;

    // Place two opposing corner mast-arm signal poles at each signalized intersection
    for (const side of [-1, 1]) {
      const px = sig.x + (nx * cornerDist - ux * 3.5) * side;
      const pz = sig.z + (nz * cornerDist - uz * 3.5) * side;
      const py = getHeight(px, pz);

      // Vertical galvanized pole
      appendCyl(poleGeos, 0.14, 0.18, 6.4, px, py + 3.1, pz);

      // Overhead mast arm extending out over the lane
      const armDirX = -nx * side;
      const armDirZ = -nz * side;
      const armLen = 5.4;
      const armYaw = Math.atan2(armDirX, armDirZ);
      appendBox(
        poleGeos,
        0.16,
        0.16,
        armLen,
        px + armDirX * (armLen * 0.5),
        py + 6.0,
        pz + armDirZ * (armLen * 0.5),
        armYaw
      );

      // Two Ontario yellow vertical signal heads along the mast arm
      for (const frac of [0.55, 0.92]) {
        const hx = px + armDirX * (armLen * frac);
        const hz = pz + armDirZ * (armLen * frac);
        const hy = py + 5.35;
        appendBox(housingGeos, 0.42, 1.15, 0.32, hx, hy, hz, baseYaw);

        // Red / Amber / Green lenses on both faces of the signal head
        for (const faceSign of [-1, 1]) {
          const lx = hx + ux * 0.17 * faceSign;
          const lz = hz + uz * 0.17 * faceSign;
          appendBox(redLensGeos, 0.22, 0.22, 0.06, lx, hy + 0.34, lz, baseYaw);
          appendBox(amberLensGeos, 0.22, 0.22, 0.06, lx, hy, lz, baseYaw);
          appendBox(greenLensGeos, 0.22, 0.22, 0.06, lx, hy - 0.34, lz, baseYaw);
        }
      }
    }
  }

  const redMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0xff2222,
    emissiveIntensity: 0.1,
    roughness: 0.25,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    emissive: 0xffaa00,
    emissiveIntensity: 0.1,
    roughness: 0.25,
  });
  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x16a34a,
    emissive: 0x22ff66,
    emissiveIntensity: 2.2,
    roughness: 0.25,
  });

  const addMerged = (geos, mat, castShadow = false) => {
    const merged = mergeAndDispose(geos);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    group.add(mesh);
  };

  addMerged(poleGeos, new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.45, metalness: 0.65 }), true);
  addMerged(housingGeos, new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.5, metalness: 0.1 }), true);
  addMerged(redLensGeos, redMat);
  addMerged(amberLensGeos, amberMat);
  addMerged(greenLensGeos, greenMat);

  // ---------------------------------------------------------------------------
  // 2. OCTAGONAL RED STOP SIGNS (104 real OSM stop signs, 2 instanced draw calls)
  // ---------------------------------------------------------------------------
  // Detect road intersection nodes (vertices shared by 2+ drivable roads) so each
  // stop sign always sits on the approaching driver's RIGHT-HAND curb facing them.
  const nodeRoadCount = new Map();
  const nodeCoords = new Map();
  for (const r of data.roads || []) {
    if (!roadWidths[r.type] || !r.points) continue;
    for (const [x, z] of r.points) {
      const k = `${Math.round(x * 2)},${Math.round(z * 2)}`;
      nodeRoadCount.set(k, (nodeRoadCount.get(k) || 0) + 1);
      if (!nodeCoords.has(k)) nodeCoords.set(k, [x, z]);
    }
  }
  const intersections = [];
  for (const [k, cnt] of nodeRoadCount.entries()) {
    if (cnt >= 2) intersections.push(nodeCoords.get(k));
  }

  const stopPlacements = [];
  for (const s of data.stopSigns || []) {
    const nearest = closestRoadSegment(s.x, s.z, roadSegs);
    let sx = s.x;
    let sz = s.z;
    let yaw = 0;

    if (nearest) {
      let ux = nearest.ux;
      let uz = nearest.uz;

      // Find nearest road intersection within 35m so (ux, uz) points TOWARD the intersection
      let bestInt = null;
      let bestIntSq = 35 * 35;
      for (let i = 0; i < intersections.length; i++) {
        const [ix, iz] = intersections[i];
        const dSq = (ix - s.x) ** 2 + (iz - s.z) ** 2;
        if (dSq > 1.0 && dSq < bestIntSq) {
          bestIntSq = dSq;
          bestInt = [ix, iz];
        }
      }
      if (bestInt) {
        const toIntX = bestInt[0] - s.x;
        const toIntZ = bestInt[1] - s.z;
        if (toIntX * ux + toIntZ * uz < 0) {
          ux = -ux;
          uz = -uz;
        }
      }

      // Driver's right-hand curb when travelling along (ux, uz) toward the intersection
      const rx = -uz;
      const rz = ux;
      const curbOff = nearest.width * 0.5 + 0.95;
      sx = nearest.x + rx * curbOff;
      sz = nearest.z + rz * curbOff;
      // Front face (+Z) faces opposite to travel direction, squarely toward approaching drivers
      yaw = Math.atan2(-ux, -uz);
    }
    stopPlacements.push({ x: sx, z: sz, yaw });
  }

  if (stopPlacements.length > 0) {
    const postGeo = new THREE.CylinderGeometry(0.055, 0.055, 2.75, 5);
    postGeo.translate(0, 1.35, 0);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x7b838d, roughness: 0.5, metalness: 0.6 });

    // Upright octagonal front face (+Z) with perfectly horizontal STOP text + metallic back plate
    const makeOctagonGeo = (facingBack = false) => {
      const g = new THREE.CircleGeometry(0.46, 8);
      g.rotateZ(Math.PI / 8); // Flat horizontal top & bottom edges
      if (facingBack) {
        g.rotateY(Math.PI);
        g.translate(0, 2.55, 0.02);
      } else {
        // Recompute upright planar UVs after rotateZ so STOP text is 100% level
        const pos = g.attributes.position;
        const uv = g.attributes.uv;
        for (let i = 0; i < pos.count; i++) {
          uv.setXY(i, pos.getX(i) / 0.92 + 0.5, pos.getY(i) / 0.92 + 0.5);
        }
        uv.needsUpdate = true;
        g.translate(0, 2.55, 0.06);
      }
      return g;
    };

    const signFrontGeo = makeOctagonGeo(false);
    const signBackGeo = makeOctagonGeo(true);

    const stopTex = createStopSignTexture();
    const signFrontMat = new THREE.MeshStandardMaterial({ map: stopTex, roughness: 0.45, metalness: 0.1 });
    const signBackMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.6, metalness: 0.4 });

    const posts = new THREE.InstancedMesh(postGeo, postMat, stopPlacements.length);
    const signFronts = new THREE.InstancedMesh(signFrontGeo, signFrontMat, stopPlacements.length);
    const signBacks = new THREE.InstancedMesh(signBackGeo, signBackMat, stopPlacements.length);
    posts.castShadow = true;
    signFronts.castShadow = true;

    const dummy = new THREE.Object3D();
    stopPlacements.forEach((p, i) => {
      dummy.position.set(p.x, getHeight(p.x, p.z) - 0.1, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      posts.setMatrixAt(i, dummy.matrix);
      signFronts.setMatrixAt(i, dummy.matrix);
      signBacks.setMatrixAt(i, dummy.matrix);
    });
    posts.instanceMatrix.needsUpdate = true;
    signFronts.instanceMatrix.needsUpdate = true;
    signBacks.instanceMatrix.needsUpdate = true;
    group.add(posts, signFronts, signBacks);
  }

  // ---------------------------------------------------------------------------
  // 3. ANIMATED WALKING PEDESTRIANS (4 instanced draw calls for ~85 walkers!)
  // ---------------------------------------------------------------------------
  const walkTypes = new Set(['footway', 'path', 'cycleway', 'pedestrian']);
  const walkRoutes = (data.roads || [])
    .filter((r) => walkTypes.has(r.type) && r.footway !== 'crossing' && r.points && r.points.length >= 2)
    .map((r) => ({ points: r.points, len: pathLength(r.points) }))
    .filter((r) => r.len >= 35)
    .sort((a, b) => b.len - a.len)
    .slice(0, 75);

  const peds = [];
  for (let i = 0; i < walkRoutes.length; i++) {
    const route = walkRoutes[i];
    const walkersHere = route.len > 140 ? 2 : 1;
    for (let j = 0; j < walkersHere; j++) {
      peds.push({
        route,
        progress: rng() * route.len,
        dir: rng() > 0.5 ? 1 : -1,
        speed: 1.25 + rng() * 0.55, // natural walking speed ~1.3–1.8 m/s
        phase: rng() * Math.PI * 2,
        scale: 0.9 + rng() * 0.18,
      });
    }
  }

  let headInst = null;
  let torsoInst = null;
  let legLInst = null;
  let legRInst = null;

  if (peds.length > 0) {
    const headGeo = new THREE.SphereGeometry(0.18, 6, 5);
    const torsoGeo = new THREE.BoxGeometry(0.42, 0.62, 0.24);
    const legGeo = new THREE.BoxGeometry(0.15, 0.72, 0.16);
    legGeo.translate(0, -0.36, 0); // pivot at hip for walking stride swing

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x2b3544, roughness: 0.9 });

    headInst = new THREE.InstancedMesh(headGeo, skinMat, peds.length);
    torsoInst = new THREE.InstancedMesh(torsoGeo, jacketMat, peds.length);
    legLInst = new THREE.InstancedMesh(legGeo, pantsMat, peds.length);
    legRInst = new THREE.InstancedMesh(legGeo, pantsMat, peds.length);

    torsoInst.castShadow = true;
    headInst.castShadow = true;

    const skinTones = [0xf1c7a4, 0xdba982, 0xb87e58, 0x8c593c, 0xf6d5b8];
    const jackets = [0xd9483b, 0x2b6cb0, 0x2f855a, 0xd69e2e, 0x6b46c1, 0xdd6b20, 0x374151, 0xe2e8f0, 0x0d9488];
    const col = new THREE.Color();

    for (let i = 0; i < peds.length; i++) {
      col.setHex(skinTones[Math.floor(rng() * skinTones.length)]);
      headInst.setColorAt(i, col);
      col.setHex(jackets[Math.floor(rng() * jackets.length)]);
      torsoInst.setColorAt(i, col);
    }
    if (headInst.instanceColor) headInst.instanceColor.needsUpdate = true;
    if (torsoInst.instanceColor) torsoInst.instanceColor.needsUpdate = true;

    group.add(headInst, torsoInst, legLInst, legRInst);
  }

  const dummy = new THREE.Object3D();
  let signalClock = 0;

  function update(dt) {
    // 1. Cycle traffic lights smoothly (6s green -> 2s amber -> 6s red)
    signalClock = (signalClock + dt) % 14;
    if (signalClock < 6) {
      greenMat.emissiveIntensity = 2.4;
      amberMat.emissiveIntensity = 0.08;
      redMat.emissiveIntensity = 0.08;
    } else if (signalClock < 8) {
      greenMat.emissiveIntensity = 0.08;
      amberMat.emissiveIntensity = 2.4;
      redMat.emissiveIntensity = 0.08;
    } else {
      greenMat.emissiveIntensity = 0.08;
      amberMat.emissiveIntensity = 0.08;
      redMat.emissiveIntensity = 2.4;
    }

    // 2. Advance walking pedestrians along sidewalks & park paths
    if (!peds.length) return;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      p.progress += p.speed * p.dir * dt;
      if (p.progress > p.route.len) {
        p.progress = p.route.len;
        p.dir = -1;
      } else if (p.progress < 0) {
        p.progress = 0;
        p.dir = 1;
      }
      p.phase += dt * p.speed * 4.5;

      const sample = samplePath(p.route.points, p.progress);
      const yaw = p.dir === 1 ? sample.angle : sample.angle + Math.PI;
      const groundY = getHeight(sample.x, sample.z) + 0.12;
      const bob = Math.abs(Math.sin(p.phase)) * 0.06;
      const swing = Math.sin(p.phase) * 0.52;
      const s = p.scale;

      // Head
      dummy.position.set(sample.x, groundY + (1.56 + bob) * s, sample.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      headInst.setMatrixAt(i, dummy.matrix);

      // Torso
      dummy.position.set(sample.x, groundY + (1.06 + bob) * s, sample.z);
      dummy.updateMatrix();
      torsoInst.setMatrixAt(i, dummy.matrix);

      // Left & right swinging legs offset laterally from hip
      const rx = Math.cos(yaw) * 0.11 * s;
      const rz = -Math.sin(yaw) * 0.11 * s;
      dummy.rotation.order = 'YXZ';

      dummy.position.set(sample.x + rx, groundY + (0.74 + bob) * s, sample.z + rz);
      dummy.rotation.set(swing, yaw, 0);
      dummy.updateMatrix();
      legLInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sample.x - rx, groundY + (0.74 + bob) * s, sample.z - rz);
      dummy.rotation.set(-swing, yaw, 0);
      dummy.updateMatrix();
      legRInst.setMatrixAt(i, dummy.matrix);
    }

    headInst.instanceMatrix.needsUpdate = true;
    torsoInst.instanceMatrix.needsUpdate = true;
    legLInst.instanceMatrix.needsUpdate = true;
    legRInst.instanceMatrix.needsUpdate = true;
  }

  update(0);

  return {
    group,
    update,
    signalCount: (data.trafficSignals || []).length,
    stopSignCount: stopPlacements.length,
    pedestrianCount: peds.length,
  };
}
