"""当前 macOS 账户的 launchd 采集任务。安装后无需打开窗口。"""

import os
import plistlib
import subprocess
import sys
from pathlib import Path

home = Path.home()
app = home / "Applications/红果研究台.app/Contents/Resources/runtime"
data = home / "Library/Application Support/HongguoRadar"
label = "cn.dramaline.hongguo.collect"
agent = home / "Library/LaunchAgents" / f"{label}.plist"
domain = f"gui/{os.getuid()}"
if sys.argv[1:] == ["stop"]:
    if not agent.is_file() or agent.is_symlink() or plistlib.loads(agent.read_bytes()).get("Label") != label:
        sys.exit("未找到本程序的采集任务")
    subprocess.run(["/bin/launchctl", "bootout", domain, str(agent)], check=True)
    if agent.resolve() != home.resolve() / "Library/LaunchAgents/cn.dramaline.hongguo.collect.plist":
        sys.exit("路径不匹配，未移除配置")
    agent.unlink()
elif sys.argv[1:] == ["install"]:
    if not all((app / f).is_file() for f in ["node", "collect.mjs"]):
        sys.exit("请先安装应用")
    cfg = {
        "Label": label,
        "ProgramArguments": [str(app / "node"), str(app / "collect.mjs")],
        "StartCalendarInterval": [{"Hour": h, "Minute": 0} for h in (8, 12, 18, 22)],
        "StandardOutPath": str(data / "collect.log"),
        "StandardErrorPath": str(data / "collect-errors.log"),
        "ProcessType": "Background",
        "Umask": 0o077,
    }
    data.mkdir(parents=True, exist_ok=True, mode=0o700)
    agent.parent.mkdir(parents=True, exist_ok=True)
    with agent.open("xb") as f:
        plistlib.dump(cfg, f)
    subprocess.run(["/bin/launchctl", "bootstrap", domain, str(agent)], check=True)
else:
    sys.exit("用法：python3 定时采集.py install 或 stop")
