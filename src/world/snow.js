import * as THREE from 'three';

function createSnowflakeTexture() {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.5, 'rgba(240, 248, 255, 0.75)');
  g.addColorStop(1, 'rgba(230, 242, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Lightweight GPU-friendly falling snow particle box (1 draw call) that
 * continuously wraps around the camera's focus point as you explore Bridlewood.
 */
export function createSnowSystem(count = 1400) {
  const spanXZ = 460;
  const spanY = 170;
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const drifts = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * spanXZ;
    positions[i * 3 + 1] = Math.random() * spanY;
    positions[i * 3 + 2] = (Math.random() - 0.5) * spanXZ;
    speeds[i] = 7.5 + Math.random() * 6.5;
    drifts[i] = Math.random() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    map: createSnowflakeTexture(),
    color: 0xffffff,
    size: 1.5,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'snow-particles';
  points.visible = false;
  points.frustumCulled = false;

  let elapsed = 0;

  function update(dt, centerX, centerY, centerZ) {
    if (!points.visible) return;
    elapsed += dt;
    const pos = geo.attributes.position.array;
    const halfXZ = spanXZ * 0.5;
    const minY = centerY - 5;
    const maxY = centerY + spanY;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      let x = pos[idx] + Math.sin(elapsed * 0.9 + drifts[i]) * 3.2 * dt;
      let y = pos[idx + 1] - speeds[i] * dt;
      let z = pos[idx + 2] + Math.cos(elapsed * 0.7 + drifts[i]) * 2.4 * dt;

      if (y < minY) y = maxY;
      else if (y > maxY + 20) y = minY + Math.random() * spanY;

      if (x < centerX - halfXZ) x += spanXZ;
      else if (x > centerX + halfXZ) x -= spanXZ;

      if (z < centerZ - halfXZ) z += spanXZ;
      else if (z > centerZ + halfXZ) z -= spanXZ;

      pos[idx] = x;
      pos[idx + 1] = y;
      pos[idx + 2] = z;
    }
    geo.attributes.position.needsUpdate = true;
  }

  return {
    points,
    update,
    setVisible(v) {
      points.visible = v;
    },
  };
}
