import * as THREE from 'three';
import { mergeAndDispose } from './mergeHelper.js';

const UP = new THREE.Vector3(0, 1, 0);

function pushStrutGeo(bucket, a, b, radius, towerMatrix) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.05) return;

  const geo = new THREE.CylinderGeometry(radius, radius, len, 5);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
  const localMat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
  localMat.premultiply(towerMatrix);
  geo.applyMatrix4(localMat);
  bucket.push(geo);
}

/**
 * Appends a single Ontario Hydro-style steel lattice tower's geometry into
 * merged steel & insulator geometry buckets (3 total draw calls for the whole corridor).
 */
function appendHydroTowerGeos(steelGeos, insulatorGeos, towerMatrix, height = 29) {
  const tiers = [
    { y: -1.5, w: 3.4 },
    { y: 0.0, w: 3.2 },
    { y: 6.5, w: 2.35 },
    { y: 13.0, w: 1.55 },
    { y: 18.0, w: 1.15 },
    { y: 22.5, w: 0.9 },
    { y: 26.8, w: 0.6 },
    { y: height, w: 0.12 },
  ];

  const corners = (t) => [
    new THREE.Vector3(-t.w, t.y, -t.w),
    new THREE.Vector3(t.w, t.y, -t.w),
    new THREE.Vector3(t.w, t.y, t.w),
    new THREE.Vector3(-t.w, t.y, t.w),
  ];

  for (let i = 0; i < tiers.length - 1; i++) {
    const c0 = corners(tiers[i]);
    const c1 = corners(tiers[i + 1]);
    const legR = i < 3 ? 0.16 : 0.12;
    const braceR = 0.075;

    for (let k = 0; k < 4; k++) {
      pushStrutGeo(steelGeos, c0[k], c1[k], legR, towerMatrix);
      if (i > 0) {
        const next = (k + 1) % 4;
        pushStrutGeo(steelGeos, c0[k], c0[next], braceR, towerMatrix);
        pushStrutGeo(steelGeos, c0[k], c1[next], braceR * 0.85, towerMatrix);
        pushStrutGeo(steelGeos, c0[next], c1[k], braceR * 0.85, towerMatrix);
      }
    }
  }

  const arms = [
    { y: 18.0, span: 5.4 },
    { y: 22.5, span: 6.2 },
    { y: 26.8, span: 4.8 },
  ];

  for (const arm of arms) {
    const leftTip = new THREE.Vector3(-arm.span, arm.y, 0);
    const rightTip = new THREE.Vector3(arm.span, arm.y, 0);
    const centerTop = new THREE.Vector3(0, arm.y + 1.5, 0);
    const centerBot = new THREE.Vector3(0, arm.y - 0.5, 0);

    pushStrutGeo(steelGeos, leftTip, rightTip, 0.13, towerMatrix);
    pushStrutGeo(steelGeos, leftTip, centerTop, 0.085, towerMatrix);
    pushStrutGeo(steelGeos, rightTip, centerTop, 0.085, towerMatrix);
    pushStrutGeo(steelGeos, leftTip, centerBot, 0.075, towerMatrix);
    pushStrutGeo(steelGeos, rightTip, centerBot, 0.075, towerMatrix);

    for (const sx of [-arm.span, arm.span]) {
      const insGeo = new THREE.CylinderGeometry(0.11, 0.11, 1.4, 5);
      const m = new THREE.Matrix4().makeTranslation(sx, arm.y - 0.75, 0);
      m.premultiply(towerMatrix);
      insGeo.applyMatrix4(m);
      insulatorGeos.push(insGeo);
    }
  }
}

function appendCatenarySegments(lineVerts, p0, p1, sag, segments = 12) {
  let prevX = p0.x;
  let prevY = p0.y;
  let prevZ = p0.z;
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const x = p0.x + (p1.x - p0.x) * t;
    const z = p0.z + (p1.z - p0.z) * t;
    const baseY = p0.y + (p1.y - p0.y) * t;
    const y = baseY - 4 * t * (1 - t) * sag;
    lineVerts.push(prevX, prevY, prevZ, x, y, z);
    prevX = x;
    prevY = y;
    prevZ = z;
  }
}

export function buildPowerLines(data, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'power-lines';

  const lines = data.powerLines || [];
  if (!lines.length) return { group, towerCount: 0, lineCount: 0 };

  const steelGeos = [];
  const insulatorGeos = [];
  const cableVerts = [];

  const armSpecs = [
    { y: 16.55, span: 5.4 },
    { y: 21.05, span: 6.2 },
    { y: 25.35, span: 4.8 },
  ];
  const peakY = 29.0;

  const placedTowers = new Set();
  const keyOf = (x, z) => `${Math.round(x)},${Math.round(z)}`;

  for (const line of lines) {
    const rawPts = line.points || [];
    if (rawPts.length < 2) continue;

    const isNear = (p) => Math.abs(p[0]) <= 1300 && Math.abs(p[1]) <= 1300;
    const keepIdx = new Set();
    for (let i = 0; i < rawPts.length; i++) {
      if (isNear(rawPts[i])) {
        keepIdx.add(i);
        if (i > 0) keepIdx.add(i - 1);
        if (i < rawPts.length - 1) keepIdx.add(i + 1);
      }
    }
    const pts = rawPts.filter((_, i) => keepIdx.has(i));
    if (pts.length < 2) continue;

    const is500kV = String(line.voltage || '').includes('500000');
    const heightScale = (is500kV ? 33.0 : 26.0) / 29.0;

    const vertexFrames = pts.map((pt, idx) => {
      const prev = pts[Math.max(0, idx - 1)];
      const next = pts[Math.min(pts.length - 1, idx + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const rx = -uz;
      const rz = ux;
      const yaw = Math.atan2(ux, uz);
      const y = getHeight(pt[0], pt[1]);

      const key = keyOf(pt[0], pt[1]);
      if (!placedTowers.has(key)) {
        const quat = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(pt[0], y, pt[1]),
          quat,
          new THREE.Vector3(heightScale, heightScale, heightScale)
        );
        appendHydroTowerGeos(steelGeos, insulatorGeos, matrix, peakY);
        placedTowers.add(key);
      }

      return { x: pt[0], z: pt[1], y, rx, rz };
    });

    for (let i = 0; i < vertexFrames.length - 1; i++) {
      const a = vertexFrames[i];
      const b = vertexFrames[i + 1];
      const spanLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (spanLen > 600) continue;
      const sag = Math.min(7.5, Math.max(1.2, spanLen * 0.032));

      for (const arm of armSpecs) {
        const armY = arm.y * heightScale;
        const armSpan = arm.span * heightScale;
        for (const side of [-1, 1]) {
          appendCatenarySegments(
            cableVerts,
            { x: a.x + a.rx * armSpan * side, y: a.y + armY, z: a.z + a.rz * armSpan * side },
            { x: b.x + b.rx * armSpan * side, y: b.y + armY, z: b.z + b.rz * armSpan * side },
            sag
          );
        }
      }

      appendCatenarySegments(
        cableVerts,
        { x: a.x, y: a.y + peakY * heightScale, z: a.z },
        { x: b.x, y: b.y + peakY * heightScale, z: b.z },
        sag * 0.7
      );
    }
  }

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x8b949e,
    roughness: 0.45,
    metalness: 0.68,
  });
  const insulatorMat = new THREE.MeshStandardMaterial({
    color: 0x3b424c,
    roughness: 0.35,
    metalness: 0.2,
  });
  const cableMat = new THREE.LineBasicMaterial({
    color: 0x262b33,
    transparent: true,
    opacity: 0.85,
  });

  const mergedSteel = mergeAndDispose(steelGeos);
  if (mergedSteel) {
    const steelMesh = new THREE.Mesh(mergedSteel, steelMat);
    steelMesh.castShadow = true;
    group.add(steelMesh);
  }

  const mergedIns = mergeAndDispose(insulatorGeos);
  if (mergedIns) {
    group.add(new THREE.Mesh(mergedIns, insulatorMat));
  }

  if (cableVerts.length) {
    const cableGeo = new THREE.BufferGeometry();
    cableGeo.setAttribute('position', new THREE.Float32BufferAttribute(cableVerts, 3));
    group.add(new THREE.LineSegments(cableGeo, cableMat));
  }

  return {
    group,
    towerCount: placedTowers.size,
    lineCount: lines.length,
  };
}
