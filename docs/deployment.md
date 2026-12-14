# Deployment and maintenance

Techum deploys independently from NossonAI. Its public code contains no main-site
secrets. The NossonAI repository supplies a toolbox card and an iframe page at
`/founder-tools/techum`; users can also open `https://techum.nosson.ai` directly.

## Local setup

Use Python 3.11+ and Node 22+. Create `.venv`, activate it, install
`requirements-dev.txt`, then run `npm ci`. On Windows activate with
`.venv\Scripts\Activate.ps1`; on Unix use `source .venv/bin/activate`.

```sh
python -m scripts.import_overture --town all   # also packs the browser files
python -m uvicorn backend.app:app --port 8000
# In a second terminal:
npm run dev
```

Open the URL Vite prints on port 5291. Vite proxies `/api` and `/data` to port 8000.
`TECHUM_DATA_DIR` changes where the API reads compiled datasets. The importer
and deploy script always use `data/compiled`. `TECHUM_DB` overrides
the development SQLite file. No paid map key is needed. Importing areas reads
public cloud data and needs network access, disk space and time.

## AWS release

Log in with your own AWS SDK/CLI credentials. Build and import first. Imports
made before packing existed need `python -m scripts.pack_town --town all`; the
deploy stops if a town is not packed. Then:

```sh
npm run build
python -m scripts.deploy --stack techum
```

This provisions a private S3 bucket with CloudFront origin access, a Python
Lambda behind API Gateway, and DynamoDB with encryption, TTL and point-in-time
recovery. IAM grants the API access only to its dataset prefix and state table.
API concurrency and gateway throttling bound workload; AWS usage is billable.
Stack outputs are saved locally in ignored `.deploy/outputs.json`.

For a custom hostname, add `--domain`, `--certificate` (an issued ACM certificate
in us-east-1), and `--hosted-zone` (the Route 53 zone ID). The script provisions
the DNS alias. These values are configuration, not credentials. The default
CloudFront hostname also works without a domain.

For a frontend change on an existing stack, run `npm run build` followed by
`python -m scripts.deploy --stack techum --ui-only`. This keeps the current
API, infrastructure, datasets and town manifest. Use it only when the UI
supports the deployed API and data formats.

`--publish-only` uploads already-built assets and datasets without changing
infrastructure. It replaces the live town list with the entire local manifest.
Check that all intended towns are present before running it or a full deploy.
Dataset files already in S3 with the same checksum are skipped.
For a local production check, `npx vite preview` proxies to the API like `dev`. Map filenames include a content version. Hashed JS/CSS and map
files are immutable; HTML and the manifest revalidate. Existing files are
retained for active tabs. The manifest is published after its dependencies.
Dataset version mismatches return 409 and require a page reload.

## Refresh, review and recovery

Add coverage in `config/towns.json`; run `import_overture --town ID`. Pin a
release with `--release YYYY-MM-DD.N` when reproducing an import. Inspect counts,
categories and representative routes before publishing. Keep data licensing
and attribution; see `DATA_LICENSES.md`. Old releases can disappear upstream.

Review reports through the DynamoDB console (keys start `report:`), or read the
local SQLite `items` table. Verify the reported place against reliable sources
before changing the importer or source data. Reports never auto-publish.

To roll back, deploy a previous Git commit and republish the earlier local
manifest/datasets; S3 versioning retains previous objects. DynamoDB and the site
bucket use retention policies, so deleting the stack does not erase user data.
Inspect Lambda logs in CloudWatch; log retention is 14 days. Do not log bearer
tokens or private request bodies. CI builds and tests on pushes, but does not
hold deployment credentials or deploy automatically.

## Checks

Run `python -m scripts.check_quality`, `python -m pytest tests -q`, and
`npm run build`. With both local servers running, use `npx playwright test`.
Set `TECHUM_URL` to smoke-test a deployed site.
On an Android emulator, `maestro --device <serial> test tests/maestro/android-smoke.yaml
-e TECHUM_URL=<site>` walks the main flows in Chrome, and `tests/maestro/measure-android.mjs`
reports frame times for panning, zooming and sliders using real touch input. Browser tests use Chrome and
create anonymous test sessions, saves and expiring shares; they do not submit
live place reports. The API unit suite uses isolated temporary databases.
