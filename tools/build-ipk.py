#!/usr/bin/env python3
"""Build luci-app-hg633_<version>_all.ipk without the OpenWrt SDK.

The package is architecture independent (shell, JSON, JavaScript), so an
opkg package is a gzip tar of debian-binary, control.tar.gz and
data.tar.gz. The Turkish catalog is compiled with tools/po2lmo.py.
usage: build-ipk.py [--out DIR]"""
import io, os, re, sys, tarfile, gzip, hashlib, pathlib, subprocess, time

root = pathlib.Path(__file__).resolve().parent.parent
pkg = root / 'luci-app-hg633'
out = pathlib.Path(sys.argv[sys.argv.index('--out') + 1]) if '--out' in sys.argv else root / 'dist'
mk = (pkg / 'Makefile').read_text()
version = re.search(r'PKG_VERSION:=(\S+)', mk).group(1) + '-r' + re.search(r'PKG_RELEASE:=(\S+)', mk).group(1)
EXEC = {'usr/sbin/hg633-companion', 'usr/libexec/rpcd/luci.hg633', 'etc/init.d/hg633-companion', 'etc/uci-defaults/40_luci-hg633'}
MTIME = int(os.environ.get('SOURCE_DATE_EPOCH', '1797000000'))


def tgz(entries):
    """entries: list of (name, bytes or None for a directory, mode)"""
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode='w', format=tarfile.GNU_FORMAT) as t:
        for name, data, mode in entries:
            ti = tarfile.TarInfo('./' + name if name else '.')
            ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname, ti.mode = MTIME, 0, 0, 'root', 'root', mode
            if data is None:
                ti.type = tarfile.DIRTYPE; t.addfile(ti)
            else:
                ti.size = len(data); t.addfile(ti, io.BytesIO(data))
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode='wb', mtime=MTIME) as g: g.write(raw.getvalue())
    return buf.getvalue()


files = {}
for p in sorted((pkg / 'root').rglob('*')):
    if p.is_file(): files[p.relative_to(pkg / 'root').as_posix()] = p.read_bytes()
for p in sorted((pkg / 'htdocs').rglob('*')):
    if p.is_file(): files['www/' + p.relative_to(pkg / 'htdocs').as_posix()] = p.read_bytes()
lmo = out / 'hg633.tr.lmo'
out.mkdir(parents=True, exist_ok=True)
subprocess.check_call([sys.executable, str(root / 'tools/po2lmo.py'), str(pkg / 'po/tr/hg633.po'), str(lmo)])
files['usr/lib/lua/luci/i18n/hg633.tr.lmo'] = lmo.read_bytes(); lmo.unlink()
for k, v in files.items():
    assert b'\r\n' not in v or k.endswith('.lmo'), 'CRLF in ' + k

dirs = set()
for k in files:
    parts = k.split('/')[:-1]
    for i in range(1, len(parts) + 1): dirs.add('/'.join(parts[:i]))
data = [('', None, 0o755)] + [(d, None, 0o755) for d in sorted(dirs)] + \
       [(k, files[k], 0o755 if k in EXEC else 0o644) for k in sorted(files)]
size = sum(len(v) for v in files.values())
control = f"""Package: luci-app-hg633
Version: {version}
Depends: libc, luci-base, rpcd, uclient-fetch
Source: https://github.com/ozgunokan/luci-app-HG633
SourceName: luci-app-hg633
License: GPL-2.0-only
Section: luci
Maintainer: ozgunokan
Architecture: all
Installed-Size: {size}
Description: HG633 modem companion: DSL status, modem clock sync and management VLAN setup
 for a Huawei HG633 running the HG633 OpenWrt port (r35 or later).
"""
postinst = """#!/bin/sh
[ -n "$IPKG_INSTROOT" ] && exit 0
[ -f /etc/uci-defaults/40_luci-hg633 ] && ( . /etc/uci-defaults/40_luci-hg633 ) && rm -f /etc/uci-defaults/40_luci-hg633
exit 0
"""
prerm = """#!/bin/sh
[ -n "$IPKG_INSTROOT" ] && exit 0
/etc/init.d/hg633-companion stop 2>/dev/null
/etc/init.d/hg633-companion disable 2>/dev/null
exit 0
"""
ctl = [('', None, 0o755), ('control', control.encode(), 0o644), ('conffiles', b'/etc/config/hg633\n', 0o644),
       ('postinst', postinst.encode(), 0o755), ('prerm', prerm.encode(), 0o755)]
ipk = out / f'luci-app-hg633_{version}_all.ipk'
outer = [('debian-binary', b'2.0\n', 0o644), ('data.tar.gz', tgz(data), 0o644), ('control.tar.gz', tgz(ctl), 0o644)]
raw = io.BytesIO()
with tarfile.open(fileobj=raw, mode='w', format=tarfile.GNU_FORMAT) as t:
    for name, b, mode in outer:
        ti = tarfile.TarInfo('./' + name); ti.size, ti.mtime, ti.mode, ti.uname, ti.gname = len(b), MTIME, mode, 'root', 'root'
        t.addfile(ti, io.BytesIO(b))
with gzip.GzipFile(str(ipk), mode='wb', mtime=MTIME) as g: g.write(raw.getvalue())
print('IPK', ipk, ipk.stat().st_size, hashlib.sha256(ipk.read_bytes()).hexdigest())
