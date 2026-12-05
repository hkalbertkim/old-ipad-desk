#!/usr/bin/env python3
"""Generate local launch icons; do not redistribute third-party trademarks."""
from pathlib import Path
import subprocess
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "web/control/assets"
ASSETS.mkdir(parents=True, exist_ok=True)

native = {
    "music": "/System/Applications/Music.app",
    "chrome": "/Applications/Google Chrome.app",
    "finder": "/System/Library/CoreServices/Finder.app",
    "keynote": "/Applications/Keynote.app",
    "hwp": "/Applications/Hancom Office HWP.app",
    "mail": "/System/Applications/Mail.app",
    "chatgpt": "/Applications/ChatGPT.app",
    "claude": "/Applications/Claude.app",
}
sites = {
    "gemini": "gemini.google.com",
    "youtube": "youtube.com",
    "linkedin": "linkedin.com",
    "reddit": "reddit.com",
    "x": "x.com",
    "github": "github.com",
    "naver": "naver.com",
    "googlemap": "maps.google.com",
    "navermap": "map.naver.com",
    "coupang": "coupang.com",
}

for name, app in native.items():
    resource = Path(app) / "Contents/Resources"
    options = list(resource.glob("*.icns"))
    preferred = {"appicon", "app", "applicationicon", "finder", "electron"}
    options.sort(key=lambda p: (0 if p.stem.lower() in preferred else 1, len(p.name)))
    if options:
        result = subprocess.run(["sips", "-s", "format", "png", "-Z", "128",
                                 str(options[0]), "--out", str(ASSETS / (name + ".png"))],
                                capture_output=True)
        print(name, "OK" if result.returncode == 0 else "fallback")
    else:
        print(name, "not installed; letter fallback")

for name, domain in sites.items():
    try:
        url = "https://www.google.com/s2/favicons?domain=" + domain + "&sz=128"
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        data = urllib.request.urlopen(request, timeout=8).read()
        if data.startswith(b"\x89PNG") and 150 <= len(data) <= 200_000:
            (ASSETS / (name + ".png")).write_bytes(data)
            print(name, "OK")
        else:
            print(name, "fallback")
    except (OSError, ValueError) as error:
        print(name, "favicon unavailable; letter fallback")
