"""Regression checks using a real disposable index and zero remote credentials."""

# This guard runs on a fresh Actions runner before Python dependencies are installed.
# ruff: noqa: PT009, PT027
import copy
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scope import MANIFEST, Refused, check_files, check_prs, git, merged_keys, run, task_from_pr, validate

KEY = "TEST-001"
CODE = "lib/director/fixture.py"
TEST = "tests/unit/lib/director/test_fixture.py"
TASK = {"number": 3, "needs": [], "modify": [], "create": [CODE], "tests": [TEST], "allowed": [CODE, TEST]}
TASKS = {KEY: TASK}
PR = {"number": 5, "head": {"ref": "codex/test-001"}, "body": "Task: TEST-001\r\nCloses #3"}


class GraphTests(unittest.TestCase):
    def test_cycles_and_unknown_predecessors(self):
        for dep in [KEY, "TEST-009"]:
            with self.assertRaises(Refused):
                validate({KEY: {**TASK, "needs": [dep]}})

    def test_disallow_parallel_ownership(self):
        with self.assertRaises(Refused):
            validate({**TASKS, "TEST-002": {**TASK, "number": 4}})

    def test_protected_paths(self):
        for path in [".github/workflows/test.yml", "lib/../AGENTS.md", MANIFEST]:
            with self.assertRaises(Refused):
                validate({KEY: {**TASK, "allowed": [TEST, path]}})

    def test_identity(self):
        self.assertEqual(task_from_pr(PR, TASKS), KEY)
        for body in ["Task: TEST-001\nCloses #4", PR["body"] + "\nTask: TEST-001", ""]:
            with self.assertRaises(Refused):
                task_from_pr({**PR, "body": body}, TASKS)
        with self.assertRaises(Refused):
            task_from_pr({**PR, "head": {"ref": "codex/other"}}, TASKS)

    def test_merged_dependencies_and_overlapping_pr(self):
        tasks = {KEY: {**TASK, "needs": ["BASE-001"]}}
        with self.assertRaises(Refused):
            check_prs(PR, KEY, tasks, [], set())
        with self.assertRaises(Refused):
            check_prs(PR, KEY, tasks, [{**PR, "number": 10}], {"BASE-001"})
        check_prs(PR, KEY, tasks, [PR], {"BASE-001"})


class GitTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(temp.name)
        git("init", "-q", "-b", "codex/test-001")
        git("config", "user.email", "fixture@example.invalid")
        git("config", "user.name", "Fixture")
        self.write(MANIFEST, json.dumps({"tasks": TASKS}))
        self.write("tests/legacy.py", "def test_existing():\n    assert 1 == 1")
        git("add", ".")
        git("-c", "commit.gpgsign=false", "commit", "-qm", "baseline")
        self.write(CODE, "value = 7")
        self.write(TEST, "def test_value():\n    assert value == 7")

    def write(self, path, content):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(content, encoding="utf-8")

    def check(self):
        git("add", "-A")
        check_files(TASK, "HEAD", git("write-tree"))

    def test_normal_entry(self):
        git("add", ".")
        with patch.object(sys, "argv", ["scope.py", "--task", KEY, "--base", "HEAD"]):
            run()

    def test_edited_manifest_cannot_extend_scope(self):
        expanded = copy.deepcopy(TASKS)
        expanded[KEY]["allowed"].append("tests/legacy.py")
        self.write(MANIFEST, json.dumps({"tasks": expanded}))
        self.write("tests/legacy.py", "")
        git("add", ".")
        with patch.object(sys, "argv", ["scope.py", "--task", KEY, "--base", "HEAD"]), self.assertRaises(Refused):
            run()

    def test_out_of_scope(self):
        self.write("lib/other.py", "x = 3")
        with self.assertRaises(Refused):
            self.check()

    def test_rename_of_existing_test(self):
        Path("tests/legacy.py").replace(TEST)
        with self.assertRaises(Refused):
            self.check()

    def test_symlink(self):
        Path(CODE).unlink()
        Path(CODE).symlink_to("/unused")
        with self.assertRaises(Refused):
            self.check()

    def test_skip_and_no_assertion(self):
        for source in ["@pytest.mark.skip\ndef test_bad():\n    assert 1", "def test_bad(): pass"]:
            self.write(TEST, source)
            with self.assertRaises(Refused):
                self.check()

    def test_merged_history(self):
        merged = {**PR, "merged_at": "2026-12-15", "merge_commit_sha": git("rev-parse", "HEAD")}
        self.assertEqual(merged_keys(TASKS, [merged], "HEAD"), {KEY})
        self.assertEqual(merged_keys(TASKS, [{**merged, "merged_at": None}], "HEAD"), set())
