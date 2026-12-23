import * as THREE from 'three';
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

function pointInPolygon(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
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

function createLightPoolTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 206, 128, 0.72)');
  g.addColorStop(0.45, 'rgba(255, 190, 100, 0.28)');
  g.addColorStop(1, 'rgba(255, 180, 90, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds instanced streetlights along Bridlewood streets (with Dusk lamp glow
 * & warm ground pools) plus instanced parked cars on driveways & parking lots.
 */
export function buildStreetProps(data, drivewayCarSpots = [], getHeight = () => 0, hydrantsData = null) {
  const group = new THREE.Group();
  group.name = 'street-props';
  const rng = mulberry32(8844);

  // 1. Collect streetlight placements along drivable roads with spatial deduping
  const roadWidths = {
    primary: 14,
    secondary: 12,
    tertiary: 9.5,
    unclassified: 7.5,
    residential: 7.2,
  };
  const allClearWidths = {
    ...roadWidths,
    service: 5.2,
  };

  // Precompute all road segments so no streetlight pole ever lands on an intersecting or curved road
  const roadSegs = [];
  for (const r of data.roads || []) {
    const rw = allClearWidths[r.type];
    if (!rw || !r.points || r.points.length < 2) continue;
    const clear = rw * 0.5 + 0.65;
    const clearSq = clear * clear;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      roadSegs.push({
        ax,
        az,
        bx,
        bz,
        clearSq,
        minX: Math.min(ax, bx) - clear,
        maxX: Math.max(ax, bx) + clear,
        minZ: Math.min(az, bz) - clear,
        maxZ: Math.max(az, bz) + clear,
      });
    }
  }

  function isClearOfAllRoads(x, z) {
    for (let i = 0; i < roadSegs.length; i++) {
      const s = roadSegs[i];
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const lenSq = dx * dx + dz * dz;
      let t = lenSq > 1e-6 ? ((x - s.ax) * dx + (z - s.az) * dz) / lenSq : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const px = s.ax + dx * t;
      const pz = s.az + dz * t;
      if ((x - px) * (x - px) + (z - pz) * (z - pz) < s.clearSq) return false;
    }
    return true;
  }

  const occupiedCells = new Set();
  const cellKey = (x, z) => `${Math.floor(x / 30)},${Math.floor(z / 30)}`;
  const lampPlacements = [];

  for (const r of data.roads || []) {
    const w = roadWidths[r.type];
    if (!w || !r.points || r.points.length < 2) continue;

    const spacing = r.type === 'residential' ? 58 : 42;
    let accum = spacing * 0.5;
    let sideFlip = 1;

    for (let i = 0; i < r.points.length - 1; i++) {
      const [x0, z0] = r.points[i];
      const [x1, z1] = r.points[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 1) continue;

      const dx = (x1 - x0) / segLen;
      const dz = (z1 - z0) / segLen;
      const nx = -dz;
      const nz = dx;

      let d = accum;
      while (d < segLen) {
        const px = x0 + dx * d;
        const pz = z0 + dz * d;
        const offset = w * 0.5 + 1.1;

        // Try preferred side, then opposite side if blocked by an intersecting road
        let chosenSide = 0;
        for (const candidate of [sideFlip, -sideFlip]) {
          const cx = px + nx * offset * candidate;
          const cz = pz + nz * offset * candidate;
          if (isClearOfAllRoads(cx, cz)) {
            chosenSide = candidate;
            break;
          }
        }

        if (chosenSide !== 0) {
          const lx = px + nx * offset * chosenSide;
          const lz = pz + nz * offset * chosenSide;
          const key = cellKey(lx, lz);
          if (!occupiedCells.has(key)) {
            occupiedCells.add(key);
            // Point arm back toward the road centerline
            const toRoadX = -nx * chosenSide;
            const toRoadZ = -nz * chosenSide;
            const yaw = Math.atan2(toRoadX, toRoadZ);
            lampPlacements.push({ x: lx, z: lz, yaw, toRoadX, toRoadZ });
            sideFlip = -chosenSide;
          }
        }
        d += spacing;
      }
      accum = d - segLen;
    }
  }

  // Build InstancedMeshes for streetlights (Ottawa cement-grey poles + upswept 30° arms)
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0xb5b7b4,
    roughness: 0.9,
    metalness: 0.05,
  });

  const armMat = new THREE.MeshStandardMaterial({
    color: 0xaab0b7,
    roughness: 0.42,
    metalness: 0.72,
  });

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d6,
    emissive: 0xffc86b,
    emissiveIntensity: 0.05,
    roughness: 0.3,
  });

  const poolMat = new THREE.MeshBasicMaterial({
    map: createLightPoolTexture(),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6,
  });

  if (lampPlacements.length > 0) {
    // Tapered cement-grey concrete pole
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.19, 7.6, 8);
    poleGeo.translate(0, 3.8, 0);

    // Tubular aluminum arm tilting up ~30° from the pole and flattening just before the luminaire
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 7.05, 0.06),
      new THREE.Vector3(0, 7.48, 0.8),
      new THREE.Vector3(0, 7.92, 1.56),
      new THREE.Vector3(0, 8.0, 1.92),
      new THREE.Vector3(0, 8.0, 2.24),
    ]);
    const armGeo = new THREE.TubeGeometry(armCurve, 12, 0.055, 6, false);

    // Cobra-head luminaire mounted flat at the end of the arm
    const bulbGeo = new THREE.BoxGeometry(0.42, 0.16, 0.74);
    bulbGeo.translate(0, 7.93, 2.28);

    const poolGeo = new THREE.PlaneGeometry(13, 13);
    poolGeo.rotateX(-Math.PI / 2);

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampPlacements.length);
    const arms = new THREE.InstancedMesh(armGeo, armMat, lampPlacements.length);
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lampPlacements.length);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, lampPlacements.length);

    const dummy = new THREE.Object3D();
    lampPlacements.forEach((l, i) => {
      const y = getHeight(l.x, l.z);
      dummy.position.set(l.x, y - 0.15, l.z);
      dummy.rotation.set(0, l.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      arms.setMatrixAt(i, dummy.matrix);
      bulbs.setMatrixAt(i, dummy.matrix);

      const gx = l.x + l.toRoadX * 2.2;
      const gz = l.z + l.toRoadZ * 2.2;
      dummy.position.set(gx, getHeight(gx, gz) + 0.25, gz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      pools.setMatrixAt(i, dummy.matrix);
    });

    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    pools.instanceMatrix.needsUpdate = true;

    group.add(poles, arms, bulbs, pools);
  }

  // 2. Collect parked car spots: driveways + commercial parking lots
  const parkedCars = [...drivewayCarSpots];

  for (const lot of data.parking || []) {
    if (!lot.points || lot.points.length < 3) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of lot.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const approxArea = (maxX - minX) * (maxZ - minZ);
    const target = Math.min(14, Math.max(2, Math.floor(approxArea / 650)));
    const angle = dominantEdgeAngle(lot.points);
    // Align parked cars perpendicular to the lot's main aisle edge
    const stallYaw = -angle;

    let placed = 0;
    let tries = 0;
    const lotCars = [];
    while (placed < target && tries < target * 12) {
      tries++;
      const x = minX + 2.5 + rng() * Math.max(1, maxX - minX - 5);
      const z = minZ + 2.5 + rng() * Math.max(1, maxZ - minZ - 5);
      if (!pointInPolygon(x, z, lot.points)) continue;

      let tooClose = false;
      for (const existing of lotCars) {
        if ((x - existing.x) ** 2 + (z - existing.z) ** 2 < 5.2 * 5.2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const spot = { x, z, yaw: stallYaw + (rng() > 0.5 ? Math.PI : 0) };
      lotCars.push(spot);
      parkedCars.push(spot);
      placed++;
    }
  }

  // Build InstancedMeshes for parked cars (2 draw calls total)
  if (parkedCars.length > 0) {
    const bodyGeo = new THREE.BoxGeometry(1.85, 0.72, 4.2);
    bodyGeo.translate(0, 0.56, 0);
    const cabinGeo = new THREE.BoxGeometry(1.6, 0.58, 2.15);
    cabinGeo.translate(0, 1.15, -0.18);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.42,
    });
    const cabinMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c3a,
      roughness: 0.16,
      metalness: 0.65,
    });

    const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, parkedCars.length);
    const cabins = new THREE.InstancedMesh(cabinGeo, cabinMat, parkedCars.length);
    bodies.castShadow = true;
    bodies.receiveShadow = true;
    cabins.castShadow = true;

    const palette = [
      0xe5e7eb, // silver/white
      0x374151, // charcoal
      0x1f2937, // black
      0x457b9d, // steel blue
      0x9ca3af, // metallic grey
      0xb91c1c, // red
      0x2a6f68, // dark teal
      0xc28e5c, // champagne/tan
    ];

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    parkedCars.forEach((c, i) => {
      const y = getHeight(c.x, c.z);
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const yAhead = getHeight(c.x + fx * 2.0, c.z + fz * 2.0);
      const yBehind = getHeight(c.x - fx * 2.0, c.z - fz * 2.0);

      dummy.position.set(c.x, y + 0.14, c.z);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(-Math.atan2(yAhead - yBehind, 4.0), c.yaw, 0);
      dummy.scale.setScalar(0.95 + rng() * 0.12);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);
      cabins.setMatrixAt(i, dummy.matrix);

      color.setHex(palette[Math.floor(rng() * palette.length)]);
      bodies.setColorAt(i, color);
    });

    bodies.instanceMatrix.needsUpdate = true;
    cabins.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;

    group.add(bodies, cabins);
  }

  // 3. Real City of Ottawa yellow fire hydrants with blue caps (2 instanced draw calls)
  const hydrants = hydrantsData?.hydrants || [];
  if (hydrants.length > 0) {
    // Yellow body: base flange + vertical barrel + horizontal side hose nozzles
    const baseFlange = new THREE.CylinderGeometry(0.24, 0.27, 0.14, 8);
    baseFlange.translate(0, 0.07, 0);
    const barrel = new THREE.CylinderGeometry(0.18, 0.2, 0.72, 8);
    barrel.translate(0, 0.48, 0);
    const sideNozzles = new THREE.CylinderGeometry(0.085, 0.085, 0.5, 6);
    sideNozzles.rotateZ(Math.PI / 2);
    sideNozzles.translate(0, 0.58, 0);
    const frontNozzle = new THREE.CylinderGeometry(0.1, 0.1, 0.26, 6);
    frontNozzle.rotateX(Math.PI / 2);
    frontNozzle.translate(0, 0.54, 0.16);
    const yellowBodyGeo = mergeAndDispose([baseFlange, barrel, sideNozzles, frontNozzle]);

    // Blue Ottawa bonnet/cap + top operating nut
    const blueRing = new THREE.CylinderGeometry(0.22, 0.22, 0.09, 8);
    blueRing.translate(0, 0.86, 0);
    const blueDome = new THREE.SphereGeometry(0.19, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
    blueDome.translate(0, 0.89, 0);
    const topNut = new THREE.CylinderGeometry(0.06, 0.07, 0.1, 6);
    topNut.translate(0, 1.09, 0);
    const blueCapGeo = mergeAndDispose([blueRing, blueDome, topNut]);

    const yellowMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.42,
      metalness: 0.18,
    });
    const blueMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.4,
      metalness: 0.2,
    });

    const hydrantBodies = new THREE.InstancedMesh(yellowBodyGeo, yellowMat, hydrants.length);
    const hydrantCaps = new THREE.InstancedMesh(blueCapGeo, blueMat, hydrants.length);
    hydrantBodies.castShadow = true;
    hydrantBodies.receiveShadow = true;

    const dummy = new THREE.Object3D();
    hydrants.forEach((h, i) => {
      dummy.position.set(h.x, getHeight(h.x, h.z) - 0.04, h.z);
      dummy.rotation.set(0, (i * 1.1) % (Math.PI * 2), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      hydrantBodies.setMatrixAt(i, dummy.matrix);
      hydrantCaps.setMatrixAt(i, dummy.matrix);
    });
    hydrantBodies.instanceMatrix.needsUpdate = true;
    hydrantCaps.instanceMatrix.needsUpdate = true;
    group.add(hydrantBodies, hydrantCaps);
  }

  return {
    group,
    lampCount: lampPlacements.length,
    parkedCarCount: parkedCars.length,
    hydrantCount: hydrants.length,
    bulbMat,
    poolMat,
  };
}
