"""Build a portable Tauri bundle with local Node runtime; excludes all user files."""

import os
import plistlib
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

root = Path(__file__).resolve().parent
os.chdir(root)
node = Path(os.environ.get("RADAR_NODE") or shutil.which("node") or "missing").resolve()
if not node.is_file():
    raise SystemExit("Set RADAR_NODE to Node 24 executable")
mac = sys.platform == "darwin"
win = sys.platform == "win32"
web = root / "web"
web.mkdir(exist_ok=True)
shutil.copy2("index.html", web / "index.html")
app = root / "src-tauri"
args = ["cargo", "build", "--locked"]
if "--debug" not in sys.argv:
    args.append("--release")
subprocess.run(args, cwd=app, check=True)
exe = (
    app / "target" / ("release" if "--release" in args else "debug") / ("hongguo-radar.exe" if win else "hongguo-radar")
)
build = root / os.environ.get("RADAR_OUT", "dist")
out = build / ("红果研究台.app" if mac else "HongguoRadar")
target = (out / "Contents/Resources" if mac else out) / "runtime"
target.mkdir(parents=True, exist_ok=False)
for f in [
    "public-text.mjs",
    "public-font.json",
    "insights.mjs",
    "extract.mjs",
    "frames.mjs",
    "research.mjs",
    "speech.py",
    "theater.mjs",
    "hits.mjs",
    "hits-import.mjs",
    "fanqie-rank.mjs",
    "model.mjs",
    "coach.mjs",
    "ui-theater.js",
    "ui-hits.js",
    "ui-fanqie.js",
    "ui-coach.js",
    "ui-shell.js",
    "ui-home.js",
    "ui-breakdown.js",
    "ui-inspire.js",
    "breakdown.mjs",
    "inspire.mjs",
    "desk.js",
    "book.mjs",
    "fanqie.mjs",
    "novelHeat.mjs",
    "shelf.mjs",
    "collect.mjs",
    "history.mjs",
    "episode.mjs",
    "check.mjs",
    "forecast.mjs",
    "index.html",
    "media.mjs",
    "radar.mjs",
    "server.mjs",
    "source.mjs",
    "storage.mjs",
    "使用说明.md",
    "定时采集.py",
]:
    shutil.copy2(f, target / f)
if (root / "hgweb").is_dir():
    shutil.copytree(
        "hgweb",
        target / "hgweb",
        ignore=shutil.ignore_patterns(".DS_Store", "._*", "stream-cache", "download", "apikeys.json"),
    )
if (root / "hits-data").is_dir():
    shutil.copytree("hits-data", target / "hits-data", ignore=shutil.ignore_patterns(".DS_Store", "._*"))
elif (root / "hits-data.tar.xz").is_file():
    with tarfile.open(root / "hits-data.tar.xz", "r:xz") as archive:
        archive.extractall(target)
# macOS 的打包/解包可能物化 AppleDouble（._*）或 .DS_Store；这些不应进入签名封条与发行包。
for junk in list(target.rglob("._*")) + list(target.rglob(".DS_Store")):
    if junk.is_file():
        junk.unlink()
shutil.copytree("node_modules/openhongguo", target / "node_modules/openhongguo")
shutil.copytree("node_modules/fflate", target / "node_modules/fflate")
shutil.copy2(node, target / ("node.exe" if win else "node"))
license_path = next(
    (
        p
        for p in [
            node.parent / "LICENSE",
            node.parent.parent / "LICENSE",
            node.parent.parent / "share/doc/node/LICENSE",
            root / "node-license.txt",
        ]
        if p.is_file()
    ),
    None,
)
if not license_path:
    raise SystemExit("Missing Node license")
shutil.copy2(license_path, target / "NODE_LICENSE.txt")
if mac:
    bin_dir = out / "Contents/MacOS"
    bin_dir.mkdir()
    shutil.copy2(exe, bin_dir / "Radar")
    icons = build / "Radar.iconset"
    icons.mkdir()
    for size in [16, 32, 128, 256, 512]:
        for scale in [1, 2]:
            px = str(size * scale)
            subprocess.run(
                [
                    "/usr/bin/sips",
                    "-z",
                    px,
                    px,
                    str(app / "icons/icon.png"),
                    "--out",
                    str(icons / f"icon_{size}x{size}{'@2x' if scale == 2 else ''}.png"),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
            )
    subprocess.run(["/usr/bin/iconutil", "-c", "icns", str(icons), "-o", str(target.parent / "Radar.icns")], check=True)
    with (out / "Contents/Info.plist").open("wb") as f:
        plistlib.dump(
            {
                "CFBundleExecutable": "Radar",
                "CFBundleIconFile": "Radar.icns",
                "CFBundleName": "红果研究台",
                "CFBundleDisplayName": "红果研究台",
                "CFBundleIdentifier": "cn.dramaline.hongguo.tauri",
                "CFBundlePackageType": "APPL",
                "CFBundleVersion": "11",
                "CFBundleShortVersionString": "0.6.1",
                "LSMinimumSystemVersion": "14.0",
                "NSHighResolutionCapable": True,
                "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
            },
            f,
        )
    subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(out)], check=True)
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", str(out)], check=True)
    subprocess.run(
        ["/usr/bin/ditto", "-c", "-k", "--keepParent", "--norsrc", "--noextattr", str(out), str(build / "Radar.zip")],
        check=True,
    )
else:
    shutil.copy2(exe, out / exe.name)
    shutil.make_archive(str(build / "Radar"), "zip" if win else "gztar", out.parent, out.name)
print(out)
