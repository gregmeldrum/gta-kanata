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

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function createGrassTexture() {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rng = mulberry32(101);

  ctx.fillStyle = '#5d7a4a';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 4500; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 1 + rng() * 3.5;
    const light = rng() > 0.5;
    ctx.fillStyle = light ? 'rgba(130, 158, 92, 0.14)' : 'rgba(62, 84, 48, 0.16)';
    ctx.fillRect(x, y, r, r);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSnowTexture() {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rng = mulberry32(313);

  ctx.fillStyle = '#e7eef5';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 3600; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 1 + rng() * 4;
    const bright = rng() > 0.45;
    ctx.fillStyle = bright ? 'rgba(255, 255, 255, 0.24)' : 'rgba(182, 198, 218, 0.16)';
    ctx.fillRect(x, y, r, r);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAsphaltTexture() {
  const size = 128;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rng = mulberry32(202);

  ctx.fillStyle = '#33373e';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2400; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const shade = 42 + Math.floor(rng() * 32);
    ctx.fillStyle = `rgba(${shade},${shade + 2},${shade + 6},0.45)`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createParkingLotTexture() {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rng = mulberry32(707);

  // Slightly lighter weathered lot asphalt than main roads
  ctx.fillStyle = '#40444c';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 3600; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const shade = 54 + Math.floor(rng() * 28);
    ctx.fillStyle = `rgba(${shade},${shade + 2},${shade + 5},0.35)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Painted parking stall bays (2 facing rows per 256px tile ≈ 18m x 18m)
  ctx.fillStyle = 'rgba(232, 232, 224, 0.55)';
  // Central divider line between facing stalls
  ctx.fillRect(0, 126, size, 3);
  // Stall lines extending from divider
  const stallStep = 42; // ~3m wide stalls
  for (let x = 0; x < size; x += stallStep) {
    ctx.fillRect(x, 62, 3, 130);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.055, 0.055);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates paired albedo + emissive window textures for a stylized residential facade.
 * Supports full brick, horizontal vinyl siding, or split brick-bottom / siding-top.
 */
export function createFacadeTexture({
  baseColor = '#d6c7b2',
  upperColor = null,
  trimColor = '#ede5d8',
  siding = true,
  brickAndSiding = false,
  frontFacade = false,
  seed = 1,
}) {
  const w = 128;
  const h = 128;
  const rng = mulberry32(seed);

  const albedoCanvas = makeCanvas(w, h);
  const actx = albedoCanvas.getContext('2d');

  const emissiveCanvas = makeCanvas(w, h);
  const ectx = emissiveCanvas.getContext('2d');

  const drawBrickBand = (yStart, yEnd, colorHex) => {
    actx.fillStyle = colorHex;
    actx.fillRect(0, yStart, w, yEnd - yStart);
    // Subtle per-brick tonal variation & mortar courses
    for (let y = yStart; y < yEnd; y += 6) {
      const offset = ((Math.floor(y / 6)) % 2) * 8;
      for (let x = -offset; x < w; x += 16) {
        const tint = rng();
        if (tint < 0.35) {
          actx.fillStyle = 'rgba(0,0,0,0.08)';
          actx.fillRect(x + 1, y + 1, 14, 5);
        } else if (tint > 0.72) {
          actx.fillStyle = 'rgba(255,255,255,0.07)';
          actx.fillRect(x + 1, y + 1, 14, 5);
        }
      }
      actx.fillStyle = 'rgba(225,220,210,0.22)';
      actx.fillRect(0, y, w, 1);
      for (let x = offset; x < w; x += 16) {
        actx.fillRect(x, y, 1, 6);
      }
    }
  };

  const drawSidingBand = (yStart, yEnd, colorHex) => {
    actx.fillStyle = colorHex;
    actx.fillRect(0, yStart, w, yEnd - yStart);
    actx.fillStyle = 'rgba(0,0,0,0.07)';
    for (let y = yStart; y < yEnd; y += 7) {
      actx.fillRect(0, y, w, 1);
    }
  };

  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  if (brickAndSiding) {
    // Upper story siding (y = 0..64), lower story brick (y = 64..128) + stone sill belt
    drawSidingBand(0, 64, upperColor || '#dad0be');
    drawBrickBand(64, h, baseColor);
    actx.fillStyle = '#d8d2c7';
    actx.fillRect(0, 62, w, 4);
  } else if (siding) {
    drawSidingBand(0, h, baseColor);
  } else {
    drawBrickBand(0, h, baseColor);
  }

  // Subtle vertical grime / shadow near base
  const grad = actx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(255,255,255,0.06)');
  grad.addColorStop(0.75, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.18)');
  actx.fillStyle = grad;
  actx.fillRect(0, 0, w, h);

  // Windows grid (2 rows x 2 cols with generous wall spacing for suburban look)
  const rows = 2;
  const cols = 2;
  const padX = w / cols;
  const padY = h / rows;

  for (let r = 0; r < rows; r++) {
    // On front facades, keep the ground-floor band (r === 1, 0..3.6m) clean solid brick
    // so 3D garage doors and windowed front entry doors never overlap painted facade windows
    if (frontFacade && r === 1) continue;

    for (let col = 0; col < cols; col++) {
      // Never skip upper-floor windows on front facades so every 2nd-floor front always has windows
      if (!frontFacade && rng() < 0.22) continue;

      const ww = 18;
      const wh = 22;
      const wx = Math.round(col * padX + (padX - ww) / 2);
      // Position upper-floor front windows cleanly in the 4.2–5.6m band so rooflines never clip them
      const wy = frontFacade && r === 0 ? 28 : Math.round(r * padY + (padY - wh) / 2);

      // Trim frame
      actx.fillStyle = trimColor;
      actx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

      // Window glass
      const lit = rng() > 0.35;
      actx.fillStyle = lit ? '#3d5266' : '#263442';
      actx.fillRect(wx, wy, ww, wh);

      // Slight reflection diagonal
      actx.fillStyle = 'rgba(255, 232, 194, 0.16)';
      actx.beginPath();
      actx.moveTo(wx, wy);
      actx.lineTo(wx + ww * 0.65, wy);
      actx.lineTo(wx, wy + wh * 0.65);
      actx.closePath();
      actx.fill();

      // Mullion cross
      actx.fillStyle = trimColor;
      actx.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      actx.fillRect(wx, wy + wh / 2 - 1, ww, 2);

      // Warm dusk emissive mask
      if (lit) {
        const warm = rng() > 0.3 ? '#ffcb77' : '#ffe3a8';
        ectx.fillStyle = warm;
        ectx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
      }
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  return { map, emissiveMap };
}

export function createCommercialFacadeTexture() {
  const w = 128;
  const h = 128;
  const rng = mulberry32(909);

  const albedoCanvas = makeCanvas(w, h);
  const actx = albedoCanvas.getContext('2d');
  const emissiveCanvas = makeCanvas(w, h);
  const ectx = emissiveCanvas.getContext('2d');

  actx.fillStyle = '#c5bfb5';
  actx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // 2 realistic commercial stories per 128px tile (64px per story ≈ 4.2m)
  for (let y = 0; y < h; y += 64) {
    // Upper spandrel / parapet band
    actx.fillStyle = '#a69f94';
    actx.fillRect(0, y, w, 14);
    actx.fillStyle = '#8d877d';
    actx.fillRect(0, y + 14, w, 3);

    // Storefront / classroom window band
    actx.fillStyle = '#314558';
    actx.fillRect(0, y + 19, w, 30);

    // Subtle glass reflection highlight
    actx.fillStyle = 'rgba(255, 240, 215, 0.12)';
    actx.fillRect(0, y + 19, w, 7);

    // Lower brick/concrete knee wall
    actx.fillStyle = '#b9b2a7';
    actx.fillRect(0, y + 49, w, 15);

    // Vertical masonry piers & mullions (3 bays per tile)
    for (let x = 0; x < w; x += 42) {
      actx.fillStyle = '#b4ada2';
      actx.fillRect(x, y + 17, 7, 34);
      // Thin center mullion
      actx.fillStyle = '#536270';
      actx.fillRect(x + 23, y + 19, 2, 30);

      if (rng() > 0.3) {
        ectx.fillStyle = '#ffd68a';
        ectx.fillRect(x + 8, y + 21, 33, 26);
      }
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  return { map, emissiveMap };
}

export function createRoofTexture(baseColor = '#4a4e54', seed = 10) {
  const size = 64;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const rng = mulberry32(seed);

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 8) {
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, y, size, 1);
    for (let x = 0; x < size; x += 12) {
      if (rng() > 0.5) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x, y + 1, 10, 6);
      } else {
        ctx.fillStyle = 'rgba(0,0,0,0.07)';
        ctx.fillRect(x, y + 1, 10, 6);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.18, 0.18);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSoccerFieldTexture() {
  const w = 512;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Alternating mowed grass stripes
  const stripes = 12;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#4e8a3d' : '#5b9a47';
    ctx.fillRect(i * sw, 0, sw + 1, h);
  }

  // Crisp white pitch lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 4;
  const pad = 16;
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

  // Halfway line & center circle
  ctx.beginPath();
  ctx.moveTo(w / 2, pad);
  ctx.lineTo(w / 2, h - pad);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 34, 0, Math.PI * 2);
  ctx.stroke();

  // Penalty boxes
  const boxW = 68;
  const boxH = 128;
  ctx.strokeRect(pad, (h - boxH) / 2, boxW, boxH);
  ctx.strokeRect(w - pad - boxW, (h - boxH) / 2, boxW, boxH);

  // Goal areas
  const gW = 24;
  const gH = 66;
  ctx.strokeRect(pad, (h - gH) / 2, gW, gH);
  ctx.strokeRect(w - pad - gW, (h - gH) / 2, gW, gH);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createBasketballCourtTexture() {
  const w = 512;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Outer blue-slate court apron + inner terracotta-green playing court
  ctx.fillStyle = '#3a5f7d';
  ctx.fillRect(0, 0, w, h);

  const pad = 18;
  ctx.fillStyle = '#4c7c68';
  ctx.fillRect(pad, pad, w - pad * 2, h - pad * 2);

  // Painted keys
  const keyW = 84;
  const keyH = 88;
  ctx.fillStyle = '#b4583d';
  ctx.fillRect(pad, (h - keyH) / 2, keyW, keyH);
  ctx.fillRect(w - pad - keyW, (h - keyH) / 2, keyW, keyH);

  // White court lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
  ctx.strokeRect(pad, (h - keyH) / 2, keyW, keyH);
  ctx.strokeRect(w - pad - keyW, (h - keyH) / 2, keyW, keyH);

  // Half-court line & circle
  ctx.beginPath();
  ctx.moveTo(w / 2, pad);
  ctx.lineTo(w / 2, h - pad);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 32, 0, Math.PI * 2);
  ctx.stroke();

  // 3-point arcs
  ctx.beginPath();
  ctx.arc(pad + 26, h / 2, 86, -Math.PI * 0.45, Math.PI * 0.45);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - pad - 26, h / 2, 86, Math.PI * 0.55, Math.PI * 1.45);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createBaseballFieldTexture() {
  const size = 256;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');

  // Outfield grass
  ctx.fillStyle = '#588c44';
  ctx.fillRect(0, 0, size, size);

  // Warm clay infield fan
  ctx.fillStyle = '#c49668';
  ctx.beginPath();
  ctx.arc(size * 0.28, size * 0.72, size * 0.42, -Math.PI * 0.55, 0.05);
  ctx.lineTo(size * 0.28, size * 0.72);
  ctx.closePath();
  ctx.fill();

  // Inner grass diamond
  ctx.fillStyle = '#5c9148';
  ctx.beginPath();
  ctx.moveTo(size * 0.28, size * 0.65);
  ctx.lineTo(size * 0.52, size * 0.65);
  ctx.lineTo(size * 0.52, size * 0.41);
  ctx.lineTo(size * 0.28, size * 0.41);
  ctx.closePath();
  ctx.fill();

  // Pitcher's mound
  ctx.fillStyle = '#c49668';
  ctx.beginPath();
  ctx.arc(size * 0.4, size * 0.53, 8, 0, Math.PI * 2);
  ctx.fill();

  // Foul lines
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(size * 0.24, size * 0.76);
  ctx.lineTo(size * 0.24, 10);
  ctx.moveTo(size * 0.24, size * 0.76);
  ctx.lineTo(size - 10, size * 0.76);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createGarageDoorTexture() {
  const w = 128;
  const h = 96;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Neutral white base so material.color tints cleanly into any neutral suburban door shade
  ctx.fillStyle = '#f5f5f3';
  ctx.fillRect(0, 0, w, h);

  // Outer trim frame
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.lineWidth = 5;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  // 4 horizontal sectional panels
  for (let row = 0; row < 4; row++) {
    const py = 6 + row * 22;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.fillRect(4, py + 20, w - 8, 2);

    // Raised recessed rectangles (top row has small transom windows)
    for (let col = 0; col < 4; col++) {
      const px = 10 + col * 28;
      if (row === 0) {
        ctx.fillStyle = '#2d3f4f';
        ctx.fillRect(px, py + 4, 22, 11);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px, py + 4, 22, 11);
      } else {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px, py + 3, 22, 13);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCedarFenceTexture() {
  const w = 128;
  const h = 128;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rng = mulberry32(611);

  // Base warm weathered cedar tone
  ctx.fillStyle = '#9c7853';
  ctx.fillRect(0, 0, w, h);

  // Vertical wood planks (16 planks per ~2.4m bay)
  const plankW = 8;
  for (let x = 0; x < w; x += plankW) {
    const delta = Math.floor((rng() - 0.5) * 24);
    const r = Math.min(255, Math.max(0, 156 + delta));
    const g = Math.min(255, Math.max(0, 120 + Math.floor(delta * 0.85)));
    const b = Math.min(255, Math.max(0, 83 + Math.floor(delta * 0.7)));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, 0, plankW - 1, h);

    // Dark plank seam
    ctx.fillStyle = 'rgba(42, 28, 16, 0.45)';
    ctx.fillRect(x + plankW - 1, 0, 1, h);
  }

  // Horizontal cap rail & lower trim
  ctx.fillStyle = '#856442';
  ctx.fillRect(0, 0, w, 7);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 7, w, 2);
  ctx.fillRect(0, h - 18, w, 3);

  // Fence post every bay (left edge)
  ctx.fillStyle = '#7c5d3d';
  ctx.fillRect(0, 0, 7, h);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPvcFenceTexture() {
  const w = 128;
  const h = 128;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Slightly off-white / warm ivory vinyl PVC privacy panels
  ctx.fillStyle = '#ebe8e0';
  ctx.fillRect(0, 0, w, h);

  // Subtle vertical tongue-and-groove vinyl slat lines
  for (let x = 0; x < w; x += 16) {
    ctx.fillStyle = 'rgba(130, 126, 118, 0.22)';
    ctx.fillRect(x, 12, 1, h - 24);
  }

  // Crisp top & bottom PVC rails
  ctx.fillStyle = '#f3f1ea';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 14, w, 14);
  ctx.fillStyle = 'rgba(110, 106, 98, 0.25)';
  ctx.fillRect(0, 12, w, 2);
  ctx.fillRect(0, h - 15, w, 2);

  // Vinyl post on bay edge
  ctx.fillStyle = '#e2dfd6';
  ctx.fillRect(0, 0, 9, h);
  ctx.fillStyle = 'rgba(100, 96, 88, 0.25)';
  ctx.fillRect(9, 0, 1, h);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createStopSignTexture() {
  const size = 128;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#c81e1e';
  ctx.fillRect(0, 0, size, size);

  // Crisp white octagonal border inset
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.44;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('STOP', cx, cy + 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFrontDoorTexture() {
  const w = 64;
  const h = 128;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Neutral white base so material.color tints cleanly to match the garage door
  ctx.fillStyle = '#f5f5f3';
  ctx.fillRect(0, 0, w, h);

  // Outer door frame trim
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  // Upper glass window insert (half-lite suburban entry door)
  const wx = 14;
  const wy = 14;
  const ww = w - 28;
  const wh = 46;
  ctx.fillStyle = '#2c3e4f';
  ctx.fillRect(wx, wy, ww, wh);

  // Subtle diagonal glass highlight
  ctx.fillStyle = 'rgba(255, 240, 215, 0.16)';
  ctx.beginPath();
  ctx.moveTo(wx, wy);
  ctx.lineTo(wx + ww * 0.7, wy);
  ctx.lineTo(wx, wy + wh * 0.6);
  ctx.closePath();
  ctx.fill();

  // Window grid mullions + white trim frame
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 2;
  ctx.strokeRect(wx, wy, ww, wh);
  ctx.beginPath();
  ctx.moveTo(wx + ww / 2, wy);
  ctx.lineTo(wx + ww / 2, wy + wh);
  ctx.moveTo(wx, wy + wh / 2);
  ctx.lineTo(wx + ww, wy + wh / 2);
  ctx.stroke();

  // Lower recessed decorative panels
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 72, 16, 42);
  ctx.strokeRect(34, 72, 16, 42);

  // Subtle brass/nickel door handle
  ctx.fillStyle = '#52525b';
  ctx.fillRect(w - 11, 66, 4, 9);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a crisp, GTA-stylized Bridlewood plaza storefront texture + Dusk
 * emissive glow map (illuminated fascia sign + warm shop windows) for a named
 * retail unit facing the main parking lot.
 */
export function createStorefrontTexture({
  title,
  subtitle = '',
  signBg = '#1f2937',
  signFg = '#ffffff',
  accent = '#f59e0b',
  brickColor = '#9b775a',
}) {
  const w = 512;
  const h = 256;
  const ac = makeCanvas(w, h);
  const actx = ac.getContext('2d');
  const ec = makeCanvas(w, h);
  const ectx = ec.getContext('2d');

  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // Warm Bridlewood plaza brick background & side piers
  actx.fillStyle = brickColor;
  actx.fillRect(0, 0, w, h);
  actx.fillStyle = 'rgba(0,0,0,0.09)';
  for (let y = 0; y < h; y += 8) {
    actx.fillRect(0, y, w, 1);
  }

  // Dark bronze top parapet coping
  actx.fillStyle = '#3b3834';
  actx.fillRect(0, 0, w, 16);

  // Illuminated fascia sign band (upper third)
  const signX = 24;
  const signY = 26;
  const signW = w - 48;
  const signH = 68;
  actx.fillStyle = signBg;
  actx.fillRect(signX, signY, signW, signH);

  // Accent stripe along bottom of fascia sign
  actx.fillStyle = accent;
  actx.fillRect(signX, signY + signH - 6, signW, 6);
  actx.strokeStyle = 'rgba(255,255,255,0.22)';
  actx.lineWidth = 2;
  actx.strokeRect(signX, signY, signW, signH);

  // Sign typography (auto-fitted cleanly)
  actx.fillStyle = signFg;
  const fontSize = title.length > 18 ? 26 : title.length > 13 ? 32 : 38;
  actx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  actx.textAlign = 'center';
  actx.textBaseline = 'middle';
  const textY = subtitle ? signY + 28 : signY + signH / 2 - 2;
  actx.fillText(title, w / 2, textY, signW - 24);

  if (subtitle) {
    actx.fillStyle = 'rgba(255,255,255,0.82)';
    actx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    actx.fillText(subtitle, w / 2, signY + 51, signW - 30);
  }

  // Dusk sign illumination
  ectx.fillStyle = signFg;
  ectx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ectx.textAlign = 'center';
  ectx.textBaseline = 'middle';
  ectx.fillText(title, w / 2, textY, signW - 24);
  ectx.fillStyle = accent;
  ectx.fillRect(signX, signY + signH - 6, signW, 6);

  // Dark awning / overhang shadow below sign
  actx.fillStyle = '#2d3138';
  actx.fillRect(16, signY + signH + 6, w - 32, 12);

  // Lower storefront glass bays + glass entry door
  const glassTop = 118;
  const glassBot = 232;
  const glassH = glassBot - glassTop;

  // Brick knee wall base
  actx.fillStyle = '#7e634c';
  actx.fillRect(0, glassBot, w, h - glassBot);

  // 3 storefront bays (left display window, center display window, right glass entry door)
  const bays = [
    { x: 30, w: 156, door: false },
    { x: 198, w: 156, door: false },
    { x: 366, w: 116, door: true },
  ];

  for (const bay of bays) {
    // Dark bronze aluminum frame
    actx.fillStyle = '#2c3036';
    actx.fillRect(bay.x - 4, glassTop - 4, bay.w + 8, glassH + (bay.door ? 22 : 8));

    // Glass interior gradient
    const g = actx.createLinearGradient(0, glassTop, 0, glassBot);
    g.addColorStop(0, '#2a3d4f');
    g.addColorStop(0.55, '#3b5166');
    g.addColorStop(1, '#263340');
    actx.fillStyle = g;
    actx.fillRect(bay.x, glassTop, bay.w, bay.door ? glassH + 18 : glassH);

    // Subtle diagonal glass highlight
    actx.fillStyle = 'rgba(255, 244, 224, 0.14)';
    actx.beginPath();
    actx.moveTo(bay.x, glassTop);
    actx.lineTo(bay.x + bay.w * 0.55, glassTop);
    actx.lineTo(bay.x, glassTop + glassH * 0.7);
    actx.closePath();
    actx.fill();

    // Mullion bar
    actx.fillStyle = '#2c3036';
    if (bay.door) {
      actx.fillRect(bay.x, glassTop + 26, bay.w, 4);
      // Push bar handle
      actx.fillStyle = '#d4d4d8';
      actx.fillRect(bay.x + 16, glassTop + 68, bay.w - 32, 4);
    } else {
      actx.fillRect(bay.x + bay.w / 2 - 2, glassTop, 4, glassH);
      actx.fillRect(bay.x, glassTop + 26, bay.w, 3);
    }

    // Warm Dusk shop interior glow
    ectx.fillStyle = '#ffd58c';
    ectx.fillRect(bay.x + 4, glassTop + 30, bay.w - 8, (bay.door ? glassH + 12 : glassH) - 34);
  }

  const map = new THREE.CanvasTexture(ac);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(ec);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

/**
 * Generates a 2-story Ottawa school front elevation texture + Dusk emissive map
 * with institutional brick, bold school name signage on the upper frieze, two
 * rows of classroom windows, and a glazed main entrance.
 */
export function createSchoolFacadeTexture({
  title,
  subtitle = 'ELEMENTARY SCHOOL',
  brickColor = '#a66b54',
  upperColor = null,
  signBg = '#1e3a5f',
  signFg = '#ffffff',
  accent = '#f59e0b',
}) {
  const w = 512;
  const h = 256;
  const ac = makeCanvas(w, h);
  const actx = ac.getContext('2d');
  const ec = makeCanvas(w, h);
  const ectx = ec.getContext('2d');

  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // 2nd level upper wall (either matching brick or custom upperColor, e.g. light blue for Eva James)
  actx.fillStyle = upperColor || brickColor;
  actx.fillRect(0, 0, w, 152);
  actx.fillStyle = 'rgba(0,0,0,0.06)';
  for (let y = 0; y < 152; y += 7) {
    actx.fillRect(0, y, w, 1);
  }

  // 1st level brick masonry
  actx.fillStyle = brickColor;
  actx.fillRect(0, 152, w, h - 152);
  actx.fillStyle = 'rgba(0,0,0,0.09)';
  for (let y = 152; y < h; y += 7) {
    actx.fillRect(0, y, w, 1);
  }

  // Concrete roof parapet cap
  actx.fillStyle = '#6c7075';
  actx.fillRect(0, 0, w, 12);

  // Bold school name sign board across the top architectural frieze
  const signX = 28;
  const signY = 18;
  const signW = w - 56;
  const signH = 54;
  actx.fillStyle = signBg;
  actx.fillRect(signX, signY, signW, signH);
  actx.fillStyle = accent;
  actx.fillRect(signX, signY + signH - 5, signW, 5);
  actx.strokeStyle = 'rgba(255,255,255,0.28)';
  actx.lineWidth = 2;
  actx.strokeRect(signX, signY, signW, signH);

  const fontSize = title.length > 22 ? 22 : title.length > 16 ? 26 : 30;
  actx.fillStyle = signFg;
  actx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  actx.textAlign = 'center';
  actx.textBaseline = 'middle';
  actx.fillText(title, w / 2, signY + 22, signW - 24);

  if (subtitle) {
    actx.fillStyle = 'rgba(255,255,255,0.82)';
    actx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    actx.fillText(subtitle, w / 2, signY + 41, signW - 30);
  }

  // Subtle Dusk sign illumination
  ectx.fillStyle = signFg;
  ectx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ectx.textAlign = 'center';
  ectx.textBaseline = 'middle';
  ectx.fillText(title, w / 2, signY + 22, signW - 24);

  // Concrete spandrel belt between 1st and 2nd floor
  actx.fillStyle = '#c8c3ba';
  actx.fillRect(0, 152, w, 10);

  // 2 rows of classroom windows (2nd floor y=92..140, 1st floor y=176..226)
  const cols = 6;
  const padX = 24;
  const colW = (w - padX * 2) / cols;

  for (let row = 0; row < 2; row++) {
    const wy = row === 0 ? 90 : 176;
    const wh = 46;
    for (let c = 0; c < cols; c++) {
      // Leave center 2 columns on ground floor for the main school entrance doors
      if (row === 1 && (c === 2 || c === 3)) continue;
      const wx = Math.round(padX + c * colW + 8);
      const ww = Math.round(colW - 16);

      // Light concrete sill & header
      actx.fillStyle = '#d5d0c7';
      actx.fillRect(wx - 2, wy - 3, ww + 4, wh + 6);

      // Classroom glass
      actx.fillStyle = '#2d4356';
      actx.fillRect(wx, wy, ww, wh);
      actx.fillStyle = 'rgba(255,244,224,0.14)';
      actx.fillRect(wx, wy, ww, 10);

      // Vertical mullion
      actx.fillStyle = '#d5d0c7';
      actx.fillRect(wx + ww / 2 - 1, wy, 2, wh);

      // Warm Dusk classroom light
      if ((row + c) % 2 === 0) {
        ectx.fillStyle = '#ffd58c';
        ectx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }
    }
  }

  // Main glazed double-door school entrance (ground floor center)
  const ex = Math.round(padX + 2 * colW + 8);
  const ew = Math.round(2 * colW - 16);
  const ey = 172;
  const eh = h - ey;
  actx.fillStyle = '#d5d0c7';
  actx.fillRect(ex - 5, ey - 5, ew + 10, eh + 5);
  actx.fillStyle = '#243545';
  actx.fillRect(ex, ey, ew, eh);
  actx.fillStyle = '#cbd5e1';
  actx.fillRect(ex + ew / 2 - 2, ey, 4, eh);
  actx.fillRect(ex, ey + 24, ew, 4);
  ectx.fillStyle = '#ffe0a3';
  ectx.fillRect(ex + 6, ey + 28, ew - 12, eh - 32);

  const map = new THREE.CanvasTexture(ac);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(ec);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

/**
 * Generates a 2-story light beige stone retirement-residence facade texture
 * (Venvi Stonehaven) with dense white-framed multi-pane windows, white-barred
 * balconies & ground-floor patio railings, and warm Dusk interior glow.
 */
export function createVenviFacadeTexture() {
  const w = 256;
  const h = 256;
  const rng = mulberry32(4848);

  const ac = makeCanvas(w, h);
  const actx = ac.getContext('2d');
  const ec = makeCanvas(w, h);
  const ectx = ec.getContext('2d');

  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // Light beige dressed-stone exterior
  actx.fillStyle = '#ddd4c3';
  actx.fillRect(0, 0, w, h);

  // Subtle horizontal stone ashlar courses & block tonal variety
  for (let y = 0; y < h; y += 11) {
    const off = ((y / 11) % 2) * 14;
    for (let x = -off; x < w; x += 28) {
      const t = rng();
      if (t < 0.35) {
        actx.fillStyle = 'rgba(0,0,0,0.045)';
        actx.fillRect(x + 1, y + 1, 26, 9);
      } else if (t > 0.7) {
        actx.fillStyle = 'rgba(255,255,255,0.06)';
        actx.fillRect(x + 1, y + 1, 26, 9);
      }
    }
    actx.fillStyle = 'rgba(130, 120, 105, 0.22)';
    actx.fillRect(0, y, w, 1);
    for (let x = off; x < w; x += 28) {
      actx.fillRect(x, y, 1, 11);
    }
  }

  // 2 stories per tile (6.8m tall), 4 dense window/balcony bays wide (~12m)
  const rows = 2;
  const cols = 4;
  const rowH = h / rows;
  const colW = w / cols;

  // Subtle soffit trim at top under eaves
  actx.fillStyle = '#eae6dc';
  actx.fillRect(0, 0, w, 6);

  for (let r = 0; r < rows; r++) {
    const y0 = Math.round(r * rowH);
    // Stone stringcourse / porch overhang line between 1st and 2nd floor
    if (r === 1) {
      actx.fillStyle = '#8b7f6e';
      actx.fillRect(0, y0 - 3, w, 6);
      actx.fillStyle = 'rgba(0,0,0,0.18)';
      actx.fillRect(0, y0 + 3, w, 4);
    }

    for (let col = 0; col < cols; col++) {
      const x0 = Math.round(col * colW);
      const isBalconyBay = col % 2 === 1;

      const ww = isBalconyBay ? 44 : 40;
      const wh = isBalconyBay ? 76 : 62;
      const wx = x0 + Math.round((colW - ww) / 2);
      const wy = y0 + (isBalconyBay ? 24 : 26);

      // Crisp white window framing
      actx.fillStyle = '#f8f8f6';
      actx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);

      // Window glass
      const lit = rng() > 0.35;
      actx.fillStyle = lit ? '#364d63' : '#263646';
      actx.fillRect(wx, wy, ww, wh);

      // Subtle glass sheen
      actx.fillStyle = 'rgba(255, 245, 228, 0.16)';
      actx.beginPath();
      actx.moveTo(wx, wy);
      actx.lineTo(wx + ww * 0.65, wy);
      actx.lineTo(wx, wy + wh * 0.55);
      actx.closePath();
      actx.fill();

      // White multi-pane mullions (3-wide colonial panes)
      actx.fillStyle = '#f5f5f2';
      actx.fillRect(wx + Math.round(ww / 3) - 1, wy, 2, wh);
      actx.fillRect(wx + Math.round((ww * 2) / 3) - 1, wy, 2, wh);
      actx.fillRect(wx, wy + Math.round(wh * 0.45), ww, 2);

      // Warm Dusk window glow
      if (lit) {
        ectx.fillStyle = '#ffd58c';
        ectx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }

      // White-barred balcony railing (2nd floor) or patio railing (ground floor)
      if (isBalconyBay) {
        const bx = wx - 6;
        const bw = ww + 12;
        const railTop = wy + wh - 30;
        const railBot = wy + wh + 6;

        // Subtle shadow behind balcony slab
        actx.fillStyle = 'rgba(0, 0, 0, 0.22)';
        actx.fillRect(bx, railBot, bw, 4);

        // White concrete slab
        actx.fillStyle = '#ece9e1';
        actx.fillRect(bx, railBot - 5, bw, 6);

        // Crisp white top & bottom horizontal railing bars
        actx.fillStyle = '#ffffff';
        actx.fillRect(bx, railTop, bw, 3);
        actx.fillRect(bx, railBot - 7, bw, 2);

        // Vertical white picket bars
        for (let px = bx + 2; px <= bx + bw - 3; px += 5) {
          actx.fillRect(px, railTop, 2, railBot - railTop - 5);
        }
      }
    }
  }

  const map = new THREE.CanvasTexture(ac);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const emissiveMap = new THREE.CanvasTexture(ec);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  return { map, emissiveMap };
}
