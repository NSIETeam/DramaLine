"""Assemble only the application files. Never include local databases or user content."""
import os, plistlib, shutil, subprocess, sys
from pathlib import Path

root = Path(__file__).resolve().parent
os.chdir(root)
node = Path(os.environ.get('RADAR_NODE') or shutil.which('node') or 'missing').resolve()
if not node.is_file(): raise SystemExit('Set RADAR_NODE to Node 24 executable')
name = '红果研究台'
mac = sys.platform == 'darwin'
win = sys.platform == 'win32'
out = root/'build'/(name + '.app' if mac else 'HongguoRadar')
target = out/'Contents/Resources' if mac else out
target.mkdir(parents=True, exist_ok=False)
for f in ['collect.mjs','episode.mjs','book.mjs','shelf.mjs','novelHeat.mjs','fanqie.mjs','history.mjs','insights.mjs','check.mjs','forecast.mjs','desk.js','index.html','media.mjs','radar.mjs','server.mjs','source.mjs','storage.mjs','使用说明.md','定时采集.py']:
    shutil.copy2(f,target/f)
shutil.copytree('node_modules/fflate',target/'node_modules/fflate')
shutil.copytree('node_modules/openhongguo',target/'node_modules/openhongguo')
shutil.copy2(node,target/('node.exe' if win else 'node'))
license_path = next((p for p in [node.parent/'LICENSE',node.parent.parent/'LICENSE',node.parent.parent/'share/doc/node/LICENSE'] if p.is_file()),None)
if not license_path: raise SystemExit('Missing Node license')
shutil.copy2(license_path,target/'NODE_LICENSE.txt')
if mac:
    bin_dir = out/'Contents/MacOS';bin_dir.mkdir()
    subprocess.run(['swiftc','-swift-version','5','Radar.swift','-o',str(bin_dir/'Radar')],check=True)
    with (out/'Contents/Info.plist').open('wb') as f:
        plistlib.dump(dict(CFBundleExecutable='Radar',CFBundleName=name,CFBundleDisplayName=name,CFBundleIdentifier='cn.dramaline.hongguo.radar',CFBundlePackageType='APPL',CFBundleVersion='1',CFBundleShortVersionString='0.1.0',NSHighResolutionCapable=True,NSAppTransportSecurity={'NSAllowsLocalNetworking': True}),f)
    subprocess.run(['codesign','--force','--sign','-',str(out)],check=True)
    subprocess.run(['codesign','--verify','--deep','--strict',str(out)],check=True)
    subprocess.run(['ditto','-c','-k','--keepParent',str(out),'build/Radar.zip'],check=True)
elif win:
    (out/'Start.cmd').write_bytes(b'@echo off\r\ncd /d "%~dp0"\r\nnode.exe server.mjs --open\r\npause\r\n')
    shutil.make_archive('build/Radar','zip',out.parent,out.name)
else:
    launcher=out/'start.sh';launcher.write_text('#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node server.mjs --open\n');launcher.chmod(0o755)
    shutil.make_archive('build/Radar','gztar',out.parent,out.name)
print(out)
