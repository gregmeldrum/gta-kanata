import * as THREE from 'three';
import { createFrontDoorTexture, createGarageDoorTexture } from './textures.js';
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

function closestPointOnSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) {
    return { x: ax, z: az, distSq: (px - ax) ** 2 + (pz - az) ** 2 };
  }
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const x = ax + dx * t;
  const z = az + dz * t;
  return { x, z, distSq: (px - x) ** 2 + (pz - z) ** 2 };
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
  if (Math.abs(area2) < 1e-4) return { cx: points[0][0], cz: points[0][1], area: 0 };
  return { cx: cx / (3 * area2), cz: cz / (3 * area2), area: Math.abs(area2) * 0.5 };
}

function appendQuadRibbon(positions, uvs, startX, startZ, endX, endZ, width, yOffset, getHeight, segs = 3) {
  const dx = endX - startX;
  const dz = endZ - startZ;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return;
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz;
  const nz = ux;
  const halfW = width * 0.5;

  for (let s = 0; s < segs; s++) {
    const t0 = s / segs;
    const t1 = (s + 1) / segs;
    const ax = startX + dx * t0;
    const az = startZ + dz * t0;
    const bx = startX + dx * t1;
    const bz = startZ + dz * t1;

    const p0x = ax + nx * halfW;
    const p0z = az + nz * halfW;
    const p1x = ax - nx * halfW;
    const p1z = az - nz * halfW;
    const p2x = bx + nx * halfW;
    const p2z = bz + nz * halfW;
    const p3x = bx - nx * halfW;
    const p3z = bz - nz * halfW;

    positions.push(
      p0x, getHeight(p0x, p0z) + yOffset, p0z,
      p2x, getHeight(p2x, p2z) + yOffset, p2z,
      p1x, getHeight(p1x, p1z) + yOffset, p1z,

      p1x, getHeight(p1x, p1z) + yOffset, p1z,
      p2x, getHeight(p2x, p2z) + yOffset, p2z,
      p3x, getHeight(p3x, p3z) + yOffset, p3z
    );

    const v0 = t0 * len * 0.2;
    const v1 = t1 * len * 0.2;
    uvs.push(0, v0, 0, v1, 1, v0, 1, v0, 0, v1, 1, v1);
  }
}

function appendBox(bucket, w, h, d, x, y, z, rotY) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
  geo.applyMatrix4(m);
  bucket.push(geo);
}

/**
 * Builds driveways, front-facing garage doors, front porches/walkways, and
 * computes clean spawn locations for parked driveway cars and backyard pools.
 */
export function buildDriveways(data, getHeight = () => 0, fencesData = null) {
  const group = new THREE.Group();
  group.name = 'driveways-and-entries';

  const drivableTypes = new Set([
    'residential',
    'tertiary',
    'secondary',
    'unclassified',
    'living_street',
  ]);

  const sideStreetTypes = new Set(['residential', 'living_street']);
  const sideSegments = [];
  const majorSegments = [];
  const segments = [];
  for (const r of data.roads || []) {
    if (!drivableTypes.has(r.type) || !r.points || r.points.length < 2) continue;
    const isSide = sideStreetTypes.has(r.type);
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      const seg = { ax, az, bx, bz };
      segments.push(seg);
      if (isSide) sideSegments.push(seg);
      else majorSegments.push(seg);
    }
  }

  // Precompute surveyed fence segments with bounding boxes so backyard pools never get cut by fences
  const fenceSegs = [];
  for (const f of fencesData?.fences || []) {
    const pts = f.points || [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      fenceSegs.push({
        ax,
        az,
        bx,
        bz,
        minX: Math.min(ax, bx) - 6.5,
        maxX: Math.max(ax, bx) + 6.5,
        minZ: Math.min(az, bz) - 6.5,
        maxZ: Math.max(az, bz) + 6.5,
      });
    }
  }

  // Precompute building centroids for quick backyard pool clearance checks
  const buildingCenters = [];
  for (const b of data.buildings || []) {
    if (!b.points || b.points.length < 3) continue;
    const { cx, cz, area } = polygonCentroidAndArea(b.points);
    buildingCenters.push({ cx, cz, radius: Math.sqrt(area) * 0.65 });
  }

  const drivewayPos = [];
  const drivewayUV = [];
  const walkwayPos = [];
  const walkwayUV = [];

  // Light, realistic suburban neutral palette shared between each house's garage door & front entry door
  const doorPalette = [
    0xf2f0eb, // crisp off-white
    0xe6dfd3, // warm almond
    0xd8cebe, // light sandstone
    0xc8bfb2, // soft greige / taupe
    0xbfc6cc, // light dove grey
    0xa9a297, // medium warm putty
  ];

  const garageDoorBuckets = doorPalette.map(() => []);
  const frontDoorBuckets = doorPalette.map(() => []);
  const porchConcreteGeos = [];

  const drivewayCarSpots = [];
  const backyardPoolSpots = [];
  const yardTreeSpots = [];

  let count = 0;
  const yDriveway = 0.105;
  const yWalkway = 0.118;

  for (const b of data.buildings || []) {
    if (!b.points || b.points.length < 3) continue;

    const type = (b.type || 'yes').toLowerCase();
    if (
      type === 'shed' ||
      type === 'retail' ||
      type === 'commercial' ||
      type === 'school' ||
      type === 'civic' ||
      type === 'public' ||
      type === 'community_centre' ||
      type === 'apartments'
    ) {
      continue;
    }

    const { cx, cz, area } = polygonCentroidAndArea(b.points);
    if (area < 35 || area > 520) continue;

    // 1. Closest point on a quiet side street vs major collector road:
    //    On corner lots, strongly favour the residential side street over the bigger collector road!
    let bestSide = null;
    let bestSideSq = 38 * 38;
    for (let i = 0; i < sideSegments.length; i++) {
      const s = sideSegments[i];
      const hit = closestPointOnSegment(cx, cz, s.ax, s.az, s.bx, s.bz);
      if (hit.distSq < bestSideSq) {
        bestSideSq = hit.distSq;
        bestSide = hit;
      }
    }

    let bestMajor = null;
    let bestMajorSq = 38 * 38;
    for (let i = 0; i < majorSegments.length; i++) {
      const s = majorSegments[i];
      const hit = closestPointOnSegment(cx, cz, s.ax, s.az, s.bx, s.bz);
      if (hit.distSq < bestMajorSq) {
        bestMajorSq = hit.distSq;
        bestMajor = hit;
      }
    }

    let bestRoad = null;
    let targetSegments = segments;
    if (bestSide && (!bestMajor || Math.sqrt(bestSideSq) <= Math.sqrt(bestMajorSq) + 12)) {
      bestRoad = bestSide;
      targetSegments = sideSegments;
    } else if (bestMajor) {
      bestRoad = bestMajor;
      targetSegments = majorSegments;
    }
    if (!bestRoad) continue;

    // 2. Pick the closest street-facing wall facet wide enough for a garage (falls back to closest edge)
    const pts = b.points;
    const toRoadDx = bestRoad.x - cx;
    const toRoadDz = bestRoad.z - cz;
    const toRoadLen = Math.hypot(toRoadDx, toRoadDz) || 1;
    const toRoadX = toRoadDx / toRoadLen;
    const toRoadZ = toRoadDz / toRoadLen;

    let bestFacet = null;
    let bestFacetDistSq = Infinity;
    let fallbackEdge = null;
    let fallbackDistSq = Infinity;
    const frontFacets = [];

    for (let i = 0; i < pts.length; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[(i + 1) % pts.length];
      const eLen = Math.hypot(bx - ax, bz - az);
      if (eLen < 0.5) continue;

      const hit = closestPointOnSegment(bestRoad.x, bestRoad.z, ax, az, bx, bz);
      if (hit.distSq < fallbackDistSq) {
        fallbackDistSq = hit.distSq;
        fallbackEdge = { idx: i, ax, az, bx, bz, eLen, hit };
      }

      // Compute outward wall normal pointing away from building centroid
      let wnx = -(bz - az) / eLen;
      let wnz = (bx - ax) / eLen;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      if (wnx * (mx - cx) + wnz * (mz - cz) < 0) {
        wnx = -wnx;
        wnz = -wnz;
      }

      const facesRoad = wnx * toRoadX + wnz * toRoadZ;
      if (facesRoad > 0.35 && eLen >= 2.2) {
        frontFacets.push({ idx: i, ax, az, bx, bz, eLen, hit, wnx, wnz });
      }
      if (facesRoad > 0.45 && eLen >= 2.8 && hit.distSq < bestFacetDistSq) {
        bestFacetDistSq = hit.distSq;
        bestFacet = { idx: i, ax, az, bx, bz, eLen, hit, wnx, wnz };
      }
    }

    const chosen = bestFacet || fallbackEdge;
    if (!chosen) continue;

    const frontDist = Math.sqrt(chosen.hit.distSq);
    if (frontDist < 4.5 || frontDist > 26) continue;

    const r = hashId(b.id);
    const r2 = hashId(b.id + 'p');

    const edgeLen = chosen.eLen;
    const ex = (chosen.bx - chosen.ax) / edgeLen;
    const ez = (chosen.bz - chosen.az) / edgeLen;

    // 3. Clamp garage door & driveway start strictly inside [margin, edgeLen - margin]
    const width = area > 170 ? 4.4 : 3.2;
    const doorW = Math.min(width * 0.9, edgeLen - 0.6);
    const canPlaceGarage = doorW >= 2.2;
    const doorMargin = canPlaceGarage ? doorW * 0.5 + 0.3 : 0.5;

    // Project road point onto edge [0, edgeLen], with side preference on wide facades
    let sGarage = (chosen.hit.x - chosen.ax) * ex + (chosen.hit.z - chosen.az) * ez;
    let garageSideSign = r > 0.5 ? 1 : -1;
    if (edgeLen > 6.8 && canPlaceGarage) {
      sGarage = garageSideSign > 0 ? edgeLen - doorMargin - 0.3 : doorMargin + 0.3;
    }
    sGarage = Math.max(doorMargin, Math.min(edgeLen - doorMargin, sGarage));

    const hx = chosen.ax + ex * sGarage;
    const hz = chosen.az + ez * sGarage;

    // Recompute exact road target from clamped driveway start on the chosen street tier
    let roadTarget = bestRoad;
    let minRoadSq = Infinity;
    for (let i = 0; i < targetSegments.length; i++) {
      const s = targetSegments[i];
      const hit = closestPointOnSegment(hx, hz, s.ax, s.az, s.bx, s.bz);
      if (hit.distSq < minRoadSq) {
        minRoadSq = hit.distSq;
        roadTarget = hit;
      }
    }

    const dx = roadTarget.x - hx;
    const dz = roadTarget.z - hz;
    const len = Math.hypot(dx, dz);
    if (len < 3.5 || len > 28) continue;

    const ux = dx / len;
    const uz = dz / len;

    // Paved Driveway (match width cleanly to garage facet so it never looks wider than the wall)
    const driveW = canPlaceGarage ? Math.min(width, doorW + 0.35) : Math.min(width, 3.2);
    const startX = hx - ux * 0.6;
    const startZ = hz - uz * 0.6;
    appendQuadRibbon(drivewayPos, drivewayUV, startX, startZ, roadTarget.x, roadTarget.z, driveW, yDriveway, getHeight, 3);

    // 4. Outward front-wall normal pointing toward the street
    let wallNx = -ez;
    let wallNz = ex;
    if (wallNx * ux + wallNz * uz < 0) {
      wallNx = -wallNx;
      wallNz = -wallNz;
    }
    const wallYaw = Math.atan2(wallNx, wallNz);

    // Compute house ground elevation (average of footprint corners so doors align cleanly)
    let sumY = getHeight(cx, cz);
    for (let i = 0; i < pts.length; i++) sumY += getHeight(pts[i][0], pts[i][1]);
    const houseGroundY = sumY / (pts.length + 1);

    // Pick one shared neutral color for both the garage door and matching front entry door
    const doorColorIdx = Math.floor(hashId(b.id + 'dc') * doorPalette.length) % doorPalette.length;

    // 5. Garage Door strictly clamped inside the front facet
    if (canPlaceGarage) {
      const doorH = 2.35;
      const gdX = hx + wallNx * 0.14;
      const gdZ = hz + wallNz * 0.14;
      appendBox(garageDoorBuckets[doorColorIdx], doorW, doorH, 0.18, gdX, houseGroundY + doorH * 0.5, gdZ, wallYaw);
    }

    // 6. Front Porch & Entry Walkway only where >= 2.5m of free wall remains beside the garage
    const leftFree = canPlaceGarage ? sGarage - doorW * 0.5 : sGarage;
    const rightFree = canPlaceGarage ? edgeLen - (sGarage + doorW * 0.5) : edgeLen - sGarage;
    let sPorch = null;
    if (leftFree >= 2.5 && leftFree >= rightFree) {
      sPorch = Math.max(1.25, Math.min(leftFree - 1.25, leftFree * 0.5));
      garageSideSign = 1; // Garage is on the +e side of the porch
    } else if (rightFree >= 2.5) {
      const startFree = canPlaceGarage ? sGarage + doorW * 0.5 : sGarage;
      sPorch = Math.max(startFree + 1.25, Math.min(edgeLen - 1.25, startFree + rightFree * 0.5));
      garageSideSign = -1; // Garage is on the -e side of the porch
    }

    if (sPorch !== null) {
      const candPx = chosen.ax + ex * sPorch;
      const candPz = chosen.az + ez * sPorch;
      const porchY = getHeight(candPx, candPz);

      // Concrete porch slab + step
      const slabX = candPx + wallNx * 0.85;
      const slabZ = candPz + wallNz * 0.85;
      appendBox(porchConcreteGeos, 2.0, 0.55, 1.5, slabX, porchY + 0.18, slabZ, wallYaw);

      // Front entry door matching the house's garage door neutral color
      const fdX = candPx + wallNx * 0.14;
      const fdZ = candPz + wallNz * 0.14;
      appendBox(frontDoorBuckets[doorColorIdx], 1.0, 2.15, 0.18, fdX, houseGroundY + 1.25, fdZ, wallYaw);

      // Concrete walkway from front porch step cleanly to the near edge of the driveway (no overlap)
      const porchFrontX = candPx + wallNx * 1.55;
      const porchFrontZ = candPz + wallNz * 1.55;
      const stepOutX = candPx + wallNx * 2.35;
      const stepOutZ = candPz + wallNz * 2.35;
      const driveEdgeX = hx + ux * 2.35 - ex * garageSideSign * (driveW * 0.5);
      const driveEdgeZ = hz + uz * 2.35 - ez * garageSideSign * (driveW * 0.5);
      appendQuadRibbon(walkwayPos, walkwayUV, porchFrontX, porchFrontZ, stepOutX, stepOutZ, 1.05, yWalkway, getHeight, 1);
      if (Math.hypot(driveEdgeX - stepOutX, driveEdgeZ - stepOutZ) > 0.35) {
        appendQuadRibbon(walkwayPos, walkwayUV, stepOutX, stepOutZ, driveEdgeX, driveEdgeZ, 1.05, yWalkway, getHeight, 1);
      }
    } else {
      // L-shaped garage bump-out: place front door & porch on the closest adjacent recessed front wall!
      let recessedFacet = null;
      let bestRecDistSq = Infinity;
      for (const f of frontFacets) {
        if (f.idx === chosen.idx) continue;
        if (f.eLen < 2.2) continue;
        if (f.hit.distSq < bestRecDistSq) {
          bestRecDistSq = f.hit.distSq;
          recessedFacet = f;
        }
      }
      if (recessedFacet) {
        const rx = (recessedFacet.ax + recessedFacet.bx) * 0.5;
        const rz = (recessedFacet.az + recessedFacet.bz) * 0.5;
        const rNx = recessedFacet.wnx;
        const rNz = recessedFacet.wnz;
        const rYaw = Math.atan2(rNx, rNz);
        const porchY = getHeight(rx, rz);

        const slabX = rx + rNx * 0.85;
        const slabZ = rz + rNz * 0.85;
        appendBox(porchConcreteGeos, Math.min(2.0, recessedFacet.eLen - 0.3), 0.55, 1.5, slabX, porchY + 0.18, slabZ, rYaw);

        const fdX = rx + rNx * 0.14;
        const fdZ = rz + rNz * 0.14;
        appendBox(frontDoorBuckets[doorColorIdx], 1.0, 2.15, 0.18, fdX, houseGroundY + 1.25, fdZ, rYaw);

        // Concrete walkway straight out from the recessed front porch toward the street/driveway line
        const porchFrontX = rx + rNx * 1.55;
        const porchFrontZ = rz + rNz * 1.55;
        const stepOutX = rx + rNx * 3.4;
        const stepOutZ = rz + rNz * 3.4;
        appendQuadRibbon(walkwayPos, walkwayUV, porchFrontX, porchFrontZ, stepOutX, stepOutZ, 1.05, yWalkway, getHeight, 1);
      }
    }

    // 7. Parked car spot on ~28% of driveways with enough setback length
    if (len >= 9.0 && r2 < 0.28) {
      const tCar = 0.42;
      drivewayCarSpots.push({
        x: hx + dx * tCar,
        z: hz + dz * tCar,
        yaw: Math.atan2(ux, uz) + (r > 0.75 ? Math.PI : 0),
      });
    }

    // 8. Backyard swimming pool candidate on ~7% of detached houses (opposite the driveway!)
    if (type !== 'terrace' && type !== 'townhouse' && area >= 95 && area <= 290 && r2 > 0.925) {
      const approxRadius = Math.sqrt(area) * 0.6;
      const poolW = 4.2 + r * 1.4;
      const poolL = 7.4 + r * 2.2;
      const fenceClearSq = (Math.max(poolW, poolL) * 0.55 + 1.2) ** 2;

      // Try standard backyard depth, then slightly closer to house if a rear fence is nearby
      const depths = [approxRadius + 6.2, approxRadius + 4.4];
      for (const depth of depths) {
        const poolX = cx - ux * depth;
        const poolZ = cz - uz * depth;

        let clear = true;
        for (let i = 0; i < buildingCenters.length; i++) {
          const bc = buildingCenters[i];
          const minClear = bc.radius + 4.8;
          if ((poolX - bc.cx) ** 2 + (poolZ - bc.cz) ** 2 < minClear * minClear) {
            clear = false;
            break;
          }
        }
        if (clear) {
          for (let i = 0; i < segments.length; i++) {
            const s = segments[i];
            if (closestPointOnSegment(poolX, poolZ, s.ax, s.az, s.bx, s.bz).distSq < 11 * 11) {
              clear = false;
              break;
            }
          }
        }
        if (clear && fenceSegs.length) {
          for (let i = 0; i < fenceSegs.length; i++) {
            const fs = fenceSegs[i];
            if (poolX < fs.minX || poolX > fs.maxX || poolZ < fs.minZ || poolZ > fs.maxZ) continue;
            if (closestPointOnSegment(poolX, poolZ, fs.ax, fs.az, fs.bx, fs.bz).distSq < fenceClearSq) {
              clear = false;
              break;
            }
          }
        }
        if (clear) {
          backyardPoolSpots.push({
            x: poolX,
            z: poolZ,
            angle: wallYaw,
            width: poolW,
            length: poolL,
          });
          break;
        }
      }
    }

    // 9. Front-yard tree on ~95% of houses (placed on the front lawn opposite the driveway)
    const rTree = hashId(b.id + 't');
    if (len >= 5.5 && rTree < 0.95) {
      const lawnShift = -garageSideSign * Math.min(4.6, Math.max(2.6, width * 0.5 + 1.8));
      const setbackFrac = 0.52 + (r * 0.16);
      const tx = hx + ex * lawnShift + ux * Math.min(len - 3.0, Math.max(3.6, len * setbackFrac));
      const tz = hz + ez * lawnShift + uz * Math.min(len - 3.0, Math.max(3.6, len * setbackFrac));

      // Make sure front-yard tree clears the road asphalt and neighboring houses
      let frontClear = true;
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        if (closestPointOnSegment(tx, tz, s.ax, s.az, s.bx, s.bz).distSq < 5.4 * 5.4) {
          frontClear = false;
          break;
        }
      }
      if (frontClear) {
        yardTreeSpots.push({
          x: tx,
          z: tz,
          scale: 0.65 + r * 0.42,
          conifer: rTree < 0.18, // Mostly deciduous street/front-yard trees (maples, oaks)
        });
      }
    }

    // 10. Backyard tree on ~55% of larger detached homes (avoiding pools, roads & neighbors)
    const rBack = hashId(b.id + 'bt');
    if (type !== 'terrace' && type !== 'townhouse' && area >= 95 && rBack < 0.58) {
      const approxRadius = Math.sqrt(area) * 0.6;
      const sideJitter = (r - 0.5) * 7.5;
      const btx = cx - ux * (approxRadius + 6.8) + ex * sideJitter;
      const btz = cz - uz * (approxRadius + 6.8) + ez * sideJitter;

      let backClear = true;
      for (let i = 0; i < buildingCenters.length; i++) {
        const bc = buildingCenters[i];
        const minClear = bc.radius + 3.2;
        if ((btx - bc.cx) ** 2 + (btz - bc.cz) ** 2 < minClear * minClear) {
          backClear = false;
          break;
        }
      }
      if (backClear) {
        for (let i = 0; i < backyardPoolSpots.length; i++) {
          const pl = backyardPoolSpots[i];
          if ((btx - pl.x) ** 2 + (btz - pl.z) ** 2 < 6.5 * 6.5) {
            backClear = false;
            break;
          }
        }
      }
      if (backClear) {
        for (let i = 0; i < segments.length; i++) {
          const s = segments[i];
          if (closestPointOnSegment(btx, btz, s.ax, s.az, s.bx, s.bz).distSq < 8.5 * 8.5) {
            backClear = false;
            break;
          }
        }
      }
      if (backClear) {
        yardTreeSpots.push({
          x: btx,
          z: btz,
          scale: 0.8 + r * 0.55,
          conifer: rBack < 0.25,
        });
      }
    }

    count++;
  }

  // Merge driveways
  const driveGeo = new THREE.BufferGeometry();
  driveGeo.setAttribute('position', new THREE.Float32BufferAttribute(drivewayPos, 3));
  driveGeo.setAttribute('uv', new THREE.Float32BufferAttribute(drivewayUV, 2));
  driveGeo.computeVertexNormals();
  const driveMesh = new THREE.Mesh(
    driveGeo,
    new THREE.MeshStandardMaterial({
      color: 0x4b4f56,
      roughness: 0.9,
      metalness: 0.03,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );
  driveMesh.receiveShadow = true;
  group.add(driveMesh);

  // Merge concrete front walkways
  if (walkwayPos.length) {
    const walkGeo = new THREE.BufferGeometry();
    walkGeo.setAttribute('position', new THREE.Float32BufferAttribute(walkwayPos, 3));
    walkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(walkwayUV, 2));
    walkGeo.computeVertexNormals();
    const walkMesh = new THREE.Mesh(
      walkGeo,
      new THREE.MeshStandardMaterial({
        color: 0x9ea2a6,
        roughness: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    walkMesh.receiveShadow = true;
    group.add(walkMesh);
  }

  // Merge garage doors & matching front entry doors by neutral palette color
  const garageTex = createGarageDoorTexture();
  const frontDoorTex = createFrontDoorTexture();
  for (let i = 0; i < doorPalette.length; i++) {
    const colHex = doorPalette[i];

    const mergedGarage = mergeAndDispose(garageDoorBuckets[i]);
    if (mergedGarage) {
      const mesh = new THREE.Mesh(
        mergedGarage,
        new THREE.MeshStandardMaterial({
          map: garageTex,
          color: colHex,
          roughness: 0.72,
          metalness: 0.08,
        })
      );
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    const mergedFront = mergeAndDispose(frontDoorBuckets[i]);
    if (mergedFront) {
      const mesh = new THREE.Mesh(
        mergedFront,
        new THREE.MeshStandardMaterial({
          map: frontDoorTex,
          color: colHex,
          roughness: 0.7,
          metalness: 0.06,
        })
      );
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // Merge concrete porches
  const mergedPorches = mergeAndDispose(porchConcreteGeos);
  if (mergedPorches) {
    const mesh = new THREE.Mesh(
      mergedPorches,
      new THREE.MeshStandardMaterial({ color: 0x969a9e, roughness: 0.92 })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return {
    mesh: group,
    count,
    drivewayCarSpots,
    backyardPoolSpots,
    yardTreeSpots,
  };
}
