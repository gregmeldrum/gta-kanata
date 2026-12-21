import fs from 'node:fs/promises';
import path from 'node:path';

async function loadToken() {
  if (process.env.MAPILLARY_TOKEN) return process.env.MAPILLARY_TOKEN.trim();
  try {
    const raw = await fs.readFile(path.resolve('token.txt'), 'utf8');
    const tok = raw.trim();
    if (tok) return tok;
  } catch {
    // ignore missing file
  }
  console.error(
    'Missing MAPILLARY_TOKEN (env var or token.txt).\n' +
      'Get a free Client Token at https://www.mapillary.com/dashboard/developers'
  );
  process.exit(1);
}

let TOKEN = '';

const TARGET_IDS = [
  258180191, // Eva James Community Centre
  258179900, // Circle K
  234032096, // Gabriel Pizza
  234032097, // Chuck's Roadhouse
];

const METERS_PER_DEG_LAT = 111320;

function localToLatLng(x, z, center) {
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);
  return {
    lat: center.lat - z / METERS_PER_DEG_LAT,
    lng: center.lng + x / metersPerDegLng,
  };
}

function latLngToLocal(lat, lng, center) {
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);
  return {
    x: (lng - center.lng) * metersPerDegLng,
    z: -(lat - center.lat) * METERS_PER_DEG_LAT,
  };
}

function centroid(points) {
  let x = 0;
  let z = 0;
  for (const [px, pz] of points) {
    x += px;
    z += pz;
  }
  return { x: x / points.length, z: z / points.length };
}

function angleDiffDeg(a, b) {
  let d = ((a - b + 540) % 360) - 180;
  return Math.abs(d);
}

async function queryImagesNear(lat, lng, radiusMeters = 75) {
  const dLat = radiusMeters / METERS_PER_DEG_LAT;
  const dLng = radiusMeters / (METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  const bbox = [
    (lng - dLng).toFixed(6),
    (lat - dLat).toFixed(6),
    (lng + dLng).toFixed(6),
    (lat + dLat).toFixed(6),
  ].join(',');

  const url =
    `https://graph.mapillary.com/images` +
    `?access_token=${encodeURIComponent(TOKEN)}` +
    `&fields=id,compass_angle,computed_compass_angle,geometry,computed_geometry,thumb_1024_url,thumb_2048_url,is_pano` +
    `&bbox=${bbox}` +
    `&limit=50`;

  const res = await fetch(url);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Mapillary API HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }
  const json = await res.json();
  return json.data || [];
}

async function main() {
  TOKEN = await loadToken();
  const raw = await fs.readFile(path.resolve('public/data/neighborhood.json'), 'utf8');
  const data = JSON.parse(raw);
  const center = data.meta.center;

  const outDir = path.resolve('public/facades');
  await fs.mkdir(outDir, { recursive: true });

  const manifest = {};

  for (const id of TARGET_IDS) {
    const b = data.buildings.find((item) => item.id === id);
    if (!b) {
      console.warn(`Building ${id} not found in neighborhood.json`);
      continue;
    }

    const c = centroid(b.points);
    const { lat, lng } = localToLatLng(c.x, c.z, center);
    console.log(`\nSearching Mapillary near ${b.name || id} (${lat.toFixed(5)}, ${lng.toFixed(5)})…`);

    const images = await queryImagesNear(lat, lng, 85);
    console.log(`  Found ${images.length} candidate street-level images`);
    if (!images.length) continue;

    // Score candidates: prefer non-pano images 15–55m away whose camera heading points toward the building
    let best = null;
    let bestScore = Infinity;

    for (const img of images) {
      const coords = img.computed_geometry?.coordinates || img.geometry?.coordinates;
      const thumb = img.thumb_1024_url || img.thumb_2048_url;
      if (!coords || !thumb) continue;

      const cam = latLngToLocal(coords[1], coords[0], center);
      const dx = c.x - cam.x;
      const dz = c.z - cam.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 8 || dist > 90) continue;

      // Bearing from camera to building (0° = North/-Z, 90° = East/+X)
      const bearing = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
      const heading = img.computed_compass_angle ?? img.compass_angle;
      const yawErr = heading != null ? angleDiffDeg(heading, bearing) : 60;

      // Prefer non-pano, close to 25–45m, and camera looking straight at the building
      const panoPenalty = img.is_pano ? 45 : 0;
      const distPenalty = Math.abs(dist - 32) * 0.9;
      const score = yawErr * 1.4 + distPenalty + panoPenalty;

      if (score < bestScore) {
        bestScore = score;
        best = { img, cam, dist, bearing, heading, yawErr, thumb };
      }
    }

    if (!best) {
      console.log(`  No usable image with geometry/thumbnail found.`);
      continue;
    }

    console.log(
      `  Best match: image ${best.img.id} (${best.dist.toFixed(1)}m away, yaw error ${best.yawErr.toFixed(1)}°, pano=${Boolean(best.img.is_pano)})`
    );

    const imgRes = await fetch(best.thumb);
    if (!imgRes.ok) {
      console.warn(`  Failed downloading thumbnail: HTTP ${imgRes.status}`);
      continue;
    }
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const fileName = `${id}.jpg`;
    await fs.writeFile(path.join(outDir, fileName), buf);

    manifest[String(id)] = {
      name: b.name || String(id),
      image: `/facades/${fileName}`,
      mapillaryId: best.img.id,
      cameraLocal: [+best.cam.x.toFixed(2), +best.cam.z.toFixed(2)],
      // Crop vertical band focusing on building facade (skips sky top ~28% and road bottom ~24%)
      crop: { uMin: 0.12, uMax: 0.88, vMin: 0.24, vMax: 0.72 },
    };
  }

  const manifestPath = path.join(outDir, 'manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\nSaved ${manifestPath} with ${Object.keys(manifest).length} facade(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
