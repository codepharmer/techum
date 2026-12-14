import sys
from unittest.mock import Mock

from scripts import check_quality, deploy


def test_archive_quality_check_includes_source_but_skips_generated_files(tmp_path, monkeypatch):
    monkeypatch.setattr(check_quality, "ROOT", tmp_path)
    (tmp_path / "README.md").write_text("Techum")
    for name in ("src/data/city.ts", "data/output.js", "node_modules/test.js", "dist/bundle.js"):
        path = tmp_path / name
        path.parent.mkdir(parents=True)
        path.write_text("line\n" * (1 if name.startswith("src/") else 1001))
    assert "src/data/city.ts" in {p.replace("\\", "/") for p in check_quality.source_files()}
    check_quality.main()


def test_ui_only_preserves_existing_stack_and_data(tmp_path, monkeypatch):
    monkeypatch.setattr(deploy, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["deploy", "--ui-only"])
    for name in ("index.html", "assets/app.js", "data/towns.json", "api/test"):
        path = tmp_path / "dist" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("test")
    clients = {name: Mock() for name in ("s3", "cloudfront", "cloudformation", "sts")}
    session = Mock()
    session.client.side_effect = clients.__getitem__
    monkeypatch.setattr(deploy.boto3, "Session", lambda **kwargs: session)
    clients["sts"].get_caller_identity.return_value = {"Account": "example"}
    clients["cloudformation"].describe_stacks.return_value = {"Stacks": [{
        "StackStatus": "UPDATE_COMPLETE",
        "Outputs": [{"OutputKey": "Bucket", "OutputValue": "site"},
                    {"OutputKey": "DistributionId", "OutputValue": "distribution"}],
    }]}
    cf = clients["cloudfront"]
    cf.create_invalidation.return_value = {"Invalidation": {"Id": "invalidation"}}
    deploy.main()
    clients["cloudformation"].update_stack.assert_not_called()
    assert [call.kwargs["Key"] for call in clients["s3"].put_object.call_args_list] == [
        "assets/app.js", "index.html",
    ]
    assert cf.create_invalidation.call_args.kwargs["InvalidationBatch"]["Paths"]["Items"] == ["/", "/index.html"]
