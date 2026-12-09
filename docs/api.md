# API

Interactive schema: `/api/docs`; machine schema: `/api/openapi.json`.
All calls use JSON. Private operations require `Authorization: Bearer TOKEN`.
The frontend calls the same origin, so it does not require permissive CORS.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Readiness and imported-town count |
| GET | `/api/towns` | Published coverage and versioned map URLs |
| GET | `/api/towns/{id}/search?q=...` | Up to ten place/building matches |
| POST | `/api/towns/{id}/analysis` | Nearest counted places for every origin |
| GET | `/api/towns/{id}/route` | Road-following route between stable origin keys |
| GET | `/api/towns/{id}/routes` | Up to 20 routes from one origin, from one search |
| POST | `/api/sessions` | Create an anonymous private session |
| GET, PUT | `/api/state/{id}` | Private town preferences and saved locations |
| POST | `/api/shares` | Store an immutable public snapshot |
| GET | `/api/shares/{id}` | Read an unexpired public snapshot |
| POST | `/api/reports` | Persist a place report for private review |

Analysis body:

```json
{"version":"0123456789ab","groups":{"shul":["OVERTURE_PLACE_ID"]}}
```

The version must match the town manifest. Each response group contains
`meters` and `places` arrays. Array positions match home indices, followed by
places in the map dataset's order. A `places` value indexes the places array;
`-1` means unreachable or no counted destination. Unreachable distance is also
`-1`, never zero. Sliders compare exact metres against pace × minutes.
For towns with more than 50,000 homes, request one group at a time to bound
response size. Each group accepts up to 20,000 place IDs; analysis requests
are limited to 2 MB. Other writes remain limited to 160 KB.

Route query parameters: `source=h:BUILDING_ID`, `target=p:PLACE_ID`, and
`version=DATASET_VERSION`. Response: `meters`, `points` (projected metre pairs),
and `accessMeters` (estimated off-road access included in total distance).
`/routes` takes `targets` as comma-separated keys and returns `{"routes": [...]}`
in the same order, with `null` where no connected route exists.

The browser reads default results from static files listed in the manifest's
`walks` field instead of calling `/analysis`. Each `.walk-*.bin` file holds a
16-byte header (magic, origin count, place count, index width), uint16 metres
(65535 = unreachable), then the nearest place index per origin.

Saved state contains `version`, `saved` (up to 100 stable origin keys), and
`search`. Start at version zero, then use the returned version on the next
write. A 409 means another writer changed the record; reload rather than
overwriting. A search contains town ID, mode, pace, needs, counted overrides,
and an optional stable selection. See `backend/models.py` for exact bounds.
Counted overrides use place IDs, or `cat:food`-style category defaults for
bulk selections. An individual place override takes precedence.

Errors: 401 invalid/expired session; 404 missing town, route or share; 409 stale
dataset/state; 413 oversized request; 422 invalid input; 429 write limit.
Errors use a `detail` field. Production API Gateway throttles overall traffic;
shared storage also limits mutations. Neither private state nor reports are
cached by CloudFront. No secrets belong in client code or public Git history.
