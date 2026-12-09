# Techum

**Everything you need, a walk away.**

Techum helps families explore buildings near shuls, schools, groceries and
other community amenities. Choose which places count, set walking limits,
compare saved locations, or find nearby places to stay.

[Open Techum](https://techum.nosson.ai) ·
[NossonAI Founder’s Toolbox](https://nosson.ai/founder-tools/techum)

## What works

- Real Overture buildings, addresses, places and pedestrian street connections.
- Imported coverage for Brooklyn, Teaneck, Lakewood, Monsey and Passaic.
- Server-calculated nearest places and road-following routes; instant sliders.
- WebGL map from compact binary files: Brooklyn's 255,000 buildings pan, zoom
  and recolour at full frame rate.
- Address/place search, configurable walking paces, and editable place lists.
- Private anonymous server saves, local offline fallback, saved comparisons,
  expiring share links, and persisted place reports.
- Responsive desktop/mobile UI with bundled fonts and no external map host.

Buildings are **not property listings**. Residential use, entrances and routes
can be incomplete. Walking paces do not guarantee stroller accessibility.
Kosher defaults are name hints, not certification. No sourced eruv boundary
is available: eruv coverage stays **unknown**, never assumed inside.

## Run locally

Requires Node 22+, Python 3.11+, and internet access for the initial import.

```sh
python -m venv .venv
# Activate: .venv\Scripts\Activate.ps1 (Windows)
# Or: source .venv/bin/activate (macOS/Linux)
pip install -r requirements-dev.txt
npm ci
python -m scripts.import_overture --town teaneck-nj  # imports and packs
python -m uvicorn backend.app:app --port 8000
```

In another terminal, run `npm run dev` and open `http://localhost:5291`.
Use `--town all` to import all configured areas. The picker shows only published
datasets. Data is cached locally; refreshes are explicit, not automatic.

## Check and deploy

```sh
python -m scripts.check_quality
python -m pytest tests -q
npm run build
npx playwright test  # both local servers running; Chrome installed
python -m scripts.deploy --stack techum  # authenticated AWS credentials
```

Production uses CloudFront/S3, API Gateway/Lambda and DynamoDB. Development uses
SQLite. The standalone deployment is embedded in NossonAI’s toolbox. CI checks
the build, backend tests, this README’s 500-word limit, and a 1,000-line maximum
for every frontend/backend code file, script and test.

## Find your way around

- `src/components`: map, onboarding, search, details and comparison UI.
- `src/lib`, `src/state`: API calls, analysis, sharing and persistence.
- `backend`: validated API, shortest-path routing and storage adapters.
- `scripts`, `config`: reproducible imports, quality checks and deployment.
- `infra`: isolated AWS stack; no credentials are committed.
- [Architecture and limitations](docs/architecture.md)
- [API contract](docs/api.md), including anonymous-session privacy and expiration.
- [Setup, deployment, refresh and recovery](docs/deployment.md)

Code is [MIT licensed](LICENSE). Imported map data retains its
[separate source licenses and attribution](DATA_LICENSES.md).
