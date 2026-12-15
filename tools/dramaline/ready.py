"""Preview or publish the next wave of unlocked DramaLine tasks from main."""

import argparse
import json
import os
import subprocess

from scope import MANIFEST, executable, git, list_pulls, merged_keys, require, validate


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    repo = "NSIETeam/DramaLine"
    os.environ["GITHUB_REPOSITORY"] = repo
    gh = executable("gh")
    sha = subprocess.check_output([gh, "api", f"repos/{repo}/branches/main", "--jq", ".commit.sha"], text=True).strip()
    require(git("rev-parse", "HEAD") == sha, "Update to the latest main first")
    tasks = json.loads(git("show", f"{sha}:{MANIFEST}"))["tasks"]
    validate(tasks)
    merged = merged_keys(tasks, list_pulls("closed"), sha)
    endpoint = f"repos/{repo}/issues?state=open&labels=blocked&per_page=100"
    pages = json.loads(subprocess.check_output([gh, "api", "--paginate", "--slurp", endpoint]))
    blocked = {issue["number"] for page in pages for issue in page if not issue["assignees"]}
    for key, task in tasks.items():
        number = task["number"]
        if number not in blocked or key in merged or not merged.issuperset(task["needs"]):
            continue
        print(f"{key} #{number} ready-for-agent")
        if args.apply:
            subprocess.run(
                [
                    gh,
                    "issue",
                    "edit",
                    str(number),
                    "--repo",
                    repo,
                    "--add-label",
                    "ready-for-agent",
                    "--remove-label",
                    "blocked",
                ],
                check=True,
            )


if __name__ == "__main__":
    main()
