"""BASE-001 导演修订契约与隔离存储的集成测试。"""

import hashlib
import math
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from lib.director import contracts as contracts_module
from lib.director.contracts import Command, DirectorError, canonical_json, digest_value
from lib.director.store import DIRECTOR_FIELD, commit_section, read_section
from lib.project import project_store as project_store_module
from lib.project.project_manager import ProjectManager
from lib.project.project_schema import CURRENT_PROJECT_SCHEMA_VERSION


def _seed_project(pm: ProjectManager, name: str, extra: dict[str, Any] | None = None) -> None:
    pm.create_project(name)
    data: dict[str, Any] = {
        "name": name,
        "schema_version": CURRENT_PROJECT_SCHEMA_VERSION,
        "episodes": [],
        "metadata": {"created_at": "2025-01-01", "updated_at": "2025-01-01"},
    }
    if extra:
        data.update(extra)
    pm.save_project(name, data)


def _command(
    request_id: str,
    revision: int,
    payload: dict[str, Any],
    *,
    action: str = "apply",
    episode: int | None = 1,
    basis: dict[str, str] | None = None,
) -> dict[str, Any]:
    return {
        "schemaVersion": 1,
        "requestId": request_id,
        "expectedRevision": revision,
        "action": action,
        "episode": episode,
        "basis": basis or {},
        "payload": payload,
    }


def _file_hash(pm: ProjectManager, name: str) -> str:
    return hashlib.sha256(pm.get_project_path(name).joinpath("project.json").read_bytes()).hexdigest()


def test_read_missing_section_returns_revision_zero_without_writing(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    before = _file_hash(pm, "demo")

    snapshot = read_section(pm, "demo", "base")

    assert snapshot.to_dict() == {
        "schemaVersion": 1,
        "section": "base",
        "revision": 0,
        "value": {},
        "basis": {},
    }
    assert _file_hash(pm, "demo") == before


def test_commit_sample_preferences_and_read_back_without_shared_references(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    payload = {"activeEpisode": 1, "collapsed": False}

    result = commit_section(pm, "demo", "base", _command("req-1", 0, payload), payload)

    assert result == {
        "schemaVersion": 1,
        "section": "base",
        "revision": 1,
        "value": {"activeEpisode": 1, "collapsed": False},
        "basis": {},
        "requestId": "req-1",
    }
    assert isinstance(result["revision"], int)
    snapshot = read_section(pm, "demo", "base")
    assert snapshot.revision == 1
    assert snapshot.value == payload
    snapshot.value["collapsed"] = True
    snapshot.basis["tampered"] = "x"
    again = read_section(pm, "demo", "base")
    assert again.value == {"activeEpisode": 1, "collapsed": False}
    assert again.basis == {}


def test_concurrent_same_section_only_one_revision_one(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    barrier = threading.Barrier(2)
    writes = 0
    original_write = project_store_module.atomic_write_json

    def counting_write(path: Path, data: Any) -> None:
        nonlocal writes
        writes += 1
        original_write(path, data)

    project_store_module.atomic_write_json = counting_write
    try:

        def attempt(value: int) -> tuple[int, Any]:
            barrier.wait()
            command = _command(f"req-{value}", 0, {"value": value})
            try:
                return value, commit_section(pm, "demo", "base", command, {"value": value})
            except DirectorError as exc:
                return value, exc

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(attempt, [1, 2]))
    finally:
        project_store_module.atomic_write_json = original_write

    successes = [out for out in outcomes if isinstance(out[1], dict)]
    failures = [out for out in outcomes if isinstance(out[1], DirectorError)]
    assert len(successes) == 1
    assert len(failures) == 1
    assert successes[0][1]["revision"] == 1
    assert read_section(pm, "demo", "base").revision == 1
    assert read_section(pm, "demo", "base").value == {"value": successes[0][0]}
    assert writes == 1
    error = failures[0][1]
    assert error.status == 409
    assert error.code == "revision_conflict"
    assert error.message == "版本已变化"
    assert error.to_detail() == {
        "code": "revision_conflict",
        "message": "版本已变化",
        "section": "base",
        "currentRevision": 1,
    }


def test_concurrent_different_sections_both_visible(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    barrier = threading.Barrier(2)

    def attempt(name: str) -> dict[str, Any]:
        command = _command(f"req-{name}", 0, {"label": name})
        barrier.wait()
        return commit_section(pm, "demo", name, command, {"label": name})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, ["axis", "pace"]))

    assert [item["revision"] for item in results] == [1, 1]
    assert read_section(pm, "demo", "axis").value == {"label": "axis"}
    assert read_section(pm, "demo", "pace").value == {"label": "pace"}


def test_unknown_project_fields_survive_section_writes(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo", extra={"custom_block": {"keep": [1, 2, 3]}})
    payload = {"activeEpisode": 2, "collapsed": True}

    commit_section(pm, "demo", "base", _command("req-1", 0, payload), payload)

    stored = pm.load_project("demo")
    assert stored["custom_block"] == {"keep": [1, 2, 3]}
    assert stored[DIRECTOR_FIELD]["schemaVersion"] == 1


def test_replay_same_request_returns_original_receipt_without_writing(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    payload = {"activeEpisode": 1, "collapsed": False}
    command = _command("req-1", 0, payload)
    first = commit_section(pm, "demo", "base", command, payload)
    after_first = _file_hash(pm, "demo")

    replay = commit_section(pm, "demo", "base", command, payload)

    assert replay == first
    assert _file_hash(pm, "demo") == after_first
    assert read_section(pm, "demo", "base").revision == 1
    stored = pm.load_project("demo")
    assert list(stored[DIRECTOR_FIELD]["sections"]["base"]["receipts"]) == ["req-1"]


def test_reusing_request_id_with_different_payload_conflicts(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    payload = {"activeEpisode": 1, "collapsed": False}
    commit_section(pm, "demo", "base", _command("req-1", 0, payload), payload)
    before = _file_hash(pm, "demo")

    with pytest.raises(DirectorError) as caught:
        commit_section(
            pm,
            "demo",
            "base",
            _command("req-1", 1, {"activeEpisode": 9, "collapsed": True}),
            {"activeEpisode": 9, "collapsed": True},
        )

    error = caught.value
    assert error.status == 409
    assert error.code == "idempotency_conflict"
    assert error.current_revision == 1
    assert error.affected_ids == ["req-1"]
    assert _file_hash(pm, "demo") == before


def test_stale_expected_revision_conflicts_and_keeps_original(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    commit_section(pm, "demo", "base", _command("req-1", 0, {"collapsed": False}), {"collapsed": False})

    with pytest.raises(DirectorError) as caught:
        commit_section(
            pm,
            "demo",
            "base",
            _command("req-2", 0, {"collapsed": True}),
            {"collapsed": True},
        )

    error = caught.value
    assert error.status == 409
    assert error.code == "revision_conflict"
    assert error.current_revision == 1
    assert read_section(pm, "demo", "base").value == {"collapsed": False}


def test_basis_mismatch_is_rejected_and_matching_basis_passes(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    look_value = {"styleRevision": 3}
    commit_section(pm, "demo", "look", _command("req-look", 0, look_value), look_value)
    basis_digest = digest_value(look_value)

    good = _command("req-base-1", 0, {"activeEpisode": 1, "collapsed": False}, basis={"look": basis_digest})
    result = commit_section(pm, "demo", "base", good, {"activeEpisode": 1, "collapsed": False})
    assert result["revision"] == 1
    assert result["basis"] == {"look": basis_digest}

    bad = _command(
        "req-base-2",
        1,
        {"activeEpisode": 2, "collapsed": False},
        basis={"look": digest_value({"styleRevision": 4})},
    )
    with pytest.raises(DirectorError) as caught:
        commit_section(pm, "demo", "base", bad, {"activeEpisode": 2, "collapsed": False})
    assert caught.value.code == "basis_conflict"
    assert caught.value.status == 409
    assert caught.value.affected_ids == ["look"]
    assert read_section(pm, "demo", "base").revision == 1


def test_invalid_command_and_values_report_field_paths_without_mutation(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    before = _file_hash(pm, "demo")
    raw = _command("req-1", 0, {"activeEpisode": 1})
    original = canonical_json(raw)

    missing = dict(raw)
    del missing["requestId"]
    with pytest.raises(DirectorError) as missing_error:
        commit_section(pm, "demo", "base", missing, {"activeEpisode": 1})
    assert missing_error.value.code == "missing_field"
    assert missing_error.value.path == "$.requestId"

    with pytest.raises(DirectorError) as action_error:
        commit_section(pm, "demo", "base", _command("req-1", 0, {}, action="explode"), {})
    assert action_error.value.code == "unknown_action"
    assert action_error.value.path == "action"

    with pytest.raises(DirectorError) as nan_error:
        commit_section(pm, "demo", "base", raw, {"activeEpisode": math.nan})
    assert nan_error.value.code == "invalid_json"
    assert nan_error.value.path == "value.activeEpisode"

    with pytest.raises(DirectorError) as list_error:
        commit_section(pm, "demo", "base", raw, [1, 2])
    assert list_error.value.code == "invalid_value"

    with pytest.raises(DirectorError) as section_error:
        read_section(pm, "demo", "../escape")
    assert section_error.value.code == "invalid_section"

    assert canonical_json(raw) == original
    assert _file_hash(pm, "demo") == before


def test_command_and_snapshot_round_trip_is_stable() -> None:
    raw = _command("req-1", 0, {"b": 2, "a": 1}, basis={"look": "a" * 64})
    command = Command.from_dict(raw)
    assert command.to_dict()["payload"] == {"b": 2, "a": 1}
    assert command.to_dict()["expectedRevision"] == 0

    with pytest.raises(DirectorError) as unsupported:
        Command.from_dict({**raw, "schemaVersion": 2})
    assert unsupported.value.code == "unsupported_schema"

    with pytest.raises(DirectorError) as extra:
        Command.from_dict({**raw, "extra": True})
    assert extra.value.code == "unknown_field"

    with pytest.raises(DirectorError):
        contracts_module.digest_value({"bad": float("inf")})
    assert digest_value({"a": 1, "b": 2}) == digest_value({"b": 2, "a": 1})
    assert digest_value({"text": "中文"}) == hashlib.sha256('{"text":"中文"}'.encode()).hexdigest()


def test_write_failure_keeps_previous_revision_readable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo")
    commit_section(pm, "demo", "base", _command("req-1", 0, {"collapsed": False}), {"collapsed": False})
    before = _file_hash(pm, "demo")

    def explode(path: Path, data: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(project_store_module, "atomic_write_json", explode)
    with pytest.raises(OSError, match="disk full"):
        commit_section(pm, "demo", "base", _command("req-2", 1, {"collapsed": True}), {"collapsed": True})

    assert _file_hash(pm, "demo") == before
    assert read_section(pm, "demo", "base").revision == 1
    assert read_section(pm, "demo", "base").value == {"collapsed": False}


def test_reading_higher_schema_version_is_refused(tmp_path: Path) -> None:
    pm = ProjectManager(tmp_path)
    _seed_project(pm, "demo", extra={DIRECTOR_FIELD: {"schemaVersion": 2, "sections": {}}})

    with pytest.raises(DirectorError) as caught:
        read_section(pm, "demo", "base")
    assert caught.value.code == "unsupported_schema"
