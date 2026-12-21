import * as THREE from 'three';

function smoothGrid(heights, size) {
  const out = new Float32Array(heights.length);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let sum = 0;
      let wSum = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = Math.min(size - 1, Math.max(0, r + dr));
          const cc = Math.min(size - 1, Math.max(0, c + dc));
          const w = dr === 0 && dc === 0 ? 4 : dr === 0 || dc === 0 ? 2 : 1;
          sum += heights[rr * size + cc] * w;
          wSum += w;
        }
      }
      out[r * size + c] = sum / wSum;
    }
  }
  return out;
}

/**
 * Returns a fast bilinear elevation sampler `getHeight(x, z)` in local meters (>= 0).
 * Falls back to a flat y = 0 sampler if elevation data is unavailable.
 */
export function createTerrainSampler(elevData, exaggeration = 1.0) {
  if (!elevData || !Array.isArray(elevData.heights) || !elevData.gridSize) {
    return {
      isFlat: true,
      reliefMeters: 0,
      getHeight: () => 0,
    };
  }

  const size = elevData.gridSize;
  const half = elevData.halfSizeMeters;
  const minElev = elevData.minElevation;
  // Two light smoothing passes remove SRTM stair-stepping while preserving real Bridlewood hills
  const smoothed = smoothGrid(smoothGrid(elevData.heights, size), size);

  let minS = Infinity;
  let maxS = -Infinity;
  for (let i = 0; i < smoothed.length; i++) {
    if (smoothed[i] < minS) minS = smoothed[i];
    if (smoothed[i] > maxS) maxS = smoothed[i];
  }

  function getHeight(x, z) {
    const u = ((x + half) / (half * 2)) * (size - 1);
    const v = ((z + half) / (half * 2)) * (size - 1);

    const cu = Math.max(0, Math.min(size - 1.0001, u));
    const cv = Math.max(0, Math.min(size - 1.0001, v));

    const c0 = Math.floor(cu);
    const r0 = Math.floor(cv);
    const c1 = Math.min(size - 1, c0 + 1);
    const r1 = Math.min(size - 1, r0 + 1);

    const tx = cu - c0;
    const tz = cv - r0;

    const h00 = smoothed[r0 * size + c0];
    const h10 = smoothed[r0 * size + c1];
    const h01 = smoothed[r1 * size + c0];
    const h11 = smoothed[r1 * size + c1];

    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    const h = h0 + (h1 - h0) * tz;

    return (h - minElev) * exaggeration;
  }

  return {
    isFlat: false,
    reliefMeters: +((maxS - minS) * exaggeration).toFixed(1),
    getHeight,
  };
}

/**
 * Builds a single seamless ground mesh: dense (~15m) grid inside Bridlewood
 * [-700, +700] smoothly stretching out to ±2100m into the horizon fog.
 */
export function buildTerrainMesh(sampler, grassTexture) {
  const coords = [];
  // Outer skirt west (-2800 to -980)
  for (let i = 0; i < 6; i++) {
    const t = i / 6;
    coords.push(-2800 + t * 1820);
  }
  // Dense Bridlewood core (-980 to +980, 120 segments ≈ 16.3m spacing)
  const coreSteps = 120;
  for (let i = 0; i <= coreSteps; i++) {
    coords.push(-980 + (i / coreSteps) * 1960);
  }
  // Outer skirt east (+980 to +2800)
  for (let i = 1; i <= 6; i++) {
    const t = i / 6;
    coords.push(980 + t * 1820);
  }

  const n = coords.length;
  const positions = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  const indices = [];

  for (let r = 0; r < n; r++) {
    const z = coords[r];
    for (let c = 0; c < n; c++) {
      const x = coords[c];
      const idx = r * n + c;
      const y = sampler.getHeight(x, z);
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = (x + 2800) / 5600;
      uvs[idx * 2 + 1] = (z + 2800) / 5600;
    }
  }

  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const a = r * n + c;
      const b = a + 1;
      const d = (r + 1) * n + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    map: grassTexture,
    roughness: 0.96,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  return mesh;
}
