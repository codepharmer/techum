# Architecture

Techum has three independent parts: a React interface, a FastAPI service, and
an offline Overture importer. Source files are kept under 1,000 lines by CI.

## Data flow

1. `config/towns.json` defines the displayed area. `scripts/import_overture.py`
   downloads four Overture themes from the current STAC release: buildings,
   places, addresses and transportation segments. Downloads are cached by
   release and bounding box; partial downloads cannot become completed caches.
2. `geo.py` projects each town to local metre coordinates and classifies places.
   `compile_town.py` matches address points inside building polygons. Missing
   addresses remain explicitly unnamed. Known nonresidential building classes
   are excluded; buildings with unknown use remain labeled as unverified.
3. `build_graph.py` connects roads only using Overture connector IDs. A geometric
   crossing alone cannot connect a bridge to a road underneath. Building and
   place access is estimated by projecting onto a nearby permitted road edge.
   The edge is split at that point. Access beyond 100 metres is unreachable.
4. Versioned graph and search files are written alongside a town manifest.
   `pack_town.py` then writes what the browser loads: a binary map (homes and
   streets as int16 decimetre steps), a places file, building IDs and addresses,
   and precomputed walks for each category's default and full place lists.
   S3/CloudFront serves them; Lambda caches graphs from S3. The browser never
   downloads all-pairs distance matrices.
5. A Web Worker downloads, decodes and triangulates the map, then WebGL 2 draws
   every building and street. Each home's colour is one byte in a texture, so a
   slider step uploads one byte per home and panning only changes two numbers.
   Pins, street names and routes stay in a light SVG layer capped near 250 pins.
   Addresses load after the map appears.
6. Default lists use the precomputed walks. Edited lists call `/analysis`: one
   multi-source Dijkstra search per counted place set, returning nearest-place
   indices and distances for every origin. Large towns send one group per
   request, in parallel. The map waits for every required distance before
   coloring matches. When an edited list loads or a retry succeeds, the
   selected building gets fresh walk lines from one `/routes` search.

## Persistence

SQLite is the default development store; DynamoDB is the production store.
Both implement the same small interface in `backend/storage.py`.

An anonymous 256-bit bearer token is stored in this browser. The server stores
only its SHA-256 hash. This is a private browser session, not an account or
cross-device login. Tokens and saved state expire after a year. Browser
localStorage preserves preferences during network failures; the UI reports
failed sync. Optimistic versions reject simultaneous writes from other tabs.
Saved building keys use source IDs, not unstable array positions.

Share links contain random public IDs and immutable search snapshots. They
expire after 90 days; anyone with a link can read its filters and selection.
Reports are private records, pending review, and expire after a year. They do
not silently alter public map data. Operators review reports through the AWS
table or local SQLite database; no unauthenticated report-list endpoint exists.

## Coverage and limitations

The picker lists only imported areas. Brooklyn buildings are restricted to
NYC's published borough boundary; other towns use their configured rectangles.
A routing buffer allows walks to leave and re-enter the displayed area.
Brooklyn places include destinations within two kilometres of its boundary.
Counts include nearby places in that buffer. Searches match building addresses and places; there is no
global address geocoder, property inventory, pricing or booking integration.

Routes are walking estimates, not certified accessible paths. Conditional or
private pedestrian restrictions are conservatively excluded. The model does
not implement turn restrictions, time-dependent openings, sidewalks, barriers
inside properties, stroller accessibility or verified building entrances.
The three walking paces adjust speed only. Overture can omit or misclassify
places. Kosher and school defaults use conservative name hints and are editable.

There is no sourced eruv boundary. The app hides this filter where coverage is
unknown and skips it if present in an older saved search. A match makes no
claim about eruv coverage. Operators import and publish new datasets manually.

## Module guide

| Area | Entry points |
|---|---|
| Initial load, town changes | `src/components/Bootstrap.tsx`, `src/data/city.ts`, `src/workers/mapWorker.ts` |
| Map drawing | `src/lib/mapGl.ts` (WebGL), `src/components/MapLayers.tsx` (pins, names) |
| Map, search, details | `src/components/MapView.tsx`, `TopBar.tsx`, `DetailCard.tsx` |
| Distance comparisons | `src/lib/analysis.tsx`, `walk.ts` |
| State and sharing | `src/state/store.ts`, `src/lib/sync.ts`, `sharing.ts` |
| API, validation | `backend/app.py`, `models.py` |
| Graph and storage | `backend/routing.py`, `datasets.py`, `storage.py` |
| Browser files | `scripts/pack_town.py` |
| Infrastructure | `infra/stack.yaml`, `scripts/deploy.py` |
