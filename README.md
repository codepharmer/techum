# Techum

**Techum helps Jewish families find blocks where a synagogue (shul), school,
kosher grocery and park are all within their own walking limits.**

[Open Techum](https://techum.nosson.ai) ·
[NossonAI Founder’s Toolbox](https://nosson.ai/founder-tools/techum)

## Why this problem

For families who walk on Shabbos, a ten-minute walk to shul can decide where
to live or stay. A highway can put the nearest shul out of reach. I chose to
start with the places a family actually uses and work backwards to the blocks
that fit, so they can compare a whole neighborhood before touring homes.

## Try it in Teaneck

Choose **Find a home**, then **Teaneck, NJ** and **Show me the map**.
Select **Show me** to zoom to a cluster of matches. Search for
**39 Van Buskirk Road** and choose the building to see four walks.
Switch to **With kids** to see which walks now exceed the limits.
Select the shul count to choose specific synagogues. Save two buildings
and open **Saved** to compare them. On a phone, expand the bottom panel
for filters.

## Trade-offs and cuts

- Overture building footprints, addresses, places and road segments power
  five areas. Precomputing common walks keeps sliders fast even across
  Brooklyn’s 255,388 buildings. Custom lists need a server request.
  Adding towns or refreshing coverage requires another import.
- Street routes estimate access from each building. Entrances, sidewalks
  and stroller access remain unverified. Changing pace changes speed only.
- I left out listings, prices and booking. Building use and availability
  are unverified. Name matching suggests kosher stores and day schools.
  Users can edit the list. Verify certification independently. Eruv coverage
  stays unknown without a reliable boundary.

## Run locally

Use Node 22+, Python 3.11+ and a WebGL 2 browser. The initial import needs
internet access. Generated datasets stay out of the repository.

```sh
python -m venv .venv
# Activate: .venv\Scripts\Activate.ps1 (Windows)
# Or: source .venv/bin/activate (macOS/Linux)
pip install -r requirements-dev.txt
npm ci
python -m scripts.import_overture --town teaneck-nj --release 2026-11-18.0
python -m uvicorn backend.app:app --port 8000
```

In another terminal, run `npm run dev` and open `http://localhost:5291`.
Omit `--release` for the latest data. Use `--town all` for the full browser
suite, which also visits Brooklyn, Monsey and Lakewood.

## Check and deploy

```sh
python -m scripts.check_quality
python -m pytest tests -q
npm run build
npx playwright test tests/browser/walks.spec.ts  # Chrome and both servers
```

Production uses CloudFront/S3, API Gateway/Lambda and DynamoDB. Development
uses SQLite. See the [Overture importer](scripts/import_overture.py),
[architecture](docs/architecture.md), [API and privacy](docs/api.md) and
[deployment guide](docs/deployment.md).

Code is [MIT licensed](LICENSE). Imported map data retains its
[separate source licenses and attribution](DATA_LICENSES.md).
