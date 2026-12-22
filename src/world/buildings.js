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

function createBulbGlowTexture() {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.35, 'rgba(255, 255, 255, 0.9)');
  g.addColorStop(0.7, 'rgba(255, 255, 255, 0.32)');
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const XMAS_PALETTES = [
  [0xff2b2b, 0x22e555],                               // Red & Green
  [0xff2b2b, 0xfff6e5, 0x22e555],                     // Red, White & Green
  [0xfff8eb, 0x38bdf8, 0x7dd3fc],                     // White & Sky Blue
  [0xff2b2b, 0xffc422, 0x2b8cff, 0x22e555],           // Classic Multicolor
  [0xff3898, 0x22d3ee, 0xfacc15, 0xff3b30, 0x22c55e], // Jewel Multicolor
  [0xffdf99, 0xfff5dc],                               // Warm White
];

/**
 * Splits residential house walls into street-facing front walls (brick or brick+siding)
 * and side/back walls (beige / warm-cream vinyl siding), and optionally appends
 * festive Christmas light bulbs along the front eaves.
 */
function buildFrontAndSideWallsGeometry(
  points,
  baseY,
  topY,
  groundY,
  toRoadX,
  toRoadZ,
  tileH = 7.2,
  xmasOut = null
) {
  const n = points.length;
  const frontPos = [];
  const frontUV = [];
  const sidePos = [];
  const sideUV = [];

  const vBot = (baseY - groundY) / tileH;
  const vTop = (topY - groundY) / tileH;
  let frontRun = 0;
  let sideRun = 0;

  // Pass 1: classify each edge as street-facing front vs side/back
  const isFront = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.01) continue;
    // Outward normal for normalized positive-XZ footprint is (dz, -dx)
    const nx = (z1 - z0) / segLen;
    const nz = -(x1 - x0) / segLen;
    isFront[i] = nx * toRoadX + nz * toRoadZ > 0.35;
  }

  // Pass 2: any perpendicular return wall sandwiched between two front walls is also part of the front facade
  const finalFront = isFront.slice();
  for (let i = 0; i < n; i++) {
    if (!isFront[i] && isFront[(i - 1 + n) % n] && isFront[(i + 1) % n]) {
      finalFront[i] = true;
    }
  }

  let bulbIndex = 0;
  const tmpCol = new THREE.Color();

  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.01) continue;

    const front = finalFront[i];
    const targetPos = front ? frontPos : sidePos;
    const targetUV = front ? frontUV : sideUV;
    const run = front ? frontRun : sideRun;
    const u0 = run / 12.0;
    const u1 = (run + segLen) / 12.0;
    if (front) frontRun += segLen;
    else sideRun += segLen;

    // String glowing Christmas lights cleanly along front fascia / roofline eaves
    if (front && xmasOut) {
      const nx = (z1 - z0) / segLen;
      const nz = -(x1 - x0) / segLen;
      const step = 0.72;
      const numBulbs = Math.max(2, Math.floor(segLen / step));
      const pal = xmasOut.palette;
      for (let b = 0; b <= numBulbs; b++) {
        const t = b / numBulbs;
        const bx = x0 + (x1 - x0) * t + nx * 0.28;
        const bz = z0 + (z1 - z0) * t + nz * 0.28;
        // Slight gentle scallop drape along the roofline eave
        const scallop = Math.sin(t * Math.PI * Math.max(1, Math.round(segLen / 3.5))) * 0.08;
        const by = topY - 0.14 - Math.abs(scallop);
        xmasOut.positions.push(bx, by, bz);
        tmpCol.setHex(pal[bulbIndex % pal.length]);
        xmasOut.colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
        bulbIndex++;
      }
    }

    targetPos.push(
      x0, baseY, z0,
      x0, topY, z0,
      x1, topY, z1,

      x0, baseY, z0,
      x1, topY, z1,
      x1, baseY, z1
    );

    targetUV.push(
      u0, vBot,
      u0, vTop,
      u1, vTop,

      u0, vBot,
      u1, vTop,
      u1, vBot
    );
  }

  const makeGeo = (pos, uv) => {
    if (!pos.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    return geo;
  };

  return {
    frontGeo: makeGeo(frontPos, frontUV),
    sideGeo: makeGeo(sidePos, sideUV),
  };
}

function closestRoadDirection(cx, cz, roadSegs) {
  let bestDx = 0;
  let bestDz = 1;
  let bestDistSq = 45 * 45;
  for (let i = 0; i < roadSegs.length; i++) {
    const s = roadSegs[i];
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-4) continue;
    let t = ((cx - s.ax) * dx + (cz - s.az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const rx = s.ax + dx * t;
    const rz = s.az + dz * t;
    const dSq = (cx - rx) ** 2 + (cz - rz) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestDx = rx - cx;
      bestDz = rz - cz;
    }
  }
  const len = Math.hypot(bestDx, bestDz) || 1;
  return { x: bestDx / len, z: bestDz / len };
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

  // Authentic Bridlewood front-facade palettes: mostly varied brick, plus brick+siding split fronts
  const frontBrickPalettes = [
    { baseColor: '#9b4a3c', trimColor: '#f2ece2', siding: false }, // traditional red brick
    { baseColor: '#be8376', trimColor: '#f4eee6', siding: false }, // lighter rose-clay brick (pinker without being pink)
    { baseColor: '#969899', trimColor: '#f1f2f0', siding: false }, // weathered grey brick
    { baseColor: '#c6af92', trimColor: '#f4efe6', siding: false }, // warm sandstone-beige brick
    { baseColor: '#8d5342', trimColor: '#efe9df', siding: false }, // classic russet-red brick
    { baseColor: '#b57b6f', upperColor: '#dad0be', trimColor: '#f2ede4', brickAndSiding: true }, // lighter clay brick + beige siding
    { baseColor: '#9b4a3c', upperColor: '#ded4bc', trimColor: '#f4efe5', brickAndSiding: true }, // red brick + warm cream siding
    { baseColor: '#969899', upperColor: '#d7cfc0', trimColor: '#f1f0ec', brickAndSiding: true }, // grey brick + soft beige siding
  ];

  // Side & back wall siding palettes: classic suburban beige and warm creamy-beige tones
  const sideSidingPalettes = [
    { baseColor: '#d8cebe', trimColor: '#f2ede4', siding: true }, // classic light beige siding
    { baseColor: '#dfd6ba', trimColor: '#f5f0e2', siding: true }, // warm cream-beige (subtle yellow undertone)
    { baseColor: '#cfc4b2', trimColor: '#efe9df', siding: true }, // soft sand-beige siding
    { baseColor: '#e2dac2', trimColor: '#f5f1e6', siding: true }, // pale warm-vanilla beige
  ];

  const roofPalettes = ['#3e4248', '#4f463e', '#59483b', '#363b42', '#5b5f66'];

  const makeFacadeMat = (p, seed) => {
    const { map, emissiveMap } = createFacadeTexture({ ...p, seed });
    return new THREE.MeshStandardMaterial({
      map,
      emissiveMap,
      emissive: new THREE.Color(0xffbe66),
      emissiveIntensity: 0.12,
      roughness: 0.85,
      metalness: 0.05,
    });
  };

  const frontFacadeMaterials = frontBrickPalettes.map((p, i) =>
    makeFacadeMat({ ...p, frontFacade: true }, 300 + i * 19)
  );
  const sideFacadeMaterials = sideSidingPalettes.map((p, i) => makeFacadeMat(p, 700 + i * 23));

  // Precompute drivable street segments to orient each house's brick front toward its street
  const drivableTypes = new Set(['residential', 'tertiary', 'secondary', 'unclassified', 'living_street']);
  const roadSegs = [];
  for (const r of data.roads || []) {
    if (!drivableTypes.has(r.type) || !r.points || r.points.length < 2) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      roadSegs.push({
        ax: r.points[i][0],
        az: r.points[i][1],
        bx: r.points[i + 1][0],
        bz: r.points[i + 1][1],
      });
    }
  }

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

  // Single-draw-call Christmas light bulb buffers (~1 in 12 houses, visible on Dusk + Snow)
  const xmasPositions = [];
  const xmasColors = [];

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
        wallHeight = 6.8 + r * 1.1;
      } else {
        // Full 2-story suburban Bridlewood homes (~6.3–7.4m) so upper-story windows are never sliced by the roofline
        wallHeight = 6.3 + r * 1.1;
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

    const frontMat = isGarage
      ? garageWallMat
      : isCommercial
        ? commercialMat
        : frontFacadeMaterials[Math.floor(r * frontFacadeMaterials.length) % frontFacadeMaterials.length];

    const sideMat = isGarage
      ? garageWallMat
      : isCommercial
        ? commercialMat
        : sideFacadeMaterials[Math.floor(hashId(b.id + 's') * sideFacadeMaterials.length) % sideFacadeMaterials.length];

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
      if (otherGeo) pushGeo(sideMat, otherGeo);
    } else if (!isCommercial && !isGarage && roadSegs.length) {
      // Residential homes: brick (or brick+siding) facing the street, beige/warm-cream siding on sides & back
      const toRoad = closestRoadDirection(cx, cz, roadSegs);
      const rXmas = hashId(b.id + 'xm');
      const hasXmas = rXmas < 1 / 5;
      const xmasOut = hasXmas
        ? {
            positions: xmasPositions,
            colors: xmasColors,
            palette: XMAS_PALETTES[Math.floor(hashId(b.id + 'xp') * XMAS_PALETTES.length)],
          }
        : null;
      const { frontGeo, sideGeo } = buildFrontAndSideWallsGeometry(
        ring,
        baseY,
        topY,
        groundY,
        toRoad.x,
        toRoad.z,
        wallTileH,
        xmasOut
      );
      if (frontGeo) pushGeo(frontMat, frontGeo);
      if (sideGeo) pushGeo(sideMat, sideGeo);
    } else {
      pushGeo(frontMat, buildWallsGeometry(ring, baseY, topY, groundY, wallTileH));
    }

    // Courtyard interior walls for multipolygon buildings (e.g. Venvi Stonehaven)
    for (const holeRing of holeRings) {
      pushGeo(sideMat, buildWallsGeometry(holeRing, baseY, topY, groundY, wallTileH));
    }

    // Pitched/hipped roofs for residential footprints (including multi-corner bay-window/bump-out homes)
    // whose centroid lies inside; solid flat roof cap for commercial/public/courtyard footprints.
    const wantPitchedRoof =
      !isCommercial &&
      holeRings.length === 0 &&
      b.roof !== 'flat' &&
      area < 500 &&
      ring.length <= 28 &&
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

  let christmasLights = null;
  if (xmasPositions.length) {
    const xmasGeo = new THREE.BufferGeometry();
    xmasGeo.setAttribute('position', new THREE.Float32BufferAttribute(xmasPositions, 3));
    xmasGeo.setAttribute('color', new THREE.Float32BufferAttribute(xmasColors, 3));
    const xmasMat = new THREE.PointsMaterial({
      map: createBulbGlowTexture(),
      size: 1.55,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    christmasLights = new THREE.Points(xmasGeo, xmasMat);
    christmasLights.name = 'christmas-lights';
    christmasLights.visible = false;
    group.add(christmasLights);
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

  function setChristmasLightsVisible(visible) {
    if (christmasLights) christmasLights.visible = visible;
  }

  return {
    group,
    count,
    windowMaterials: [...frontFacadeMaterials, ...sideFacadeMaterials, commercialMat],
    setSnowMode,
    setChristmasLightsVisible,
  };
}
