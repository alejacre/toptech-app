#!/usr/bin/env python3
"""Export the UI test screenshots (XCTAttachments) of an .xcresult to PNG files.

    scripts/export-screenshots.py results/ui.xcresult screenshots [fallback-dir]

Uses `xcresulttool export attachments` (Xcode 16+) and names each file after its
attachment (`01-login.png`). When that yields nothing, copies the PNGs the test
wrote to the fallback folder (SCREENSHOT_DIR).
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

result, out = Path(sys.argv[1]), Path(sys.argv[2])
fallback = Path(sys.argv[3]) if len(sys.argv) > 3 else None
out.mkdir(parents=True, exist_ok=True)

exported = 0
with tempfile.TemporaryDirectory() as tmp:
    command = ['xcrun', 'xcresulttool', 'export', 'attachments', '--path', str(result), '--output-path', tmp]
    if result.exists() and subprocess.run(command).returncode == 0:
        manifest = Path(tmp) / 'manifest.json'
        entries = json.loads(manifest.read_text()) if manifest.exists() else []
        for test in entries:
            for attachment in test.get('attachments', []):
                source = Path(tmp) / attachment['exportedFileName']
                if source.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.heic'):
                    continue
                name = attachment.get('suggestedHumanReadableName') or source.name
                # "01-login_0_8C1F…-….png" → "01-login.png"
                stem = re.sub(r'_\d+_[0-9A-Fa-f-]{36}$', '', Path(name).stem)
                shutil.copy(source, out / f'{stem}{source.suffix.lower()}')
                exported += 1

if exported == 0 and fallback and fallback.is_dir():
    for png in sorted(fallback.glob('*.png')):
        shutil.copy(png, out / png.name)
        exported += 1

print(f'{exported} screenshots in {out}')
for path in sorted(out.iterdir()):
    print(f'  {path.name}')
sys.exit(0 if exported else 1)
