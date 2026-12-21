import * as THREE from 'three';
import {
  createCommercialFacadeTexture,
  createFacadeTexture,
  createRoofTexture,
} from './textures.js';
import { mergeAndDispose } from './mergeHelper.js';

function hashId(id) {
  const s = String(id);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function signedAreaXZ(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % points.length];
    sum += x0 * z1 - x1 * z0;
  }
  return sum * 0.5;
}

/**
 * Removes consecutive duplicate vertices and enforces counter-clockwise winding
 * in top-down (X right, Z down) screen-like coordinates so outward wall normals
 * always point cleanly away from the building interior.
 */
function normalizeFootprint(rawPoints) {
  const cleaned = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const p = rawPoints[i];
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.05) {
      cleaned.push(p);
    }
  }
  if (cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.05) {
      cleaned.pop();
    }
  }
  if (cleaned.length < 3) return null;

  // In (X, Z) with Y up, positive signed area (sum of x0*z1 - x1*z0 > 0) is clockwise
  // when viewed from +Y looking down. Keep it positive so (dx, dz) -> outward normal is (dz, -dx)?
  // Let's verify: for square (0,0)->(1,0)->(1,1)->(0,1):
  // area = (0*0 - 1*0) + (1*1 - 1*0) + (1*1 - 0*1) + (0*0 - 0*1) = +2 > 0.
  // Edge 0->1 is (0,0)->(1,0): dx=+1, dz=0. Interior is at z=+0.5, so outward is z=-1 -> (0, -1) = (dz, -dx).
  // Cross product (p1-p0) x (up) = (1,0,0) x (0,1,0) = (0,0,+1) (inward!).
  // So triangle winding (p0_bot, p0_top, p1_top) has cross (0,1,0) x (1,0,0) = (0,0,-1) (OUTWARD!).
  const area = signedAreaXZ(cleaned);
  if (Math.abs(area) < 4) return null;
  return area > 0 ? cleaned : cleaned.slice().reverse();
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

function polygonCentroidAndArea(points) {
  let area2 = 0;
  let cx = 0;
  let cz = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const cross = x0 * z1 - x1 * z0;
    area2 += cross;
    cx += (x0 + x1) * cross;
    cz += (z0 + z1) * cross;
  }
  if (Math.abs(area2) < 1e-4) {
    let sx = 0;
    let sz = 0;
    for (const [x, z] of points) {
      sx += x;
      sz += z;
    }
    return { cx: sx / n, cz: sz / n, area: 0 };
  }
  return { cx: cx / (3 * area2), cz: cz / (3 * area2), area: Math.abs(area2) * 0.5 };
}

/**
 * Builds crisp exterior walls for a normalized (positive XZ area) footprint.
 * Guarantees outward-facing normals and meter-accurate UVs on every wall segment.
 */
function buildWallsGeometry(points, baseY, topY, groundY, tileH = 7.2) {
  const n = points.length;
  const positions = [];
  const uvs = [];
  let runDist = 0;

  const vBot = (baseY - groundY) / tileH;
  const vTop = (topY - groundY) / tileH;

  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.01) continue;

    const u0 = runDist / 12.0;
    const u1 = (runDist + segLen) / 12.0;
    runDist += segLen;

    // Outward-facing quad: (p0_bot, p0_top, p1_top) and (p0_bot, p1_top, p1_bot)
    positions.push(
      x0, baseY, z0,
      x0, topY, z0,
      x1, topY, z1,

      x0, baseY, z0,
      x1, topY, z1,
      x1, baseY, z1
    );

    uvs.push(
      u0, vBot,
      u0, vTop,
      u1, vTop,

      u0, vBot,
      u1, vTop,
      u1, vBot
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a solid horizontal flat roof cap at y = height using ShapeGeometry,
 * bypassing Three.js 0.175 ExtrudeGeometry's missing-lid bug when bevelEnabled is false.
 */
function buildFlatRoofGeometry(points, height, holes = []) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i];
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();

  for (const hPts of holes) {
    if (!hPts || hPts.length < 3) continue;
    const hole = new THREE.Path();
    for (let i = 0; i < hPts.length; i++) {
      const [x, z] = hPts[i];
      if (i === 0) hole.moveTo(x, -z);
      else hole.lineTo(x, -z);
    }
    hole.closePath();
    shape.holes.push(hole);
  }

  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, height, 0);
  return geo;
}

function buildPitchedRoofGeometry(points, baseHeight, roofHeight) {
  const { cx, cz } = polygonCentroidAndArea(points);
  const positions = [];
  const uvs = [];

  // Push eaves outward slightly from centroid for crisp suburban overhang
  const overhang = points.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    const push = Math.min(0.45, len * 0.08);
    return [x + (dx / len) * push, z + (dz / len) * push];
  });

  const n = overhang.length;
  const peakY = baseHeight + roofHeight;

  for (let i = 0; i < n; i++) {
    const [x0, z0] = overhang[i];
    const [x1, z1] = overhang[(i + 1) % n];

    // Outward-facing triangle for positive XZ area footprint
    positions.push(x0, baseHeight, z0);
    positions.push(cx, peakY, cz);
    positions.push(x1, baseHeight, z1);

    const edgeLen = Math.hypot(x1 - x0, z1 - z0);
    uvs.push(0, 0, edgeLen * 0.09, roofHeight * 0.28, edgeLen * 0.18, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Splits a building's walls into camera-facing photo walls (projected linearly
 * across the camera's view axis) and non-facing procedural side/back walls.
 */
function buildPhotoSplitWallsGeometry(points, baseY, topY, groundY, cameraLocal, crop, tileH = 8.4) {
  const [camX, camZ] = cameraLocal;
  const { cx, cz } = polygonCentroidAndArea(points);
  const viewDx = cx - camX;
  const viewDz = cz - camZ;
  const viewLen = Math.hypot(viewDx, viewDz) || 1;
  // Right-hand axis perpendicular to camera-to-building vector
  const rightX = -viewDz / viewLen;
  const rightZ = viewDx / viewLen;

  const photoSegs = [];
  const otherSegs = [];
  let minProj = Infinity;
  let maxProj = -Infinity;

  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.01) continue;

    // Outward normal for positive XZ area footprint: (dz, -dx)
    const nx = (z1 - z0) / segLen;
    const nz = -(x1 - x0) / segLen;
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const toCamX = camX - mx;
    const toCamZ = camZ - mz;
    const toCamLen = Math.hypot(toCamX, toCamZ) || 1;
    const facing = (nx * toCamX + nz * toCamZ) / toCamLen;

    if (facing > 0.2) {
      const p0 = (x0 - cx) * rightX + (z0 - cz) * rightZ;
      const p1 = (x1 - cx) * rightX + (z1 - cz) * rightZ;
      if (p0 < minProj) minProj = p0;
      if (p0 > maxProj) maxProj = p0;
      if (p1 < minProj) minProj = p1;
      if (p1 > maxProj) maxProj = p1;
      photoSegs.push({ x0, z0, x1, z1, p0, p1 });
    } else {
      otherSegs.push({ x0, z0, x1, z1, segLen });
    }
  }

  const uMin = crop?.uMin ?? 0.05;
  const uMax = crop?.uMax ?? 0.95;
  const vMin = crop?.vMin ?? 0.15;
  const vMax = crop?.vMax ?? 0.85;
  const projSpan = Math.max(1, maxProj - minProj);

  const photoPos = [];
  const photoUV = [];
  for (const s of photoSegs) {
    const u0 = uMin + ((s.p0 - minProj) / projSpan) * (uMax - uMin);
    const u1 = uMin + ((s.p1 - minProj) / projSpan) * (uMax - uMin);
    photoPos.push(
      s.x0, baseY, s.z0,
      s.x0, topY, s.z0,
      s.x1, topY, s.z1,

      s.x0, baseY, s.z0,
      s.x1, topY, s.z1,
      s.x1, baseY, s.z1
    );
    photoUV.push(u0, vMin, u0, vMax, u1, vMax, u0, vMin, u1, vMax, u1, vMin);
  }

  const otherPos = [];
  const otherUV = [];
  let runDist = 0;
  const vBot = (baseY - groundY) / tileH;
  const vTop = (topY - groundY) / tileH;
  for (const s of otherSegs) {
    const u0 = runDist / 12.0;
    const u1 = (runDist + s.segLen) / 12.0;
    runDist += s.segLen;
    otherPos.push(
      s.x0, baseY, s.z0,
      s.x0, topY, s.z0,
      s.x1, topY, s.z1,

      s.x0, baseY, s.z0,
      s.x1, topY, s.z1,
      s.x1, baseY, s.z1
    );
    otherUV.push(u0, vBot, u0, vTop, u1, vTop, u0, vBot, u1, vTop, u1, vBot);
  }

  const makeGeo = (pos, uv) => {
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  };

  return {
    photoGeo: makeGeo(photoPos, photoUV),
    otherGeo: makeGeo(otherPos, otherUV),
  };
}

export function buildBuildings(data, facadeManifest = {}, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'buildings';
  const texLoader = new THREE.TextureLoader();

  const residentialPalettes = [
    { baseColor: '#dfd3c3', trimColor: '#f5efe6', siding: true }, // warm cream
    { baseColor: '#c9bba8', trimColor: '#efe9e1', siding: true }, // taupe
    { baseColor: '#b56c54', trimColor: '#efe8de', siding: false }, // warm brick
    { baseColor: '#8d5b4c', trimColor: '#ebe4dc', siding: false }, // red-brown brick
    { baseColor: '#b9c4cc', trimColor: '#f0f4f7', siding: true }, // slate blue siding
    { baseColor: '#c9c6be', trimColor: '#f2f0ec', siding: true }, // cool light grey
    { baseColor: '#a89f91', trimColor: '#ece7df', siding: false }, // stone/greige
  ];

  const roofPalettes = ['#3e4248', '#4f463e', '#59483b', '#363b42', '#5b5f66'];

  const facadeMaterials = residentialPalettes.map((p, i) => {
    const { map, emissiveMap } = createFacadeTexture({ ...p, seed: 300 + i * 17 });
    return new THREE.MeshStandardMaterial({
      map,
      emissiveMap,
      emissive: new THREE.Color(0xffbe66),
      emissiveIntensity: 0.12,
      roughness: 0.85,
      metalness: 0.05,
    });
  });

  const commTex = createCommercialFacadeTexture();
  const commercialMat = new THREE.MeshStandardMaterial({
    map: commTex.map,
    emissiveMap: commTex.emissiveMap,
    emissive: new THREE.Color(0xffd28a),
    emissiveIntensity: 0.15,
    roughness: 0.55,
    metalness: 0.25,
  });

  const roofMaterials = roofPalettes.map((col, i) => {
    const map = createRoofTexture(col, 500 + i * 29);
    return new THREE.MeshStandardMaterial({
      map,
      roughness: 0.9,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
  });

  const flatRoofMat = new THREE.MeshStandardMaterial({
    color: 0x62676e,
    roughness: 0.9,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });

  const garageWallMat = new THREE.MeshStandardMaterial({
    color: 0xd0c9bf,
    roughness: 0.9,
    metalness: 0.02,
  });

  // Bucket static geometries by material so 1,813 buildings render in ~16 draw calls instead of ~3,600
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

  let count = 0;

  for (const b of data.buildings || []) {
    if (!b.points || b.points.length < 3) continue;

    const ring = normalizeFootprint(b.points);
    if (!ring) continue;

    const r = hashId(b.id);
    const { cx, cz, area } = polygonCentroidAndArea(ring);
    if (area < 6) continue;

    const type = (b.type || 'yes').toLowerCase();
    const isGarage = type === 'garage' || type === 'garages' || type === 'shed';
    const isCommercial =
      type === 'retail' ||
      type === 'commercial' ||
      type === 'school' ||
      type === 'civic' ||
      type === 'public' ||
      type === 'community_centre' ||
      type === 'apartments' ||
      area > 650;

    let wallHeight = b.height;
    if (!b.hasExplicitHeight && !isGarage) {
      if (type === 'retail' || type === 'commercial') {
        // Suburban strip-mall / plaza buildings are typically single-story (~4.6–5.3m)
        wallHeight = 4.6 + r * 0.7;
      } else if (type === 'school' || type === 'civic' || type === 'public' || type === 'community_centre') {
        // Schools and community centres are typically 2 stories (~7.4–8.2m)
        wallHeight = 7.4 + r * 0.8;
      } else if (type === 'apartments') {
        wallHeight = 11.5 + r * 2.5;
      } else if (isCommercial) {
        wallHeight = 5.2 + r * 1.4;
      } else if (type === 'terrace' || type === 'townhouse') {
        wallHeight = 6.8 + r * 1.4;
      } else {
        wallHeight = r < 0.28 ? 4.4 + r * 1.8 : 6.0 + r * 1.9;
      }
    }

    // Sample terrain under footprint: extend foundation skirt down so no corner floats on slopes
    let minGroundY = getHeight(cx, cz);
    let sumGroundY = minGroundY;
    for (let i = 0; i < ring.length; i++) {
      const gy = getHeight(ring[i][0], ring[i][1]);
      if (gy < minGroundY) minGroundY = gy;
      sumGroundY += gy;
    }
    const groundY = sumGroundY / (ring.length + 1);
    const baseY = minGroundY - 1.8;
    const topY = groundY + wallHeight;

    const wallMat = isGarage
      ? garageWallMat
      : isCommercial
        ? commercialMat
        : facadeMaterials[Math.floor(r * facadeMaterials.length) % facadeMaterials.length];

    // Normalize any courtyard hole rings (reversed winding so walls face inward into the courtyard!)
    const holeRings = [];
    for (const rawHole of b.holes || []) {
      const normHole = normalizeFootprint(rawHole);
      if (normHole) holeRings.push(normHole.slice().reverse());
    }

    const wallTileH = isCommercial ? 8.6 : 7.2;

    const customFacade = facadeManifest[String(b.id)];
    if (customFacade?.image && customFacade?.cameraLocal) {
      const photoTex = texLoader.load(customFacade.image);
      photoTex.colorSpace = THREE.SRGBColorSpace;
      const photoMat = new THREE.MeshStandardMaterial({
        map: photoTex,
        roughness: 0.85,
        metalness: 0.04,
      });

      const { photoGeo, otherGeo } = buildPhotoSplitWallsGeometry(
        ring,
        baseY,
        topY,
        groundY,
        customFacade.cameraLocal,
        customFacade.crop,
        wallTileH
      );
      if (photoGeo) {
        const photoMesh = new THREE.Mesh(photoGeo, photoMat);
        photoMesh.castShadow = true;
        photoMesh.receiveShadow = true;
        group.add(photoMesh);
      }
      if (otherGeo) pushGeo(wallMat, otherGeo);
    } else {
      pushGeo(wallMat, buildWallsGeometry(ring, baseY, topY, groundY, wallTileH));
    }

    // Courtyard interior walls for multipolygon buildings (e.g. Venvi Stonehaven)
    for (const holeRing of holeRings) {
      pushGeo(wallMat, buildWallsGeometry(holeRing, baseY, topY, groundY, wallTileH));
    }

    // Pitched/hipped roofs for compact residential footprints whose centroid lies inside;
    // solid flat roof cap (with courtyard hole cutouts) for commercial/public/complex footprints.
    const wantPitchedRoof =
      !isCommercial &&
      holeRings.length === 0 &&
      b.roof !== 'flat' &&
      area < 420 &&
      ring.length <= 12 &&
      pointInPolygon(cx, cz, ring);

    if (wantPitchedRoof) {
      const roofH = isGarage ? 1.1 : Math.min(3.4, Math.max(1.8, Math.sqrt(area) * 0.22));
      const roofGeo = buildPitchedRoofGeometry(ring, topY, roofH);
      const roofMat = roofMaterials[Math.floor(hashId(b.id + 'r') * roofMaterials.length)];
      pushGeo(roofMat, roofGeo);
    } else {
      pushGeo(flatRoofMat, buildFlatRoofGeometry(ring, topY, holeRings));
    }

    count++;
  }

  for (const [mat, geos] of buckets.entries()) {
    const merged = mergeAndDispose(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const roofOrigMaps = roofMaterials.map((m) => m.map);

  function setSnowMode(enabled) {
    for (let i = 0; i < roofMaterials.length; i++) {
      roofMaterials[i].map = enabled ? null : roofOrigMaps[i];
      roofMaterials[i].color.setHex(enabled ? 0xeaf0f6 : 0xffffff);
      roofMaterials[i].needsUpdate = true;
    }
    flatRoofMat.color.setHex(enabled ? 0xe2eaf2 : 0x62676e);
  }

  return {
    group,
    count,
    windowMaterials: [...facadeMaterials, commercialMat],
    setSnowMode,
  };
}
