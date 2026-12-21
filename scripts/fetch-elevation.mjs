import fs from 'node:fs/promises';
import path from 'node:path';

const METERS_PER_DEG_LAT = 111320;
const GRID_SIZE = 41; // 41x41 = 1,681 samples (~49m spacing across 1.96km x 1.96km)
const HALF_SIZE_M = 980;

async function fetchOpenElevation(locations) {
  console.log(`Requesting ${locations.length} points from Open-Elevation API…`);
  const res = await fetch('https://api.open-elevation.com/api/v1/lookup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ locations }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Open-Elevation HTTP ${res.status}: ${txt.slice(0, 180)}`);
  }
  const json = await res.json();
  if (!Array.isArray(json.results) || json.results.length !== locations.length) {
    throw new Error('Unexpected Open-Elevation response');
  }
  return json.results.map((r) => +r.elevation.toFixed(2));
}

async function fetchOpenTopoData(locations) {
  console.log(`Falling back to OpenTopoData (SRTM 30m) in batches…`);
  const heights = [];
  const batchSize = 100;
  for (let i = 0; i < locations.length; i += batchSize) {
    const batch = locations.slice(i, i + batchSize);
    const locsParam = batch.map((p) => `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`).join('|');
    const url = `https://api.opentopodata.org/v1/srtm30m?locations=${locsParam}`;
    const res = await fetch(url);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OpenTopoData HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const json = await res.json();
    for (const r of json.results || []) {
      heights.push(+(r.elevation ?? 0).toFixed(2));
    }
    if (i + batchSize < locations.length) {
      await new Promise((r) => setTimeout(r, 1100));
    }
  }
  return heights;
}

async function main() {
  const raw = await fs.readFile(path.resolve('public/data/neighborhood.json'), 'utf8');
  const data = JSON.parse(raw);
  const center = data.meta.center;
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);

  const locations = [];
  for (let row = 0; row < GRID_SIZE; row++) {
    const z = -HALF_SIZE_M + (row / (GRID_SIZE - 1)) * (HALF_SIZE_M * 2);
    const lat = center.lat - z / METERS_PER_DEG_LAT;
    for (let col = 0; col < GRID_SIZE; col++) {
      const x = -HALF_SIZE_M + (col / (GRID_SIZE - 1)) * (HALF_SIZE_M * 2);
      const lng = center.lng + x / metersPerDegLng;
      locations.push({ latitude: +lat.toFixed(6), longitude: +lng.toFixed(6) });
    }
  }

  let heights;
  let source;
  try {
    heights = await fetchOpenElevation(locations);
    source = 'Open-Elevation API (SRTM)';
  } catch (err) {
    console.warn(`Open-Elevation failed (${err.message}); trying OpenTopoData…`);
    heights = await fetchOpenTopoData(locations);
    source = 'OpenTopoData (SRTM 30m)';
  }

  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (const h of heights) {
    if (h < minElevation) minElevation = h;
    if (h > maxElevation) maxElevation = h;
  }

  const out = {
    source,
    center,
    gridSize: GRID_SIZE,
    halfSizeMeters: HALF_SIZE_M,
    minElevation: +minElevation.toFixed(2),
    maxElevation: +maxElevation.toFixed(2),
    reliefMeters: +(maxElevation - minElevation).toFixed(2),
    fetchedAt: new Date().toISOString(),
    heights,
  };

  const outPath = path.resolve('public/data/elevation.json');
  await fs.writeFile(outPath, JSON.stringify(out), 'utf8');
  console.log(
    `Saved ${outPath}\nSource: ${source}\nElevation range: ${out.minElevation}m – ${out.maxElevation}m (${out.reliefMeters}m relief)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
