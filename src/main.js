import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createGrassTexture, createSnowTexture } from './world/textures.js';
import { createTerrainSampler, buildTerrainMesh } from './world/terrain.js';
import { buildParksAndWater } from './world/parksWater.js';
import { buildSportsAndPools } from './world/sportsAndPools.js';
import { buildDriveways } from './world/driveways.js';
import { buildRoads } from './world/roads.js';
import { buildBuildings } from './world/buildings.js';
import { buildTrees } from './world/trees.js';
import { buildPowerLines } from './world/powerLines.js';
import { buildFences } from './world/fences.js';
import { buildStreetProps } from './world/streetProps.js';
import { buildIntersectionsAndPeds } from './world/intersectionsAndPeds.js';
import { buildTraffic } from './world/traffic.js';
import { createSnowSystem } from './world/snow.js';
import { createLandmarksUI } from './world/landmarks.js';

const LIGHTING_PRESETS = {
  golden: {
    sky: 0xe6ad74,
    fog: 0xdca56f,
    fogDensity: 0.00095,
    sunColor: 0xffd093,
    sunIntensity: 2.8,
    sunPos: [380, 175, 290],
    hemiSky: 0xffdfba,
    hemiGround: 0x3b4938,
    hemiIntensity: 0.95,
    windowEmissive: 0.14,
    headlightEmissive: 0.5,
    exposure: 1.05,
  },
  day: {
    sky: 0x99c6e8,
    fog: 0xb5d3ea,
    fogDensity: 0.00065,
    sunColor: 0xfff8ea,
    sunIntensity: 2.7,
    sunPos: [260, 460, 220],
    hemiSky: 0xcbe4ff,
    hemiGround: 0x4f6148,
    hemiIntensity: 1.05,
    windowEmissive: 0.0,
    headlightEmissive: 0.05,
    exposure: 1.0,
  },
  dusk: {
    sky: 0x1c2538,
    fog: 0x20283b,
    fogDensity: 0.00125,
    sunColor: 0xff8a5b,
    sunIntensity: 0.95,
    sunPos: [-420, 75, -180],
    hemiSky: 0x4f6694,
    hemiGround: 0x1a1e24,
    hemiIntensity: 0.65,
    windowEmissive: 1.35,
    headlightEmissive: 3.2,
    exposure: 1.15,
  },
};

const appEl = document.getElementById('app');
const statsEl = document.getElementById('hud-stats');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingText = document.getElementById('loading-text');

const scene = new THREE.Scene();
scene.background = new THREE.Color(LIGHTING_PRESETS.day.sky);
scene.fog = new THREE.FogExp2(LIGHTING_PRESETS.day.fog, LIGHTING_PRESETS.day.fogDensity);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 2.5, 3200);
camera.position.set(280, 210, 310);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
// Cap pixelRatio at 1.5 for crisp Retina rendering with ~44% less GPU fill-rate in Chrome
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// Cache static shadows and only re-render shadow map when camera pans > 80m or lighting changes
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = LIGHTING_PRESETS.day.exposure;
appEl.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 18;
controls.maxDistance = 1650;
controls.target.set(0, 6, 0);

// Lighting rig
const hemiLight = new THREE.HemisphereLight(
  LIGHTING_PRESETS.day.hemiSky,
  LIGHTING_PRESETS.day.hemiGround,
  LIGHTING_PRESETS.day.hemiIntensity
);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(
  LIGHTING_PRESETS.day.sunColor,
  LIGHTING_PRESETS.day.sunIntensity
);
sunLight.position.set(...LIGHTING_PRESETS.day.sunPos);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 20;
sunLight.shadow.camera.far = 1600;
const shadowBound = 520;
sunLight.shadow.camera.left = -shadowBound;
sunLight.shadow.camera.right = shadowBound;
sunLight.shadow.camera.top = shadowBound;
sunLight.shadow.camera.bottom = -shadowBound;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);
scene.add(sunLight.target);

const groundTex = createGrassTexture();
const snowTex = createSnowTexture();

// Dynamic world handles
let terrainMesh = null;
let snowSetters = [];
let setChristmasLights = null;
let windowMaterials = [];
let streetProps = null;
let intersectionsAndPeds = null;
let traffic = null;
let landmarksUI = null;
let activeLightingMode = 'day';
let snowEnabled = false;
let activeCameraMode = 'overview';
let cameraTransition = null;
let getGroundHeight = () => 0;

const snowSystem = createSnowSystem(1400);
scene.add(snowSystem.points);

let activeSunOffset = new THREE.Vector3(...LIGHTING_PRESETS.day.sunPos);
let lastShadowSnapX = Infinity;
let lastShadowSnapZ = Infinity;

function updateShadowFocus(force = false) {
  const snapStep = 80;
  const sx = Math.round(controls.target.x / snapStep) * snapStep;
  const sz = Math.round(controls.target.z / snapStep) * snapStep;
  if (!force && sx === lastShadowSnapX && sz === lastShadowSnapZ) return;
  lastShadowSnapX = sx;
  lastShadowSnapZ = sz;
  const sy = getGroundHeight(sx, sz);
  sunLight.target.position.set(sx, sy, sz);
  sunLight.position.set(sx, sy, sz).add(activeSunOffset);
  sunLight.target.updateMatrixWorld();
  renderer.shadowMap.needsUpdate = true;
}

function applyLighting(mode) {
  activeLightingMode = mode;
  const p = LIGHTING_PRESETS[mode] || LIGHTING_PRESETS.golden;

  if (snowEnabled && mode === 'day') {
    scene.background.setHex(0xc8d8e6);
    scene.fog.color.setHex(0xd4e1ec);
    scene.fog.density = 0.00085;
  } else if (snowEnabled && mode === 'golden') {
    scene.background.setHex(0xdcbba4);
    scene.fog.color.setHex(0xd8bdab);
    scene.fog.density = 0.00105;
  } else {
    scene.background.setHex(p.sky);
    scene.fog.color.setHex(p.fog);
    scene.fog.density = p.fogDensity;
  }

  sunLight.color.setHex(p.sunColor);
  sunLight.intensity = snowEnabled && mode === 'day' ? 2.15 : p.sunIntensity;
  activeSunOffset.set(...p.sunPos);
  updateShadowFocus(true);

  hemiLight.color.setHex(snowEnabled && mode === 'day' ? 0xdde8f2 : p.hemiSky);
  hemiLight.groundColor.setHex(snowEnabled ? 0x9aa9b8 : p.hemiGround);
  hemiLight.intensity = snowEnabled ? p.hemiIntensity * 1.15 : p.hemiIntensity;

  renderer.toneMappingExposure = snowEnabled && mode === 'day' ? 0.94 : p.exposure;

  for (const m of windowMaterials) {
    m.emissiveIntensity = p.windowEmissive;
  }
  if (traffic?.headlightMat) {
    traffic.headlightMat.emissiveIntensity = p.headlightEmissive;
  }
  if (streetProps?.bulbMat) {
    streetProps.bulbMat.emissiveIntensity = mode === 'dusk' ? 3.0 : mode === 'golden' ? 0.6 : 0.05;
  }
  if (streetProps?.poolMat) {
    streetProps.poolMat.opacity = mode === 'dusk' ? 0.65 : mode === 'golden' ? 0.12 : 0.0;
  }
  if (setChristmasLights) {
    setChristmasLights(snowEnabled && mode === 'dusk');
  }
}

function setSnowMode(enabled) {
  snowEnabled = enabled;
  if (terrainMesh) {
    terrainMesh.material.map = enabled ? snowTex : groundTex;
    terrainMesh.material.needsUpdate = true;
  }
  for (const fn of snowSetters) fn(enabled);
  snowSystem.setVisible(enabled);
  applyLighting(activeLightingMode);
}

function setCameraMode(mode) {
  activeCameraMode = mode;
  if (mode === 'overview') {
    const ty = getGroundHeight(0, 0);
    cameraTransition = {
      pos: new THREE.Vector3(280, ty + 210, 310),
      target: new THREE.Vector3(0, ty + 6, 0),
    };
  } else if (mode === 'street') {
    // Ground-level view on Stonehaven Dr looking west toward Bridlewood Plaza & Steeple Chase Dr
    const cy = getGroundHeight(-85, -210);
    const ty = getGroundHeight(-125, -210);
    cameraTransition = {
      pos: new THREE.Vector3(-85, cy + 3.8, -210),
      target: new THREE.Vector3(-125, ty + 1.5, -210),
    };
  } else if (mode === 'plaza') {
    const cy = getGroundHeight(-196, -222);
    const ty = getGroundHeight(-216, -260);
    cameraTransition = {
      pos: new THREE.Vector3(-196, cy + 11, -222),
      target: new THREE.Vector3(-216, ty + 4, -260),
    };
  } else {
    cameraTransition = null;
  }
}

const camSelect = document.getElementById('cam-select');

// Cancel camera transition if user grabs OrbitControls
controls.addEventListener('start', () => {
  cameraTransition = null;
  if (activeCameraMode === 'chase') {
    activeCameraMode = 'overview';
    if (camSelect) camSelect.value = 'overview';
  }
});

// UI controls — compact 4-pill bar
if (camSelect) {
  camSelect.addEventListener('change', () => {
    setCameraMode(camSelect.value);
    camSelect.blur();
  });
}

const TIME_MODES = [
  { id: 'day', icon: '☀', label: 'Day' },
  { id: 'golden', icon: '🌅', label: 'Golden' },
  { id: 'dusk', icon: '🌙', label: 'Dusk' },
];
let timeIdx = 0;
const timeBtn = document.getElementById('btn-time');
if (timeBtn) {
  timeBtn.addEventListener('click', () => {
    timeIdx = (timeIdx + 1) % TIME_MODES.length;
    const t = TIME_MODES[timeIdx];
    timeBtn.innerHTML = `<span class="btn-icon">${t.icon}</span><span class="btn-label">${t.label}</span>`;
    applyLighting(t.id);
  });
}

const snowBtn = document.getElementById('btn-snow');
if (snowBtn) {
  snowBtn.addEventListener('click', () => {
    const next = !snowEnabled;
    snowBtn.classList.toggle('active', next);
    setSnowMode(next);
  });
}

let labelsEnabled = false;
const labelsBtn = document.getElementById('btn-labels');
if (labelsBtn) {
  labelsBtn.addEventListener('click', () => {
    labelsEnabled = !labelsEnabled;
    labelsBtn.classList.toggle('active', labelsEnabled);
    if (landmarksUI) landmarksUI.setPinsVisible(labelsEnabled);
  });
}

// Keyboard WASD / Arrow movement: A/D (←/→) turns in place; Shift + A/D (←/→) strafes left/right
const keys = new Set();
window.addEventListener('keydown', (e) => keys.add(e.code));
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

// Mobile virtual thumbstick (bottom-left): up/down moves forward/back, left/right turns in place
let joyX = 0;
let joyY = 0;
let joyPointerId = null;
const joystickEl = document.getElementById('touch-joystick');
const joystickKnob = document.getElementById('touch-joystick-knob');
const JOY_MAX_R = 36;
const JOY_DEADZONE = 0.12;

window.addEventListener(
  'touchstart',
  () => document.body.classList.add('has-touch'),
  { once: true, passive: true }
);

if (joystickEl && joystickKnob) {
  const updateJoystick = (clientX, clientY) => {
    const rect = joystickEl.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > JOY_MAX_R) {
      dx = (dx / dist) * JOY_MAX_R;
      dy = (dy / dist) * JOY_MAX_R;
    }
    joystickKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    const nx = dx / JOY_MAX_R;
    const ny = dy / JOY_MAX_R;
    joyX = Math.abs(nx) < JOY_DEADZONE ? 0 : nx;
    joyY = Math.abs(ny) < JOY_DEADZONE ? 0 : ny;
  };

  const resetJoystick = () => {
    joyPointerId = null;
    joyX = 0;
    joyY = 0;
    joystickEl.classList.remove('active');
    joystickKnob.style.transform = 'translate(0px, 0px)';
  };

  joystickEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cameraTransition = null;
    joyPointerId = e.pointerId;
    joystickEl.setPointerCapture(e.pointerId);
    joystickEl.classList.add('active');
    if (activeCameraMode === 'chase') {
      activeCameraMode = 'overview';
      if (camSelect) camSelect.value = 'overview';
    }
    updateJoystick(e.clientX, e.clientY);
  });

  joystickEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyPointerId) return;
    e.preventDefault();
    e.stopPropagation();
    updateJoystick(e.clientX, e.clientY);
  });

  joystickEl.addEventListener('pointerup', (e) => {
    if (e.pointerId !== joyPointerId) return;
    resetJoystick();
  });

  joystickEl.addEventListener('pointercancel', (e) => {
    if (e.pointerId !== joyPointerId) return;
    resetJoystick();
  });
}

const forwardVec = new THREE.Vector3();
const rightVec = new THREE.Vector3();
const upVec = new THREE.Vector3(0, 1, 0);
const lookOffset = new THREE.Vector3();
const panDelta = new THREE.Vector3();

function updateKeyboardPan(dt) {
  let moveF = -joyY;
  let moveR = 0;
  let turnR = joyX;

  const shiftHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
  if (keys.size) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
    let keyLR = 0;
    if (keys.has('KeyD') || keys.has('ArrowRight')) keyLR += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) keyLR -= 1;
    if (keyLR !== 0) {
      if (shiftHeld) moveR += keyLR;
      else turnR += keyLR;
    }
  }

  if (moveF === 0 && moveR === 0 && turnR === 0) return;

  cameraTransition = null;

  // Rotate look direction in-place from the viewer's perspective
  if (turnR !== 0) {
    const yaw = -turnR * 1.45 * dt;
    lookOffset.subVectors(controls.target, camera.position);
    lookOffset.applyAxisAngle(upVec, yaw);
    controls.target.copy(camera.position).add(lookOffset);
  }

  if (moveF !== 0 || moveR !== 0) {
    const baseSpeed = activeCameraMode === 'street' ? (shiftHeld ? 120 : 60) : shiftHeld ? 160 : 95;
    const speed = baseSpeed * dt;
    camera.getWorldDirection(forwardVec);
    forwardVec.y = 0;
    if (forwardVec.lengthSq() > 1e-6) forwardVec.normalize();
    rightVec.crossVectors(forwardVec, upVec).normalize();

    const prevGroundY = activeCameraMode === 'street' ? getGroundHeight(camera.position.x, camera.position.z) : 0;

    panDelta
      .set(0, 0, 0)
      .addScaledVector(forwardVec, moveF * speed)
      .addScaledVector(rightVec, moveR * speed);
    camera.position.add(panDelta);
    controls.target.add(panDelta);

    // In Street view, ride the terrain elevation up/down and stay within comfortable height thresholds
    if (activeCameraMode === 'street') {
      const newGroundY = getGroundHeight(camera.position.x, camera.position.z);
      let dy = newGroundY - prevGroundY;
      const nextY = camera.position.y + dy;
      const minY = newGroundY + 2.6;
      const maxY = newGroundY + 10.0;
      if (nextY < minY) dy += minY - nextY;
      else if (nextY > maxY) dy += maxY - nextY;
      camera.position.y += dy;
      controls.target.y += dy;
    }
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

async function loadWorld() {
  try {
    loadingText.textContent = 'Loading Bridlewood terrain & GeoJSON…';
    const [res, elevRes, fencesRes, hydrantsRes] = await Promise.all([
      fetch('./data/neighborhood.json'),
      fetch('./data/elevation.json').catch(() => null),
      fetch('./data/fences.json').catch(() => null),
      fetch('./data/hydrants.json').catch(() => null),
    ]);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const elevData = elevRes && elevRes.ok ? await elevRes.json() : null;
    const fencesData = fencesRes && fencesRes.ok ? await fencesRes.json() : null;
    const hydrantsData = hydrantsRes && hydrantsRes.ok ? await hydrantsRes.json() : null;

    const terrain = createTerrainSampler(elevData, 1.0);
    getGroundHeight = terrain.getHeight;
    terrainMesh = buildTerrainMesh(terrain, groundTex);
    scene.add(terrainMesh);

    const centerY = getGroundHeight(0, 0);
    camera.position.set(280, centerY + 210, 310);
    controls.target.set(0, centerY + 6, 0);

    loadingText.textContent = 'Building parks, roads & homes…';
    const parksResult = buildParksAndWater(data, getGroundHeight);
    scene.add(parksResult.group);
    const drivewaysResult = buildDriveways(data, getGroundHeight, fencesData);
    scene.add(drivewaysResult.mesh);
    scene.add(buildRoads(data, getGroundHeight));

    const sportsResult = buildSportsAndPools(data, drivewaysResult.backyardPoolSpots, getGroundHeight);
    scene.add(sportsResult.group);

    let facadeManifest = {};
    try {
      const fRes = await fetch('./facades/manifest.json');
      if (fRes.ok) facadeManifest = await fRes.json();
    } catch {
      // Optional Mapillary/custom facades manifest not present yet
    }

    const buildingsResult = buildBuildings(data, facadeManifest, getGroundHeight);
    scene.add(buildingsResult.group);
    windowMaterials = buildingsResult.windowMaterials;
    setChristmasLights = buildingsResult.setChristmasLightsVisible;

    const treesResult = buildTrees(data, getGroundHeight, drivewaysResult.yardTreeSpots);
    scene.add(treesResult.group);

    snowSetters = [
      parksResult.setSnowMode,
      sportsResult.setSnowMode,
      buildingsResult.setSnowMode,
      treesResult.setSnowMode,
    ];

    const powerResult = buildPowerLines(data, getGroundHeight);
    scene.add(powerResult.group);

    if (fencesData) {
      const fencesResult = buildFences(fencesData, getGroundHeight);
      scene.add(fencesResult.group);
    }

    streetProps = buildStreetProps(data, drivewaysResult.drivewayCarSpots, getGroundHeight, hydrantsData);
    scene.add(streetProps.group);

    intersectionsAndPeds = buildIntersectionsAndPeds(data, getGroundHeight);
    scene.add(intersectionsAndPeds.group);

    traffic = buildTraffic(data, getGroundHeight);
    scene.add(traffic.group);

    landmarksUI = createLandmarksUI({
      data,
      camera,
      renderer,
      getHeight: getGroundHeight,
      onFlyTo(x, z) {
        activeCameraMode = 'overview';
        document.querySelectorAll('[data-cam]').forEach((b) => b.classList.remove('active'));
        const ty = getGroundHeight(x, z);
        cameraTransition = {
          pos: new THREE.Vector3(x + 75, ty + 62, z + 85),
          target: new THREE.Vector3(x, ty + 6, z),
        };
      },
    });
    if (labelsEnabled) landmarksUI.setPinsVisible(true);

    applyLighting('day');

    const reliefLabel = terrain.isFlat ? '' : ` · ${terrain.reliefMeters}m relief`;
    statsEl.textContent =
      `${buildingsResult.count.toLocaleString()} buildings · ` +
      `${data.roads.length} roads · ` +
      `${treesResult.count.toLocaleString()} trees` +
      reliefLabel;

    loadingOverlay.classList.add('hidden');
  } catch (err) {
    console.error(err);
    loadingText.textContent = `Could not load neighborhood data: ${err.message}`;
  }
}

loadWorld();

const clock = new THREE.Clock();
let chaseAngle = 0;

let animFrameId = null;

function animate() {
  if (document.hidden) {
    animFrameId = null;
    return;
  }
  animFrameId = requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (traffic) traffic.update(dt);
  if (intersectionsAndPeds) intersectionsAndPeds.update(dt);
  snowSystem.update(dt, controls.target.x, controls.target.y, controls.target.z);
  if (landmarksUI) landmarksUI.update();

  if (activeCameraMode === 'chase' && traffic && traffic.group.children.length > 0) {
    const heroCar = traffic.group.children[0];
    chaseAngle = heroCar.rotation.y;
    const desiredPos = new THREE.Vector3(
      heroCar.position.x - Math.sin(chaseAngle) * 28,
      heroCar.position.y + 13.5,
      heroCar.position.z - Math.cos(chaseAngle) * 28
    );
    camera.position.lerp(desiredPos, 1 - Math.exp(-dt * 3.5));
    const lookTarget = new THREE.Vector3(
      heroCar.position.x + Math.sin(chaseAngle) * 14,
      heroCar.position.y + 2.5,
      heroCar.position.z + Math.cos(chaseAngle) * 14
    );
    controls.target.lerp(lookTarget, 1 - Math.exp(-dt * 5.0));
  } else if (cameraTransition) {
    if (joyX !== 0 || joyY !== 0 || keys.size > 0) {
      cameraTransition = null;
      updateKeyboardPan(dt);
    } else {
      const alpha = 1 - Math.exp(-dt * 3.8);
      camera.position.lerp(cameraTransition.pos, alpha);
      controls.target.lerp(cameraTransition.target, alpha);
      if (camera.position.distanceTo(cameraTransition.pos) < 1.2) {
        cameraTransition = null;
      }
    }
  } else {
    updateKeyboardPan(dt);
  }

  controls.update();

  // Only re-render the shadow map when the focus point crosses an 80m cell boundary
  updateShadowFocus(false);

  renderer.render(scene, camera);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && animFrameId === null) {
    clock.getDelta(); // Reset delta so cars/peds don't jump after resuming
    animate();
  }
});

animate();
