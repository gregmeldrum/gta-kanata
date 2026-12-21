import * as THREE from 'three';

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
        nx: -(z1 - z0) / (seg || 1),
        nz: (x1 - x0) / (seg || 1),
      };
    }
    acc += seg;
  }
  return { x: points[0][0], z: points[0][1], angle: 0, nx: 0, nz: 1 };
}

function makeCarMesh(colorHex, headlightMat, shadowMat) {
  const car = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.35,
    metalness: 0.45,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1d2b38,
    roughness: 0.15,
    metalness: 0.65,
  });

  // Soft moving ground contact shadow under the car (since directional shadows are cached for static world)
  const blobShadow = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 4.75), shadowMat);
  blobShadow.rotation.x = -Math.PI / 2;
  blobShadow.position.y = 0.05;
  car.add(blobShadow);

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 4.3), bodyMat);
  base.position.y = 0.62;
  car.add(base);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.62, 2.2), glassMat);
  cabin.position.set(0, 1.24, -0.2);
  car.add(cabin);

  const hlGeo = new THREE.BoxGeometry(0.42, 0.18, 0.12);
  const hlL = new THREE.Mesh(hlGeo, headlightMat);
  hlL.position.set(-0.58, 0.66, 2.15);
  const hlR = hlL.clone();
  hlR.position.x = 0.58;
  car.add(hlL, hlR);

  const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const tlL = new THREE.Mesh(hlGeo, tailMat);
  tlL.position.set(-0.58, 0.66, -2.15);
  const tlR = tlL.clone();
  tlR.position.x = 0.58;
  car.add(tlL, tlR);

  return car;
}

export function buildTraffic(data, getHeight = () => 0) {
  const group = new THREE.Group();
  group.name = 'traffic';

  const drivableTypes = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential']);
  const routes = (data.roads || [])
    .filter((r) => drivableTypes.has(r.type) && r.points && r.points.length >= 3)
    .map((r) => ({ points: r.points, len: pathLength(r.points), type: r.type }))
    .filter((r) => r.len >= 95)
    .sort((a, b) => b.len - a.len)
    .slice(0, 56);

  const palette = [0xe63946, 0xf4a261, 0x2a9d8f, 0x457b9d, 0xe5e7eb, 0x1f2937, 0xd4a373, 0x6b7280];
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d1,
    emissive: 0xffe4a0,
    emissiveIntensity: 0.4,
  });

  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0b0e14,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -7,
    polygonOffsetUnits: -7,
  });

  const cars = [];
  for (let i = 0; i < routes.length; i++) {
    const route = routes[i];
    const carCount = route.type === 'secondary' || route.type === 'tertiary' ? 2 : 1;
    for (let j = 0; j < carCount; j++) {
      const mesh = makeCarMesh(palette[(i * 3 + j) % palette.length], headlightMat, shadowMat);
      const dir = j % 2 === 0 ? 1 : -1;
      const laneOffset = route.type === 'secondary' ? 2.8 : route.type === 'tertiary' ? 2.2 : 1.7;
      const speed = route.type === 'secondary' || route.type === 'tertiary' ? 13 + (i % 5) * 1.4 : 8.5 + (i % 4) * 1.1;
      const progress = (j * 0.5 + (i * 0.19) % 1) * route.len;
      group.add(mesh);
      cars.push({ mesh, route, dir, laneOffset, speed, progress });
    }
  }

  function update(dt) {
    for (const c of cars) {
      c.progress += c.speed * c.dir * dt;
      if (c.progress > c.route.len) c.progress -= c.route.len;
      if (c.progress < 0) c.progress += c.route.len;

      const p = samplePath(c.route.points, c.progress);
      // Keep right-hand (North American) traffic offset: (nx, nz) = (-dz, dx) points right of +dir
      const side = c.dir === 1 ? c.laneOffset : -c.laneOffset;
      const cx = p.x + p.nx * side;
      const cz = p.z + p.nz * side;
      const yaw = c.dir === 1 ? p.angle : p.angle + Math.PI;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const cy = getHeight(cx, cz);
      const yAhead = getHeight(cx + fx * 2.2, cz + fz * 2.2);
      const yBehind = getHeight(cx - fx * 2.2, cz - fz * 2.2);

      c.mesh.position.set(cx, cy + 0.24, cz);
      c.mesh.rotation.order = 'YXZ';
      c.mesh.rotation.y = yaw;
      c.mesh.rotation.x = -Math.atan2(yAhead - yBehind, 4.4);
    }
  }

  update(0);

  return { group, update, headlightMat, count: cars.length };
}
