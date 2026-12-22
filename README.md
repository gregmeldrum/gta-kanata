# Bridlewood • Kanata 3D Map (`gta-kanata`)

**[Live Demo → https://gregmeldrum.github.io/gta-kanata/](https://gregmeldrum.github.io/gta-kanata/)**

An interactive, GTA-style stylized 3D neighborhood map covering **~3.03 km²** (`1.74 km × 1.74 km`) of **Bridlewood in Kanata (Ottawa, ON)**, built with **Three.js + Vite** and **100% open geospatial data** — no photogrammetry and no backend required.

## What's Inside
- **3,839 extruded buildings** (including multipolygon courtyard buildings like Venvi Stonehaven), varied pitched/hipped suburban roofs, procedural brick/siding facades with dusk window glow, and custom hero-building facade projection (e.g. Chuck's Roadhouse).
- **813 roads, sidewalks, park trails & zebra crosswalks** — with curb-side sidewalks deduplicated against separately mapped boulevard sidewalks.
- **5,602 real, surveyed backyard fences** from the City of Ottawa's `TopographicMapping` ArcGIS service (rendered in a cedar & off-white PVC mix with connected-run consistency).
- **Real 3D elevation terrain** (~29m smoothed relief from SRTM 30m DEM) with roads, driveways, parking lots, buildings (with foundation skirts), fences, trees, cars, and pedestrians draped smoothly onto the hills.
- **29 paved parking lots** with orientation-aligned painted stall lines, **21 real sports fields & courts** (mowed soccer pitches with goals, clay baseball diamonds with backstops, basketball courts with hoops, Bridlewood Skateboard Park), and **16 playgrounds**.
- **8,500+ instanced trees** (OSM-mapped trees, dense woodlots, and residential front/backyard trees — automatically cleared from roads, walking paths, sports fields, parking lots, and the Hydro One power easement).
- **Hydro One high-voltage corridor** (`115kV / 230kV / 500kV`) with galvanized steel lattice towers and sagging catenary cables.
- **Living neighborhood:** Moving right-hand traffic, parked cars on driveways & lots, ~200+ animated walking pedestrians, 142 octagonal STOP signs, 275 real surveyed yellow-and-blue City of Ottawa fire hydrants, cycling Ontario traffic lights, streetlights with warm Dusk ground glow pools, hover tooltips + clickable `Labels` pins, and **Snow Mode** (with festive Christmas lights on 1 in 5 houses during **Dusk + Snow**).

## Controls
- **Orbit / Zoom / Pan:** Left-drag to orbit · Scroll to zoom · Right-drag to pan
- **Keyboard:** `WASD` or Arrow keys to pan (hold `Shift` to move faster)
- **Camera Presets:** `Overview` · `Chase` (follows a cruising car) · `Street` · `Plaza` (Chuck's Roadhouse)
- **Lighting & Weather:** `Day` · `Golden` · `Dusk` · `Snow` (combine `Dusk` + `Snow` for Christmas lights!) · `Labels` (toggle floating landmark pins & click any pin to fly there)

---

## How It Works (Architecture & Open-Data Pipeline)

The core idea is **clean geometry + stylized atmosphere beats raw photogrammetry**. All data is fetched once into static JSON files under `public/data/`, normalized to a local metric Cartesian grid centered at `(0, 0)` with **Y-up** (`45.28915° N, -75.85438° W`), and rendered client-side in **~60 WebGL draw calls** using geometry merging (`mergeGeometries`) and `InstancedMesh`:

| Layer | Data Source | Script / Module |
| --- | --- | --- |
| Buildings, roads, sidewalks, parking, parks, pitches, playgrounds, trees, hydro lines, signals, stop signs | OpenStreetMap (Overpass API) | `scripts/fetch-osm.mjs` |
| 3D terrain elevation grid (41×41) | SRTM 30m (Open-Elevation / OpenTopoData) | `scripts/fetch-elevation.mjs`, `src/world/terrain.js` |
| Real surveyed backyard fences | City of Ottawa ArcGIS (`TopographicMapping/MapServer/4`) | `scripts/fetch-fences.mjs`, `src/world/fences.js` |
| Hero building reference photos | Mapillary Graph API v4 + orthographic rectification | `scripts/fetch-mapillary.mjs`, `public/facades/manifest.json` |

### Project Structure
```text
scripts/
  fetch-osm.mjs          # Pulls OSM Overpass data & projects lat/lng -> local meters
  fetch-elevation.mjs    # Pulls 41x41 SRTM elevation grid
  fetch-fences.mjs       # Pulls City of Ottawa surveyed Urban Fences
  fetch-mapillary.mjs    # Optional: fetches street-level reference photos (uses token.txt)
public/
  data/                  # Pre-fetched static JSON (neighborhood, elevation, fences)
  facades/               # Optional custom hero-building textures + manifest.json
src/
  main.js                # Three.js scene, lighting presets, camera controls, dynamic shadows
  world/
    terrain.js           # Bilinear elevation sampler & seamless core+skirt terrain mesh
    buildings.js         # Custom outward-normal extrusion, pitched/courtyard roofs, hero facades
    roads.js             # Layered roads, curbs, boulevard sidewalks & zebra crosswalks
    driveways.js         # Corner-lot-aware driveways, garage doors, front porches & walkways
    parksWater.js        # Subdivided terrain-hugging parks, woods & aligned parking lots
    sportsAndPools.js    # Soccer/baseball/basketball/skatepark, 16 playgrounds & pools
    fences.js            # Connected-run cedar & off-white PVC surveyed fences
    trees.js             # Instanced conifers & deciduous trees with corridor/field exclusions
    powerLines.js        # Merged steel lattice Hydro One towers & catenary wires
    streetProps.js       # Instanced streetlights (with Dusk pools) & parked cars
    intersectionsAndPeds.js # Cycling traffic lights, 142 STOP signs & animated pedestrians
    traffic.js           # Moving right-hand traffic along OSM roads
    textures.js          # Procedural CanvasTexture generators
    mergeHelper.js       # Safe BufferGeometry normalization & merging
```

---

## Local Development

```bash
npm install
npm run dev
```

### Re-fetching Data (or Adapting to Another Neighborhood)
Change `CENTER` and `HALF_SIZE_M` in `scripts/fetch-osm.mjs` (and `HALF_SIZE_M` in `scripts/fetch-elevation.mjs`), then run:

```bash
npm run fetch-data
npm run fetch-elevation
npm run fetch-fences     # Ottawa-specific; skip or disable outside Ottawa
```

*(Optional)* For Mapillary street-level reference photos, place a free [Mapillary Client Token](https://www.mapillary.com/dashboard/developers) in `token.txt` (gitignored) or `MAPILLARY_TOKEN` env var and run:

```bash
npm run fetch-mapillary
```

---

## Deploying to GitHub Pages
This repo includes `.github/workflows/deploy.yml` and relative asset paths (`base: './'`). To publish:
1. Push this repo to GitHub (`main` branch).
2. In your GitHub repo, go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. The workflow builds `dist/` automatically and publishes your live map at `https://<your-username>.github.io/<repo-name>/`.

---

## Data Attribution
- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL).
- Surveyed fence data from [City of Ottawa Open Data / TopographicMapping](https://maps.ottawa.ca/arcgis/rest/services/TopographicMapping/MapServer) (Open Government Licence – City of Ottawa).
- Elevation data via [SRTM 30m / OpenTopoData](https://www.opentopodata.org/).
- Street-level reference imagery via [Mapillary](https://www.mapillary.com/) (CC-BY-SA).
