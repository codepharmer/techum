"""Build and deploy Techum to an isolated AWS stack. Never deletes published assets.

Requires an AWS CLI/SDK login and existing us-east-1 ACM certificate for a custom domain.
"""
import argparse
import gzip
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import sys
import time
import zipfile

import boto3
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parents[1]


def package_backend():
    # A new directory per build avoids stale dependency files; no destructive cleanup.
    target = ROOT / ".deploy" / f"package-{int(time.time())}"
    target.mkdir(parents=True)
    subprocess.run([sys.executable, "-m", "pip", "install", "-r", str(ROOT / "requirements.txt"),
                    "--target", str(target), "--platform", "manylinux2014_x86_64",
                    "--implementation", "cp", "--python-version", "3.12", "--only-binary=:all:", "--quiet"], check=True)
    archive = target.parent / f"api-{int(time.time())}.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        for folder, prefix in [(target, ""), (ROOT / "backend", "backend/")]:
            for path in folder.rglob("*"):
                if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
                    bundle.write(path, prefix + path.relative_to(folder).as_posix())
    return archive


def wait_for_stack(client, name):
    while True:
        stack = client.describe_stacks(StackName=name)["Stacks"][0]
        status = stack["StackStatus"]
        print(f"Stack: {status}", flush=True)
        if status in ("CREATE_COMPLETE", "UPDATE_COMPLETE"):
            return {o["OutputKey"]: o["OutputValue"] for o in stack["Outputs"]}
        if not status.endswith("IN_PROGRESS"):
            events = client.describe_stack_events(StackName=name)["StackEvents"]
            failures = [f"{e['LogicalResourceId']}: {e.get('ResourceStatusReason', '')}"
                        for e in events if e["ResourceStatus"].endswith("FAILED")]
            raise RuntimeError("Deployment failed: " + "; ".join(failures))
        time.sleep(15)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def published(s3, bucket, key, body):
    """Versioned dataset files never change, so skip uploads that are already there."""
    try:
        return s3.head_object(Bucket=bucket, Key=key).get("Metadata", {}).get("sha256") == digest(body)
    except ClientError:
        return False


def publish_data(s3, bucket):
    compiled = ROOT / "data" / "compiled"
    manifest = json.loads((compiled / "towns.json").read_text(encoding="utf-8"))
    # Upload only the current manifest's datasets, not unused intermediate imports.
    for town in manifest:
        if not town.get("mapUrl"):
            raise SystemExit(f"{town['id']} is not packed. Run: python -m scripts.pack_town --town {town['id']}")
        api_files = [town["graphFile"].removesuffix(".gz")]
        if town.get("searchFile"):
            api_files.append(town["searchFile"].removesuffix(".gz"))
        # The browser's files: binary map, places, addresses and precomputed walks.
        files = api_files + [town[key].rsplit("/", 1)[1] for key in ("mapUrl", "placesUrl", "homesUrl")]
        files += [name for kinds in town.get("walks", {}).values() for name in kinds.values()]
        for name in files:
            key = "data/" + name
            zipped = (compiled / (name + ".gz")).read_bytes()
            if published(s3, bucket, key, zipped):
                continue
            kind = "application/octet-stream" if name.endswith(".bin") else "application/json"
            if name in api_files:
                # The API reads the explicit .gz object. Its encoding is intentionally raw.
                s3.put_object(Bucket=bucket, Key=key + ".gz", Body=zipped,
                              ContentType="application/gzip", CacheControl="public,max-age=31536000,immutable")
            s3.put_object(Bucket=bucket, Key=key, Body=zipped, ContentType=kind, ContentEncoding="gzip",
                          CacheControl="public,max-age=31536000,immutable", Metadata={"sha256": digest(zipped)})
    # The manifest goes before the new page: old pages ignore its new fields, while a new page
    # needs them, so no visitor ever gets the new page with the old manifest.
    s3.put_object(Bucket=bucket, Key="data/towns.json", Body=(compiled / "towns.json").read_bytes(),
                  ContentType="application/json", CacheControl="no-cache,max-age=0,must-revalidate")


def publish_ui(s3, bucket):
    for path in sorted((ROOT / "dist").rglob("*"), key=lambda p: p.suffix == ".html"):
        if not path.is_file():
            continue
        key = path.relative_to(ROOT / "dist").as_posix()
        if key.startswith(("data/", "api/")):
            continue
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if path.suffix == ".js":
            content_type = "application/javascript"
        cache = "public,max-age=31536000,immutable" if key.startswith("assets/") else "no-cache,max-age=0,must-revalidate"
        s3.put_object(Bucket=bucket, Key=key, Body=path.read_bytes(), ContentType=content_type, CacheControl=cache)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stack", default="techum")
    parser.add_argument("--region", default="us-east-1")
    parser.add_argument("--domain", default="")
    parser.add_argument("--certificate", default="")
    parser.add_argument("--hosted-zone", default="")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--publish-only", action="store_true", help="Upload built UI/data without updating infrastructure")
    mode.add_argument("--ui-only", action="store_true", help="Publish the built UI using the existing API and town data")
    args = parser.parse_args()
    assets_only = args.publish_only or args.ui_only
    if not (ROOT / "dist/index.html").is_file():
        parser.error("Run npm run build before deployment")
    if args.domain and not (args.certificate and args.hosted_zone) and not assets_only:
        parser.error("A custom domain requires --certificate and --hosted-zone")
    session = boto3.Session(region_name=args.region)
    account = session.client("sts").get_caller_identity()["Account"]
    s3, cf = session.client("s3"), session.client("cloudformation")
    if assets_only:
        outputs = wait_for_stack(cf, args.stack)
    else:
        archive = package_backend()
        artifact_bucket = f"{args.stack}-artifacts-{account}-{args.region}"
        try:
            s3.head_bucket(Bucket=artifact_bucket)
        except ClientError as e:
            if e.response["Error"]["Code"] not in ("404", "NoSuchBucket"):
                raise
            options = {} if args.region == "us-east-1" else {"CreateBucketConfiguration": {"LocationConstraint": args.region}}
            s3.create_bucket(Bucket=artifact_bucket, **options)
            s3.put_public_access_block(Bucket=artifact_bucket, PublicAccessBlockConfiguration={
                "BlockPublicAcls": True, "IgnorePublicAcls": True, "BlockPublicPolicy": True, "RestrictPublicBuckets": True})
        code_key = "api/" + hashlib.sha256(archive.read_bytes()).hexdigest() + ".zip"
        s3.upload_file(str(archive), artifact_bucket, code_key)
        parameters = dict(CodeBucket=artifact_bucket, CodeKey=code_key, DomainName=args.domain,
                          CertificateArn=args.certificate, HostedZoneId=args.hosted_zone)
        kwargs = dict(StackName=args.stack, TemplateBody=(ROOT / "infra/stack.yaml").read_text(),
                      Parameters=[{"ParameterKey": k, "ParameterValue": v} for k, v in parameters.items()],
                      Capabilities=["CAPABILITY_IAM"])
        try:
            cf.describe_stacks(StackName=args.stack)
        except ClientError as e:
            if "does not exist" not in str(e):
                raise
            cf.create_stack(**kwargs)
        else:
            try:
                cf.update_stack(**kwargs)
            except ClientError as e:
                if "No updates" not in str(e):
                    raise
        outputs = wait_for_stack(cf, args.stack)
    paths = ["/", "/index.html"]
    if not args.ui_only:
        publish_data(s3, outputs["Bucket"])
        paths.append("/data/towns.json")
    publish_ui(s3, outputs["Bucket"])
    cloudfront = session.client("cloudfront")
    invalidation = cloudfront.create_invalidation(DistributionId=outputs["DistributionId"],
        InvalidationBatch={"Paths": {"Quantity": len(paths), "Items": paths}, "CallerReference": str(time.time())})
    print("Assets published; waiting for cache invalidation", flush=True)
    cloudfront.get_waiter("invalidation_completed").wait(DistributionId=outputs["DistributionId"], Id=invalidation["Invalidation"]["Id"])
    (ROOT / ".deploy").mkdir(exist_ok=True)
    (ROOT / ".deploy/outputs.json").write_text(json.dumps(outputs, indent=2))
    print(json.dumps(outputs, indent=2), flush=True)


if __name__ == "__main__":
    main()
