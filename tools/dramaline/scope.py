"""Check one DramaLine task against the trusted target branch and GitHub PRs."""

import argparse
import json
import os
import re
import shutil
import subprocess
from pathlib import Path, PurePosixPath

MANIFEST = "docs/dramaline/tasks.json"
TASK = re.compile(r"^Task: ([A-Z]+-\d{3})[ \t]*$", re.MULTILINE)
CLOSES = re.compile(r"^Closes #(\d+)[ \t]*$", re.MULTILINE)
SKIP = re.compile(
    r"\b(?:pytest\.(?:mark\.)?(?:skip(?:if)?|xfail)|unittest\.skip\w*|(?:it|test|describe)\.(?:only|skip\w*|todo|fails)|[xf](?:it|describe|test))\b|@ts-(?:nocheck|ignore)|#\s*(?:noqa|type:\s*ignore)"
)


class Refused(ValueError):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise Refused(message)


def executable(name: str) -> str:
    path = shutil.which(name)
    if path is None:
        raise Refused(f"Missing program: {name}")
    return path


def git(*args: str) -> str:
    return subprocess.check_output([executable("git"), *args], text=True).rstrip("\n")


def validate(tasks: dict) -> None:
    owners = {}
    ancestors = {}
    visiting = set()

    def visit(key):
        require(key in tasks, f"unknown predecessor {key}")
        require(key not in visiting, f"dependency cycle at {key}")
        if key in ancestors:
            return ancestors[key]
        visiting.add(key)
        parents = set(tasks[key]["needs"])
        ancestors[key] = parents.union(*(visit(p) for p in parents))
        visiting.remove(key)
        return ancestors[key]

    require(bool(tasks), "empty task manifest")
    require(len({t["number"] for t in tasks.values()}) == len(tasks), "duplicate issue")
    for key, task in tasks.items():
        visit(key)
        require(bool(re.fullmatch("[A-Z]+-[0-9]{3}", key)), f"invalid ID {key}")
        require(task["tests"] and set(task["tests"]) <= set(task["allowed"]), f"missing tests for {key}")
        for path in task["allowed"]:
            safe = path.startswith(("frontend/src/", "server/", "lib/", "tests/", "docs/dramaline/acceptance/"))
            require(
                safe and ".." not in PurePosixPath(path).parts and str(PurePosixPath(path)) == path,
                f"invalid path {path}",
            )
            for prior in owners.setdefault(path, []):
                require(prior in ancestors[key] or key in ancestors[prior], f"overlap: {key}, {prior}, {path}")
            owners[path].append(key)


def task_from_pr(pr: dict, tasks: dict) -> str:
    text = (pr["body"] or "").replace("\r", "")
    matches = TASK.findall(text)
    require(len(matches) == 1 and matches[0] in tasks, "expected one Task: ID")
    key = matches[0]
    require(pr["head"]["ref"] == "codex/" + key.lower(), f"branch must be codex/{key.lower()}")
    require(CLOSES.findall(text) == [str(tasks[key]["number"])], "expected one matching Closes #number")
    return key


def check_files(task: dict, base: str, head: str) -> None:
    # --no-renames exposes both paths. Inspect the git tree, never follow candidate symlinks.
    changes = git("diff", "--no-renames", "--no-ext-diff", "--raw", "-z", base, head).split("\0")
    paths = set()
    for index in range(0, len(changes) - 1, 2):
        meta, path = changes[index : index + 2]
        _, after, _, _, change = meta.split()
        require(path in task["allowed"], f"outside task scope: {path!r}")
        require(after == "100644" and change in ("A", "M"), f"unexpected mode/deletion: {path}")
        require((change == "M") == (path in task["modify"]), f"expected different change type: {path}")
        paths.add(path)
    missing = set(task["tests"] + task["create"] + task["modify"]) - paths
    require(not missing, f"missing deliverables: {sorted(missing)}")
    for path in task["tests"]:
        source = git("show", f"{head}:{path}")
        require(not SKIP.search(source), f"skipped/focused test or suppressed check: {path}")
        if path.endswith(".py"):
            case = re.search(r"\bdef test_\w+\s*\(", source)
            assertion = re.search(r"\bassert\s+|pytest\.raises\(|self\.assert\w+\(", source)
        else:
            case = re.search(r"\b(?:test|it)(?:\.each\b)?\s*\(", source)
            assertion = re.search(r"\bexpect\s*\(", source)
        require(bool(case and assertion), f"missing test and assertion: {path}")


def check_prs(pr: dict, key: str, tasks: dict, open_prs: list, merged: set) -> None:
    missing = set(tasks[key]["needs"]) - merged
    require(not missing, f"first merge: {sorted(missing)}")
    for other in open_prs:
        if other["number"] == pr["number"]:
            continue
        for candidate in TASK.findall((other["body"] or "").replace("\r", "")):
            if candidate in tasks:
                conflict = set(tasks[key]["allowed"]).intersection(tasks[candidate]["allowed"])
                require(not conflict, f"overlap with PR #{other['number']}: {sorted(conflict)}")


def list_pulls(state: str) -> list:
    repo = os.environ["GITHUB_REPOSITORY"]
    path = f"repos/{repo}/pulls?base=main&state={state}&per_page=100"
    pages = json.loads(subprocess.check_output([executable("gh"), "api", "--paginate", "--slurp", path]))
    return [pr for page in pages for pr in page]


def merged_keys(tasks: dict, pulls: list, base: str) -> set:
    result = set()
    for pr in pulls:
        if not pr.get("merged_at") or not pr.get("merge_commit_sha"):
            continue
        try:
            key = task_from_pr(pr, tasks)
        except Refused:
            continue
        commit = pr["merge_commit_sha"]
        if subprocess.run([executable("git"), "merge-base", "--is-ancestor", commit, base]).returncode == 0:
            result.add(key)
    return result


def run() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--task")
    parser.add_argument("--event", type=Path)
    parser.add_argument("--validate", action="store_true")
    args = parser.parse_args()
    base = git("rev-parse", "--verify", args.base + "^{commit}")
    tasks = json.loads(git("show", f"{base}:{MANIFEST}"))["tasks"]
    validate(tasks)
    if args.validate:
        print(f"Validated {len(tasks)} tasks")
        return
    if args.event:
        pr = json.loads(args.event.read_text())["pull_request"]
        require(base == pr["base"]["sha"] and pr["base"]["ref"] == "main", "unexpected target")
        head = git("rev-parse", "HEAD")
        require(head == pr["head"]["sha"], "unexpected candidate")
        if pr["head"]["ref"].startswith("codex/maintenance-"):
            require(pr["user"]["login"] == pr["base"]["repo"]["owner"]["login"], "owner maintenance only")
            require(pr["head"]["repo"]["id"] == pr["base"]["repo"]["id"], "owner branch only")
            require(not TASK.search(pr["body"] or ""), "use a task branch")
            require("Maintenance:" in (pr["body"] or ""), "missing maintenance justification")
            validate(json.loads(git("show", f"{head}:{MANIFEST}"))["tasks"])
            print("Owner maintenance PR. Inspect scope and test evidence manually.")
            return
        key = task_from_pr(pr, tasks)
        merged = merged_keys(tasks, list_pulls("closed"), base) if tasks[key]["needs"] else set()
        check_prs(pr, key, tasks, list_pulls("open"), merged)
    else:
        key = args.task
        require(key in tasks, "specify --task ID")
        require(git("branch", "--show-current") == "codex/" + key.lower(), "unexpected branch")
        require(
            not git("diff", "--name-only") and not git("ls-files", "--others", "--exclude-standard"),
            "stage task files first",
        )
        head = git("write-tree")
    check_files(tasks[key], git("merge-base", base, "HEAD"), head)
    print(f"{key} scope OK")


if __name__ == "__main__":
    try:
        run()
    except Refused as error:
        raise SystemExit(str(error)) from error
