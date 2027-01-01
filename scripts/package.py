#!/usr/bin/env python3
"""Create the exact named release ZIP and SHA-256 sidecar offline."""
from pathlib import Path
from hashlib import sha256
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    '.gitattributes', '.gitignore', 'CHANGELOG.md', 'CONTRIBUTING.md',
    'FIRST_PARTY.md', 'LICENSE', 'README.md', 'SECURITY.md', 'package.json',
    'src/gate.mjs', 'examples/base44.mjs', 'examples/node.mjs',
    'base44/authed.jsx', 'base44/dashboard.css', 'base44/dashboard.jsx',
    'base44/gate-dashboard.jsx', 'base44/report.js', 'base44/server-fns.js',
    'base44/summary.server.mjs', 'scripts/install-base44.mjs',
    'test/base44.test.mjs', 'test/dashboard.test.mjs', 'test/install.test.mjs',
    'scripts/package.py', 'scripts/refresh-feeds.py', 'test/distribution.test.mjs',
)


def package():
    entries = {}
    for name in sorted(FILES):
        path = ROOT / name
        if not path.is_file() or path.resolve() != path:
            raise ValueError(f'Expected regular file {name}')
        payload = path.read_bytes()
        if b'\r' in payload or b'\0' in payload:
            raise ValueError(f'Use UTF-8 text with LF endings for {name}')
        payload.decode('utf-8')
        entries[name] = payload
    meta = json.loads(entries['package.json'])
    if meta['license'] != 'MIT' or meta['name'] != 'inevri-gate-passive':
        raise ValueError('Unexpected package metadata')
    version = meta['version']
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+',version):
        raise ValueError('A beta version is required')
    if entries['src/gate.mjs'].count(b'\nconst feeds = {}\n') != 1:
        raise ValueError('Use a clean checkout without locally downloaded network data')
    slug = f'inevri-gate-community-v{version}'
    out = ROOT / 'dist'
    out.mkdir(exist_ok=True)
    if out.is_symlink():
        raise ValueError('The output folder cannot be a symlink')
    dest = out / (slug + '.zip')
    sidecar = out / (dest.name + '.sha256')
    if dest.is_symlink() or sidecar.is_symlink():
        raise ValueError('Unexpected output link')
    # Store uncompressed so that different zlib versions cannot change bytes.
    with zipfile.ZipFile(dest, mode='w',compression=zipfile.ZIP_STORED) as z:
        for name,data in entries.items():
            info = zipfile.ZipInfo(slug+'/'+name, (2027,1,1,0,0,0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info,data)
    checksum = sha256(dest.read_bytes()).hexdigest()
    sidecar.write_bytes(f'{checksum}  {dest.name}\n'.encode('ascii'))
    print(sidecar.read_text(encoding='ascii').strip())


if __name__ == '__main__':
    package()
