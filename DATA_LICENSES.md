# Map data

The MIT license covers this repository's application code. It does **not**
relicense imported map data. Preserve source attribution when redistributing
datasets or rendered maps.

- © [Overture Maps Foundation](https://overturemaps.org/).
- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Overture transportation and buildings include data governed by the
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
- Other themes and upstream sources have their own terms. See the full
  [Overture attribution and licensing table](https://docs.overturemaps.org/attribution/).

The importer retains the unmodified source records (including provenance) in
local Parquet caches. The compiled derivative database is available from
`https://techum.nosson.ai/data/towns.json`: each entry names its downloadable
map file and walking graph. Both are public; the deployment also publishes raw
gzip copies. The manifest records the source release, import time and coverage
bounding box. These data files are separate from the MIT code and remain
subject to their source licenses, including ODbL obligations where applicable.

No eruv boundaries or kosher-certification records are included. Categories
and name-based defaults are search aids, not certification or religious guidance.

Brooklyn's coverage boundary comes from the NYC Department of City Planning
[Borough Boundaries dataset](https://data.cityofnewyork.us/City-Government/Borough-Boundaries/gthc-hcne),
retrieved December 9, 2026. Its original GeoJSON feature is preserved in
`config/boundaries/brooklyn.geojson`; NYC Open Data's source terms apply.
