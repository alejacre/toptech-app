#!/usr/bin/env python3
"""Print the UDID of one available iPhone simulator on the newest iOS runtime.

Prefers the plain models (iPhone 16, iPhone 17…) so screenshots have a common size.
"""
import json
import re
import subprocess
import sys

devices = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '-j']))['devices']
candidates = []
for runtime, entries in devices.items():
    match = re.search(r'iOS-(\d+)-(\d+)', runtime)
    if not match:
        continue
    version = (int(match.group(1)), int(match.group(2)))
    for device in entries:
        name = device['name']
        if not name.startswith('iPhone'):
            continue
        plain = re.fullmatch(r'iPhone \d+', name) is not None
        candidates.append((version, plain, name, device['udid']))
if not candidates:
    sys.exit('No iPhone simulator available')
version, _, name, udid = max(candidates, key=lambda c: (c[0], c[1], c[2]))
print(f'Using {name} (iOS {version[0]}.{version[1]})', file=sys.stderr)
print(udid)
