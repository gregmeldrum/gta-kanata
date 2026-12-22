import * as THREE from 'three';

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

function polygonBoundsAndCenter(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sx = 0;
  let sz = 0;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    sx += x;
    sz += z;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx: sx / points.length,
    cz: sz / points.length,
  };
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

function classifyBuilding(b) {
  const name = (b.name || '').toLowerCase();
  const type = (b.type || '').toLowerCase();
  if (type === 'school' || name.includes('school')) return { label: 'School', kind: 'school', major: true };
  if (name.includes('community centre') || type === 'public' || type === 'community_centre') {
    return { label: 'Community', kind: 'community', major: true };
  }
  if (name.includes('venvi') || name.includes('retirement') || type === 'apartments') {
    return { label: 'Residence', kind: 'community', major: name.includes('venvi') };
  }
  if (
    type === 'retail' ||
    type === 'commercial' ||
    /chuck|circle k|gabriel|works|metro|spice world|pharma|medical|dental|dragon|co-operators|mathnasium|tiny hoppers/i.test(
      b.name || ''
    )
  ) {
    const major = /chuck|circle k|gabriel|works|metro|spice world/i.test(b.name || '');
    return { label: 'Retail & Dining', kind: 'retail', major };
  }
  return { label: 'Building', kind: 'other', major: false };
}

/**
 * Provides:
 * 1. Zero-GPU-cost hover tooltips for named buildings, schools, parks, pitches & streets
 * 2. Toggleable floating landmark pins with smooth click-to-fly camera transitions
 */
export function createLandmarksUI({
  data,
  camera,
  renderer,
  getHeight,
  onFlyTo,
}) {
  const tooltipEl = document.getElementById('hover-tooltip');
  const pinsContainer = document.getElementById('landmark-pins');

  const buildingZones = [];
  const pitchZones = [];
  const parkZones = [];
  const streetSegs = [];
  const pinItems = [];

  // 1. Named buildings (schools, community centres, retail, Venvi, etc.)
  const seenPinNames = new Set();
  for (const b of data.buildings || []) {
    if (!b.name || !b.points || b.points.length < 3) continue;
    const meta = classifyBuilding(b);
    const bounds = polygonBoundsAndCenter(b.points);
    const item = {
      name: b.name,
      category: meta.label,
      kind: meta.kind,
      points: b.points,
      bounds,
      height: b.height || 7.5,
    };
    buildingZones.push(item);

    if (meta.major && !seenPinNames.has(b.name)) {
      seenPinNames.add(b.name);
      pinItems.push({
        name: b.name
          .replace(' Elementary School', '')
          .replace(' Catholic School', ' School')
          .replace(' Retirement Living', ''),
        fullName: b.name,
        category: meta.label,
        kind: meta.kind,
        x: bounds.cx,
        y: getHeight(bounds.cx, bounds.cz) + item.height + 6.5,
        z: bounds.cz,
      });
    }
  }

  // 2. Named sports pitches
  for (const p of data.pitches || []) {
    if (!p.name || !p.points || p.points.length < 3) continue;
    const bounds = polygonBoundsAndCenter(p.points);
    const label = p.sport ? `${p.sport[0].toUpperCase()}${p.sport.slice(1)}` : 'Sports';
    pitchZones.push({
      name: p.name,
      category: label,
      kind: 'park',
      points: p.points,
      bounds,
    });

    if (/clay wheaton|skateboard/i.test(p.name) && !seenPinNames.has(p.name)) {
      seenPinNames.add(p.name);
      pinItems.push({
        name: p.name.replace('#1 - North (', '').replace(')', ''),
        fullName: p.name,
        category: label,
        kind: 'park',
        x: bounds.cx,
        y: getHeight(bounds.cx, bounds.cz) + 5.5,
        z: bounds.cz,
      });
    }
  }

  // 3. Named parks
  const majorParks = /deevy pines|bluegrass park|j\.j\. clarke|scisson/i;
  for (const p of data.parks || []) {
    if (!p.name || !p.points || p.points.length < 3) continue;
    const bounds = polygonBoundsAndCenter(p.points);
    parkZones.push({
      name: p.name,
      category: p.type === 'playground' ? 'Playground' : 'Park',
      kind: 'park',
      points: p.points,
      bounds,
    });

    if (majorParks.test(p.name) && !seenPinNames.has(p.name)) {
      seenPinNames.add(p.name);
      pinItems.push({
        name: p.name,
        fullName: p.name,
        category: 'Park',
        kind: 'park',
        x: bounds.cx,
        y: getHeight(bounds.cx, bounds.cz) + 6.5,
        z: bounds.cz,
      });
    }
  }

  // 4. Named streets for road hover
  const drivable = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street']);
  for (const r of data.roads || []) {
    if (!r.name || !drivable.has(r.type) || !r.points || r.points.length < 2) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      streetSegs.push({
        name: r.name,
        ax,
        az,
        bx,
        bz,
        minX: Math.min(ax, bx) - 8,
        maxX: Math.max(ax, bx) + 8,
        minZ: Math.min(az, bz) - 8,
        maxZ: Math.max(az, bz) + 8,
      });
    }
  }

  // Build floating HTML pin elements (hidden by default until user clicks Labels)
  let pinsVisible = false;
  const pinNodes = [];
  if (pinsContainer) {
    pinsContainer.innerHTML = '';
    for (const p of pinItems) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `landmark-pin kind-${p.kind}`;
      el.title = `${p.fullName} — Click to fly here`;
      el.innerHTML = `<span class="pin-dot"></span><span class="pin-text">${p.name}</span>`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onFlyTo) onFlyTo(p.x, p.z, p.fullName);
      });
      pinsContainer.appendChild(el);
      pinNodes.push({ data: p, el, worldPos: new THREE.Vector3(p.x, p.y, p.z) });
    }
  }

  // Fast 2-step ray-terrain intersection (zero triangle raycasting cost!)
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const hitPt = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  let isDragging = false;
  let lastClientX = 0;
  let lastClientY = 0;
  let hoverPending = false;

  const domEl = renderer.domElement;
  domEl.addEventListener('pointerdown', () => {
    isDragging = true;
    if (tooltipEl) tooltipEl.classList.remove('visible');
  });
  window.addEventListener('pointerup', () => {
    isDragging = false;
  });
  domEl.addEventListener('pointerleave', () => {
    if (tooltipEl) tooltipEl.classList.remove('visible');
  });
  domEl.addEventListener('pointermove', (e) => {
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    hoverPending = true;
  });

  function hitTestWorld(x, z) {
    // Priority 1: Named buildings (generous +1.5m bbox check for easy hovering)
    for (let i = 0; i < buildingZones.length; i++) {
      const b = buildingZones[i];
      if (x < b.bounds.minX - 1 || x > b.bounds.maxX + 1 || z < b.bounds.minZ - 1 || z > b.bounds.maxZ + 1) continue;
      if (pointInPolygon(x, z, b.points)) return b;
    }
    // Priority 2: Named sports pitches
    for (let i = 0; i < pitchZones.length; i++) {
      const p = pitchZones[i];
      if (x < p.bounds.minX || x > p.bounds.maxX || z < p.bounds.minZ || z > p.bounds.maxZ) continue;
      if (pointInPolygon(x, z, p.points)) return p;
    }
    // Priority 3: Named parks
    for (let i = 0; i < parkZones.length; i++) {
      const p = parkZones[i];
      if (x < p.bounds.minX || x > p.bounds.maxX || z < p.bounds.minZ || z > p.bounds.maxZ) continue;
      if (pointInPolygon(x, z, p.points)) return p;
    }
    // Priority 4: Named streets (within 7.5m of centerline)
    let bestStreet = null;
    let bestDistSq = 7.5 * 7.5;
    for (let i = 0; i < streetSegs.length; i++) {
      const s = streetSegs[i];
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      const dSq = distSqPointToSegment(x, z, s.ax, s.az, s.bx, s.bz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestStreet = s;
      }
    }
    if (bestStreet) {
      return { name: bestStreet.name, category: 'Street', kind: 'street' };
    }
    return null;
  }

  function updateHover() {
    if (!hoverPending || !tooltipEl) return;
    hoverPending = false;
    if (isDragging) {
      tooltipEl.classList.remove('visible');
      return;
    }

    const rect = domEl.getBoundingClientRect();
    pointer.x = ((lastClientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((lastClientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    // 2-step iterative intersection with sloped terrain
    let estY = getHeight(0, 0);
    let ok = false;
    for (let iter = 0; iter < 2; iter++) {
      plane.constant = -estY;
      if (!raycaster.ray.intersectPlane(plane, hitPt)) {
        ok = false;
        break;
      }
      estY = getHeight(hitPt.x, hitPt.z);
      ok = true;
    }
    if (!ok) {
      tooltipEl.classList.remove('visible');
      return;
    }

    const found = hitTestWorld(hitPt.x, hitPt.z);
    if (!found) {
      tooltipEl.classList.remove('visible');
      return;
    }

    tooltipEl.innerHTML = `<span class="tt-dot kind-${found.kind}"></span><span class="tt-name">${found.name}</span><span class="tt-cat">${found.category}</span>`;
    tooltipEl.style.transform = `translate(${lastClientX + 14}px, ${lastClientY - 12}px)`;
    tooltipEl.classList.add('visible');
  }

  const projVec = new THREE.Vector3();

  function updatePins() {
    if (!pinsContainer) return;
    if (!pinsVisible) {
      pinsContainer.style.display = 'none';
      return;
    }
    pinsContainer.style.display = 'block';

    const w = window.innerWidth;
    const h = window.innerHeight;

    for (let i = 0; i < pinNodes.length; i++) {
      const node = pinNodes[i];
      const dist = camera.position.distanceTo(node.worldPos);
      projVec.copy(node.worldPos).project(camera);

      const inFront = projVec.z >= -1 && projVec.z <= 1;
      const sx = (projVec.x * 0.5 + 0.5) * w;
      const sy = (-projVec.y * 0.5 + 0.5) * h;
      const onScreen = inFront && sx >= -80 && sx <= w + 80 && sy >= -40 && sy <= h + 40 && dist < 1350;

      if (!onScreen) {
        node.el.style.display = 'none';
        continue;
      }
      node.el.style.display = 'inline-flex';
      const opacity = dist > 950 ? Math.max(0.15, 1 - (dist - 950) / 400) : 1;
      node.el.style.opacity = opacity.toFixed(2);
      node.el.style.transform = `translate(-50%, -100%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    }
  }

  return {
    update() {
      updateHover();
      updatePins();
    },
    setPinsVisible(v) {
      pinsVisible = v;
      updatePins();
    },
    pinCount: pinNodes.length,
  };
}
