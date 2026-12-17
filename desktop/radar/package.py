"""Compatibility entry point: all builds use the same Tauri application manifest."""

import runpy
from pathlib import Path

if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).with_name("tauri-build.py")), run_name="__main__")
