import * as THREE from 'three';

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

function polygonBounds(ring) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i];
    const [xn, zn] = ring[(i + 1) % ring.length];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    area2 += x * zn - xn * z;
  }
  return { minX, maxX, minZ, maxZ, area: Math.abs(area2) * 0.5 };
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

export function buildTrees(data, getHeight = () => 0, yardTreeSpots = []) {
  const group = new THREE.Group();
  group.name = 'trees';

  const rng = mulberry32(4242);
  const placements = [];

  // Precompute parking-lot, sports-field, playground & building bounds so trees never spawn inside them
  const playgroundZones = (data.parks || []).filter((p) => p.type === 'playground');
  const excludedBoxes = [...(data.parking || []), ...(data.pitches || []), ...playgroundZones]
    .filter((zone) => zone.points && zone.points.length >= 3)
    .map((zone) => ({ points: zone.points, bounds: polygonBounds(zone.points) }));

  const buildingBoxes = (data.buildings || [])
    .filter((b) => b.points && b.points.length >= 3)
    .map((b) => ({
      points: b.points,
      holes: b.holes || null,
      bounds: polygonBounds(b.points),
    }));

  function isInsideAnyBuilding(x, z) {
    const wallPad = 1.8;
    const wallPadSq = wallPad * wallPad;
    for (let i = 0; i < buildingBoxes.length; i++) {
      const { points, holes, bounds } = buildingBoxes[i];
      if (
        x < bounds.minX - wallPad ||
        x > bounds.maxX + wallPad ||
        z < bounds.minZ - wallPad ||
        z > bounds.maxZ + wallPad
      ) {
        continue;
      }
      if (pointInPolygon(x, z, points)) {
        // Allow trees inside open courtyard holes (e.g., Venvi Stonehaven)
        if (holes && holes.some((h) => pointInPolygon(x, z, h))) continue;
        return true;
      }
      // Also keep tree trunks at least 1.8m outside building walls so canopies don't clip into siding
      for (let k = 0; k < points.length; k++) {
        const [ax, az] = points[k];
        const [bx, bz] = points[(k + 1) % points.length];
        if (distSqPointToSegment(x, z, ax, az, bx, bz) < wallPadSq) return true;
      }
    }
    return false;
  }

  // Precompute Hydro One power-line easement segments (Hydro clears tall trees under high-voltage lines)
  const powerSegs = [];
  for (const line of data.powerLines || []) {
    const pts = line.points || [];
    const is500kV = String(line.voltage || '').includes('500000');
    const clearHalfW = is500kV ? 22 : 16;
    const clearSq = clearHalfW * clearHalfW;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      if (Math.abs(ax) > 1200 && Math.abs(bx) > 1200) continue;
      if (Math.abs(az) > 1200 && Math.abs(bz) > 1200) continue;
      powerSegs.push({
        ax,
        az,
        bx,
        bz,
        clearSq,
        minX: Math.min(ax, bx) - clearHalfW,
        maxX: Math.max(ax, bx) + clearHalfW,
        minZ: Math.min(az, bz) - clearHalfW,
        maxZ: Math.max(az, bz) + clearHalfW,
      });
    }
  }

  function isInPowerEasement(x, z) {
    for (let i = 0; i < powerSegs.length; i++) {
      const s = powerSegs[i];
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      if (distSqPointToSegment(x, z, s.ax, s.az, s.bx, s.bz) <= s.clearSq) return true;
    }
    return false;
  }

  // Precompute road & walking-path clearance corridors so trees never block sidewalks, trails, or streets
  const corridorClearance = {
    primary: 8.6,
    primary_link: 5.5,
    secondary: 7.6,
    secondary_link: 5.2,
    tertiary: 6.3,
    tertiary_link: 4.8,
    unclassified: 5.2,
    residential: 5.0,
    living_street: 4.0,
    service: 3.4,
    cycleway: 2.8,
    footway: 2.5,
    path: 2.5,
    pedestrian: 2.8,
    track: 2.6,
  };

  const roadClearSegs = [];
  for (const r of data.roads || []) {
    const clear = corridorClearance[r.type];
    if (!clear || !r.points || r.points.length < 2) continue;
    const clearSq = clear * clear;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      roadClearSegs.push({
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

  function isOnRoadOrPath(x, z) {
    for (let i = 0; i < roadClearSegs.length; i++) {
      const s = roadClearSegs[i];
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      if (distSqPointToSegment(x, z, s.ax, s.az, s.bx, s.bz) <= s.clearSq) return true;
    }
    return false;
  }

  function isInExcludedZone(x, z) {
    if (isInPowerEasement(x, z)) return true;
    if (isOnRoadOrPath(x, z)) return true;
    if (isInsideAnyBuilding(x, z)) return true;
    for (let i = 0; i < excludedBoxes.length; i++) {
      const { points, bounds } = excludedBoxes[i];
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
      if (pointInPolygon(x, z, points)) return true;
    }
    return false;
  }

  // 1. Exact OSM-mapped trees (skip any inside parking lots, sports fields, or hydro easement)
  const osmTreeCells = new Map();
  const addOsmCell = (x, z) => {
    const k = `${Math.floor(x / 6)},${Math.floor(z / 6)}`;
    let list = osmTreeCells.get(k);
    if (!list) {
      list = [];
      osmTreeCells.set(k, list);
    }
    list.push([x, z]);
  };
  const nearExistingTree = (x, z, minDist = 4.8) => {
    const cx = Math.floor(x / 6);
    const cz = Math.floor(z / 6);
    const minSq = minDist * minDist;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = osmTreeCells.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          if ((x - list[i][0]) ** 2 + (z - list[i][1]) ** 2 < minSq) return true;
        }
      }
    }
    return false;
  };

  for (const [x, z] of data.trees || []) {
    if (isInExcludedZone(x, z)) continue;
    addOsmCell(x, z);
    placements.push({
      x,
      z,
      scale: 0.85 + rng() * 0.55,
      conifer: rng() < 0.38,
      rot: rng() * Math.PI * 2,
    });
  }

  // 1b. Residential front-yard & backyard trees (deduped against OSM trees & excluded zones)
  for (const yt of yardTreeSpots) {
    if (isInExcludedZone(yt.x, yt.z) || nearExistingTree(yt.x, yt.z, 4.8)) continue;
    addOsmCell(yt.x, yt.z);
    placements.push({
      x: yt.x,
      z: yt.z,
      scale: yt.scale,
      conifer: yt.conifer,
      rot: rng() * Math.PI * 2,
    });
  }

  // 2. Dense low-poly forest inside dark-green woodlots (roughly doubled density, cleared under power lines)
  for (const w of data.woods || []) {
    if (!w.points || w.points.length < 3) continue;
    const b = polygonBounds(w.points);
    const target = Math.min(1050, Math.max(40, Math.floor(b.area / 48)));
    let placed = 0;
    let tries = 0;
    while (placed < target && tries < target * 4) {
      tries++;
      const x = b.minX + rng() * (b.maxX - b.minX);
      const z = b.minZ + rng() * (b.maxZ - b.minZ);
      if (pointInPolygon(x, z, w.points) && !isInExcludedZone(x, z)) {
        placements.push({
          x,
          z,
          scale: 0.9 + rng() * 0.75,
          conifer: rng() < 0.55,
          rot: rng() * Math.PI * 2,
        });
        placed++;
      }
    }
  }

  // 3. Light scatter around park edges (avoiding pitches/playgrounds and parking lots)
  for (const p of data.parks || []) {
    if (p.type === 'pitch' || p.type === 'playground') continue;
    if (!p.points || p.points.length < 3) continue;
    const b = polygonBounds(p.points);
    const target = Math.min(45, Math.max(4, Math.floor(b.area / 900)));
    let placed = 0;
    let tries = 0;
    while (placed < target && tries < target * 5) {
      tries++;
      const x = b.minX + rng() * (b.maxX - b.minX);
      const z = b.minZ + rng() * (b.maxZ - b.minZ);
      if (pointInPolygon(x, z, p.points) && !isInExcludedZone(x, z)) {
        placements.push({
          x,
          z,
          scale: 0.95 + rng() * 0.55,
          conifer: rng() < 0.35,
          rot: rng() * Math.PI * 2,
        });
        placed++;
      }
    }
  }

  // 4. Landscaping trees in front of (South, facing Stonehaven Dr) and behind (North) Venvi Stonehaven
  const venvi = (data.buildings || []).find((b) => String(b.id) === '8447706-258179672');
  if (venvi && venvi.points && venvi.points.length >= 3) {
    const vb = polygonBounds(venvi.points);
    const venviZones = [
      // Front lawn / boulevard strip facing Stonehaven Dr (South)
      { minX: vb.minX - 6, maxX: vb.maxX + 6, minZ: vb.maxZ + 3, maxZ: vb.maxZ + 34, target: 18, minDist: 6.5, coniferChance: 0.3 },
      // Rear treed buffer behind Venvi (North)
      { minX: vb.minX - 10, maxX: vb.maxX + 10, minZ: vb.minZ - 28, maxZ: vb.minZ - 3, target: 22, minDist: 6.0, coniferChance: 0.45 },
    ];
    for (const zDef of venviZones) {
      let placed = 0;
      let tries = 0;
      while (placed < zDef.target && tries < zDef.target * 14) {
        tries++;
        const x = zDef.minX + rng() * (zDef.maxX - zDef.minX);
        const z = zDef.minZ + rng() * (zDef.maxZ - zDef.minZ);
        if (isInExcludedZone(x, z) || nearExistingTree(x, z, zDef.minDist)) continue;
        addOsmCell(x, z);
        placements.push({
          x,
          z,
          scale: 0.85 + rng() * 0.5,
          conifer: rng() < zDef.coniferChance,
          rot: rng() * Math.PI * 2,
        });
        placed++;
      }
    }
  }

  const conifers = placements.filter((t) => t.conifer);
  const deciduous = placements.filter((t) => !t.conifer);

  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6);
  trunkGeo.translate(0, 1.6, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4330,
    roughness: 0.95,
  });

  const pineGeo = new THREE.ConeGeometry(2.5, 7.2, 7);
  pineGeo.translate(0, 5.4, 0);
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
  });

  const crownGeo = new THREE.IcosahedronGeometry(2.6, 0);
  crownGeo.scale(1.0, 0.88, 1.0);
  crownGeo.translate(0, 4.9, 0);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
  });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
  trunks.castShadow = false;
  trunks.receiveShadow = true;

  const pines = new THREE.InstancedMesh(pineGeo, pineMat, Math.max(1, conifers.length));
  pines.castShadow = true;
  pines.receiveShadow = true;

  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, Math.max(1, deciduous.length));
  crowns.castShadow = true;
  crowns.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const pineShades = [0x2e5233, 0x355e3a, 0x2a4a31, 0x3c6940];
  const leafShades = [0x4f7d3a, 0x5f8c3f, 0x729642, 0x9aa33c, 0xc78d3a, 0xb86f35];

  placements.forEach((t, i) => {
    dummy.position.set(t.x, getHeight(t.x, t.z) - 0.15, t.z);
    dummy.rotation.set(0, t.rot, 0);
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
  });

  conifers.forEach((t, i) => {
    dummy.position.set(t.x, getHeight(t.x, t.z) - 0.15, t.z);
    dummy.rotation.set(0, t.rot, 0);
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    pines.setMatrixAt(i, dummy.matrix);
    color.setHex(pineShades[i % pineShades.length]);
    pines.setColorAt(i, color);
  });

  deciduous.forEach((t, i) => {
    dummy.position.set(t.x, getHeight(t.x, t.z) - 0.15, t.z);
    dummy.rotation.set(0, t.rot, 0);
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    crowns.setMatrixAt(i, dummy.matrix);
    color.setHex(leafShades[i % leafShades.length]);
    crowns.setColorAt(i, color);
  });

  trunks.instanceMatrix.needsUpdate = true;
  pines.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (pines.instanceColor) pines.instanceColor.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

  group.add(trunks);
  if (conifers.length) group.add(pines);
  if (deciduous.length) group.add(crowns);

  function setSnowMode(enabled) {
    // Frost-dusted pine spruce + pale snowy winter deciduous crowns
    pineMat.color.setHex(enabled ? 0xd2e2e8 : 0xffffff);
    crownMat.color.setHex(enabled ? 0xdde7ef : 0xffffff);
    pineMat.emissive.setHex(enabled ? 0x4b5c6b : 0x000000);
    pineMat.emissiveIntensity = enabled ? 0.25 : 0;
    crownMat.emissive.setHex(enabled ? 0x6b7c8e : 0x000000);
    crownMat.emissiveIntensity = enabled ? 0.32 : 0;
  }

  return { group, count: placements.length, setSnowMode };
}
