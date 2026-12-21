import fs from 'node:fs/promises';
import path from 'node:path';

// Center: Stonehaven Dr / Deevy Pines Park, Bridlewood, Kanata (Ottawa, ON)
const CENTER = {
  lat: 45.28915,
  lng: -75.85438,
};

// ~1.74 km x 1.74 km (~3.03 km²) bounding box
const HALF_SIZE_M = 870;
const METERS_PER_DEG_LAT = 111320;
const METERS_PER_DEG_LNG = METERS_PER_DEG_LAT * Math.cos((CENTER.lat * Math.PI) / 180);

const dLat = HALF_SIZE_M / METERS_PER_DEG_LAT;
const dLng = HALF_SIZE_M / METERS_PER_DEG_LNG;

const BBOX = {
  south: +(CENTER.lat - dLat).toFixed(6),
  west: +(CENTER.lng - dLng).toFixed(6),
  north: +(CENTER.lat + dLat).toFixed(6),
  east: +(CENTER.lng + dLng).toFixed(6),
};

function project(lat, lng) {
  return [
    +((lng - CENTER.lng) * METERS_PER_DEG_LNG).toFixed(2),
    +(-(lat - CENTER.lat) * METERS_PER_DEG_LAT).toFixed(2),
  ];
}

const bboxStr = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;

const QUERY = `
[out:json][timeout:45];
(
  way["building"](${bboxStr});
  relation["building"](${bboxStr});
  way["highway"](${bboxStr});
  way["amenity"="parking"](${bboxStr});
  relation["amenity"="parking"](${bboxStr});
  way["leisure"~"park|playground|pitch|garden|swimming_pool"](${bboxStr});
  way["landuse"~"grass|forest|meadow|recreation_ground|village_green"](${bboxStr});
  way["natural"~"wood|water|wetland|scrub"](${bboxStr});
  way["waterway"](${bboxStr});
  way["power"~"line|minor_line"](${bboxStr});
  node["power"~"tower|pole"](${bboxStr});
  node["highway"~"traffic_signals|stop"](${bboxStr});
  node["natural"="tree"](${bboxStr});
);
(._;>;);
out;
`.trim();

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

async function fetchOverpass() {
  let lastError;
  for (let i = 0; i < ENDPOINTS.length; i++) {
    const url = ENDPOINTS[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 2500));
    try {
      console.log(`Querying ${url} ...`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'gta-kanata-map/0.1',
        },
        body: `data=${encodeURIComponent(QUERY)}`,
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}: ${text.slice(0, 180)}`);
      }
      if (!text.trim().startsWith('{')) {
        throw new Error(`Non-JSON response: ${text.slice(0, 220)}`);
      }
      return JSON.parse(text);
    } catch (err) {
      lastError = err;
      console.warn(`Failed on ${url}: ${err.message}`);
    }
  }
  throw lastError;
}

function parseHeight(tags = {}) {
  if (tags.height) {
    const num = parseFloat(String(tags.height).replace(/[^\d.]/g, ''));
    if (Number.isFinite(num) && num > 1.5 && num < 200) return +num.toFixed(2);
  }
  if (tags['building:levels']) {
    const lvls = parseFloat(tags['building:levels']);
    if (Number.isFinite(lvls) && lvls >= 1 && lvls < 50) return +(lvls * 3.1).toFixed(2);
  }
  const type = (tags.building || '').toLowerCase();
  if (type === 'garage' || type === 'garages' || type === 'shed') return 3.0;
  if (type === 'retail' || type === 'commercial') return 5.5;
  if (type === 'school' || type === 'civic' || type === 'community_centre') return 7.5;
  if (type === 'apartments') return 12.5;
  if (type === 'terrace' || type === 'townhouse') return 7.2;
  // Standard suburban house fallback (slight deterministic variety happens in renderer)
  return 6.4;
}

function polygonClosed(pts) {
  if (pts.length < 3) return false;
  const first = pts[0];
  const last = pts[pts.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

function stripClosingPoint(pts) {
  if (pts.length > 1 && polygonClosed(pts)) return pts.slice(0, -1);
  return pts;
}

function signedArea(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    sum += x1 * z2 - x2 * z1;
  }
  return sum / 2;
}

async function main() {
  const data = await fetchOverpass();
  const nodes = new Map();
  const ways = new Map();

  for (const el of data.elements || []) {
    if (el.type === 'node') nodes.set(el.id, el);
    else if (el.type === 'way') ways.set(el.id, el);
  }

  const getWayPoints = (way) => {
    const pts = [];
    for (const nid of way.nodes || []) {
      const n = nodes.get(nid);
      if (n) pts.push(project(n.lat, n.lon));
    }
    return pts;
  };

  const buildings = [];
  const roads = [];
  const parking = [];
  const parks = [];
  const pitches = [];
  const pools = [];
  const woods = [];
  const water = [];
  const waterways = [];
  const powerLines = [];
  const powerTowers = [];
  const trafficSignals = [];
  const stopSigns = [];
  const trees = [];

  for (const el of data.elements || []) {
    const tags = el.tags || {};

    if (el.type === 'node' && tags.natural === 'tree') {
      trees.push(project(el.lat, el.lon));
      continue;
    }

    if (el.type === 'node' && tags.highway === 'traffic_signals') {
      const [x, z] = project(el.lat, el.lon);
      trafficSignals.push({ id: el.id, x, z });
      continue;
    }

    if (el.type === 'node' && tags.highway === 'stop') {
      const [x, z] = project(el.lat, el.lon);
      stopSigns.push({ id: el.id, x, z });
      continue;
    }

    if (el.type === 'node' && (tags.power === 'tower' || tags.power === 'pole')) {
      const [x, z] = project(el.lat, el.lon);
      powerTowers.push({
        id: el.id,
        type: tags.power,
        x,
        z,
      });
      continue;
    }

    if (el.type === 'way') {
      const pts = getWayPoints(el);
      if (pts.length < 2) continue;

      if (tags.building) {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && Math.abs(signedArea(ring)) >= 4) {
          buildings.push({
            id: el.id,
            type: tags.building,
            height: parseHeight(tags),
            hasExplicitHeight: Boolean(tags.height || tags['building:levels']),
            roof: tags['roof:shape'] || null,
            name: tags.name || null,
            points: ring,
          });
        }
        continue;
      }

      if (tags.highway) {
        const hw = tags.highway;
        const allowed = new Set([
          'primary',
          'secondary',
          'tertiary',
          'unclassified',
          'residential',
          'service',
          'living_street',
          'footway',
          'path',
          'cycleway',
          'pedestrian',
          'track',
          'secondary_link',
          'primary_link',
          'tertiary_link',
        ]);
        if (allowed.has(hw)) {
          roads.push({
            id: el.id,
            type: hw,
            name: tags.name || null,
            lanes: tags.lanes ? parseInt(tags.lanes, 10) || null : null,
            oneway: tags.oneway === 'yes',
            footway: tags.footway || null,
            sidewalk: tags.sidewalk || null,
            surface: tags.surface || null,
            points: pts,
          });
        }
        continue;
      }

      if (tags.amenity === 'parking') {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && polygonClosed(pts)) {
          parking.push({
            id: el.id,
            name: tags.name || null,
            surface: tags.surface || 'asphalt',
            points: ring,
          });
        }
        continue;
      }

      if (
        tags.natural === 'water' ||
        tags.natural === 'wetland'
      ) {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && polygonClosed(pts)) {
          water.push({ id: el.id, type: tags.natural, name: tags.name || null, points: ring });
        }
        continue;
      }

      if (tags.power === 'line' || tags.power === 'minor_line') {
        powerLines.push({
          id: el.id,
          type: tags.power,
          voltage: tags.voltage || null,
          cables: tags.cables ? parseInt(tags.cables, 10) || null : null,
          points: pts,
        });
        continue;
      }

      if (tags.waterway) {
        waterways.push({
          id: el.id,
          type: tags.waterway,
          name: tags.name || null,
          points: pts,
        });
        continue;
      }

      if (tags.natural === 'wood' || tags.landuse === 'forest' || tags.natural === 'scrub') {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && polygonClosed(pts)) {
          woods.push({
            id: el.id,
            type: tags.natural || tags.landuse,
            name: tags.name || null,
            points: ring,
          });
        }
        continue;
      }

      if (tags.leisure === 'swimming_pool') {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && polygonClosed(pts)) {
          pools.push({
            id: el.id,
            points: ring,
          });
        }
        continue;
      }

      if (tags.leisure === 'pitch') {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && polygonClosed(pts)) {
          pitches.push({
            id: el.id,
            sport: tags.sport || 'generic',
            surface: tags.surface || null,
            name: tags.name || null,
            points: ring,
          });
        }
        continue;
      }

      if (
        tags.leisure === 'park' ||
        tags.leisure === 'playground' ||
        tags.leisure === 'garden' ||
        tags.landuse === 'grass' ||
        tags.landuse === 'meadow' ||
        tags.landuse === 'recreation_ground' ||
        tags.landuse === 'village_green'
      ) {
        const ring = stripClosingPoint(pts);
        if (ring.length >= 3 && polygonClosed(pts)) {
          parks.push({
            id: el.id,
            type: tags.leisure || tags.landuse,
            name: tags.name || null,
            points: ring,
          });
        }
      }
    }

    if (el.type === 'relation' && el.members) {
      const innerRings = [];
      if (tags.building) {
        for (const m of el.members) {
          if (m.type !== 'way' || m.role !== 'inner') continue;
          const way = ways.get(m.ref);
          if (!way) continue;
          const pts = getWayPoints(way);
          const ring = stripClosingPoint(pts);
          if (ring.length >= 3 && polygonClosed(pts)) {
            innerRings.push(ring);
          }
        }
      }

      for (const m of el.members) {
        if (m.type !== 'way' || m.role === 'inner') continue;
        const way = ways.get(m.ref);
        if (!way) continue;
        const pts = getWayPoints(way);
        const ring = stripClosingPoint(pts);
        if (ring.length < 3 || !polygonClosed(pts)) continue;

        if (tags.building && Math.abs(signedArea(ring)) >= 4) {
          buildings.push({
            id: `${el.id}-${m.ref}`,
            type: tags.building,
            height: parseHeight(tags),
            hasExplicitHeight: Boolean(tags.height || tags['building:levels']),
            roof: tags['roof:shape'] || null,
            name: tags.name || null,
            points: ring,
            holes: innerRings.length ? innerRings : undefined,
          });
        } else if (tags.natural === 'water') {
          water.push({ id: `${el.id}-${m.ref}`, type: 'water', name: tags.name || null, points: ring });
        } else if (tags.natural === 'wood') {
          woods.push({ id: `${el.id}-${m.ref}`, type: 'wood', name: tags.name || null, points: ring });
        } else if (tags.amenity === 'parking') {
          parking.push({ id: `${el.id}-${m.ref}`, name: tags.name || null, surface: tags.surface || 'asphalt', points: ring });
        }
      }
    }
  }

  const out = {
    meta: {
      name: 'Bridlewood, Kanata (Ottawa, ON)',
      center: CENTER,
      halfSizeMeters: HALF_SIZE_M,
      bbox: BBOX,
      fetchedAt: new Date().toISOString(),
      counts: {
        buildings: buildings.length,
        roads: roads.length,
        parking: parking.length,
        parks: parks.length,
        pitches: pitches.length,
        pools: pools.length,
        woods: woods.length,
        water: water.length,
        waterways: waterways.length,
        powerLines: powerLines.length,
        powerTowers: powerTowers.length,
        trafficSignals: trafficSignals.length,
        stopSigns: stopSigns.length,
        trees: trees.length,
      },
    },
    buildings,
    roads,
    parking,
    parks,
    pitches,
    pools,
    woods,
    water,
    waterways,
    powerLines,
    powerTowers,
    trafficSignals,
    stopSigns,
    trees,
  };

  const outDir = path.resolve('public/data');
  await fs.mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, 'neighborhood.json');
  await fs.writeFile(outPath, JSON.stringify(out), 'utf8');

  console.log(`Saved ${outPath}`);
  console.log('Counts:', out.meta.counts);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
