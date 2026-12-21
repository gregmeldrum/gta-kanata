import fs from 'node:fs/promises';
import path from 'node:path';

const SERVICE_URL =
  'https://maps.ottawa.ca/arcgis/rest/services/WaterInfrastructure/MapServer/4/query';

const METERS_PER_DEG_LAT = 111320;

function project(lat, lng, center, metersPerDegLng) {
  return [
    +((lng - center.lng) * metersPerDegLng).toFixed(2),
    +(-(lat - center.lat) * METERS_PER_DEG_LAT).toFixed(2),
  ];
}

async function main() {
  const raw = await fs.readFile(path.resolve('public/data/neighborhood.json'), 'utf8');
  const data = JSON.parse(raw);
  const center = data.meta.center;
  const bbox = data.meta.bbox;
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180);

  console.log('Querying City of Ottawa WaterInfrastructure / Hydrants (Layer 4)…');
  const hydrants = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const params = new URLSearchParams({
      f: 'json',
      geometry: `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outSR: '4326',
      outFields: 'OBJECTID',
      returnGeometry: 'true',
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
    });

    const res = await fetch(`${SERVICE_URL}?${params.toString()}`);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Ottawa ArcGIS HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const page = await res.json();
    if (page.error) throw new Error(`ArcGIS error ${page.error.code}: ${page.error.message}`);

    const features = page.features || [];
    for (const f of features) {
      const g = f.geometry;
      if (!g || typeof g.x !== 'number' || typeof g.y !== 'number') continue;
      const [x, z] = project(g.y, g.x, center, metersPerDegLng);
      hydrants.push({ id: f.attributes?.OBJECTID ?? hydrants.length, x, z });
    }
    console.log(`  Fetched ${features.length} hydrants (total: ${hydrants.length})`);
    if (!page.exceededTransferLimit || features.length === 0) break;
    offset += features.length;
  }

  const out = {
    source: 'City of Ottawa WaterInfrastructure - Hydrants (Layer 4)',
    center,
    bbox,
    count: hydrants.length,
    fetchedAt: new Date().toISOString(),
    hydrants,
  };

  const outPath = path.resolve('public/data/hydrants.json');
  await fs.writeFile(outPath, JSON.stringify(out), 'utf8');
  console.log(`Saved ${outPath} with ${hydrants.length} surveyed fire hydrants!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
