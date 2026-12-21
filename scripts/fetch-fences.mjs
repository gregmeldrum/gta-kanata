import fs from 'node:fs/promises';
import path from 'node:path';

const SERVICE_URL =
  'https://maps.ottawa.ca/arcgis/rest/services/TopographicMapping/MapServer/4/query';

const METERS_PER_DEG_LAT = 111320;

function project(lat, lng, center, metersPerDegLng) {
  return [
    +((lng - center.lng) * metersPerDegLng).toFixed(2),
    +(-(lat - center.lat) * METERS_PER_DEG_LAT).toFixed(2),
  ];
}

async function fetchPage(bbox, resultOffset = 0, pageSize = 1000) {
  const params = new URLSearchParams({
    f: 'json',
    geometry: `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outSR: '4326',
    outFields: 'OBJECTID',
    returnGeometry: 'true',
    resultOffset: String(resultOffset),
    resultRecordCount: String(pageSize),
  });

  const res = await fetch(`${SERVICE_URL}?${params.toString()}`);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Ottawa ArcGIS HTTP ${res.status}: ${txt.slice(0, 180)}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`ArcGIS error ${json.error.code}: ${json.error.message}`);
  }
  return json;
}

async function main() {
  const raw = await fs.readFile(path.resolve('public/data/neighborhood.json'), 'utf8');
  const data = JSON.parse(raw);
  const center = data.meta.center;
  const bbox = data.meta.bbox;
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);

  console.log('Querying City of Ottawa TopographicMapping / Urban Fences (Layer 4)…');
  const fences = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const page = await fetchPage(bbox, offset, pageSize);
    const features = page.features || [];
    for (const f of features) {
      const id = f.attributes?.OBJECTID ?? fences.length;
      const paths = f.geometry?.paths || [];
      for (const p of paths) {
        if (p.length < 2) continue;
        const pts = p.map(([lng, lat]) => project(lat, lng, center, metersPerDegLng));
        fences.push({ id, points: pts });
      }
    }
    console.log(`  Fetched ${features.length} features (total polylines: ${fences.length})`);
    if (!page.exceededTransferLimit || features.length === 0) break;
    offset += features.length;
  }

  const out = {
    source: 'City of Ottawa TopographicMapping - Urban Fences (Layer 4)',
    center,
    bbox,
    count: fences.length,
    fetchedAt: new Date().toISOString(),
    fences,
  };

  const outPath = path.resolve('public/data/fences.json');
  await fs.writeFile(outPath, JSON.stringify(out), 'utf8');
  console.log(`Saved ${outPath} with ${fences.length} surveyed fence polylines!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
