#!/usr/bin/env python3
"""Build luci-app-hg633_<version>_all.ipk (opkg, OpenWrt 24.10 and older) without the SDK.

The package is architecture independent (shell, JSON, JavaScript), so an
opkg package is a gzip tar of debian-binary, control.tar.gz and
data.tar.gz. The Turkish catalog is compiled with tools/po2lmo.py.
usage: build-ipk.py [--out DIR]"""
import io, tarfile, gzip, hashlib
from pkgcommon import NAME, VERSION, MTIME, DEPENDS, LICENSE, URL, MAINTAINER, SUMMARY, DETAIL, CONFFILES, \
    out_dir, collect, mode, dirs_of


def tgz(entries):
    """entries: list of (name, bytes or None for a directory, mode)"""
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode='w', format=tarfile.GNU_FORMAT) as t:
        for name, data, m in entries:
            ti = tarfile.TarInfo('./' + name if name else '.')
            ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname, ti.mode = MTIME, 0, 0, 'root', 'root', m
            if data is None:
                ti.type = tarfile.DIRTYPE; t.addfile(ti)
            else:
                ti.size = len(data); t.addfile(ti, io.BytesIO(data))
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode='wb', mtime=MTIME) as g: g.write(raw.getvalue())
    return buf.getvalue()


out = out_dir()
files = collect(out)
data = [('', None, 0o755)] + [(d, None, 0o755) for d in dirs_of(files)] + \
       [(k, files[k], mode(k)) for k in sorted(files)]
size = sum(len(v) for v in files.values())
control = f"""Package: {NAME}
Version: {VERSION}
Depends: {', '.join(DEPENDS)}
Source: {URL}
SourceName: {NAME}
License: {LICENSE}
Section: luci
Maintainer: {MAINTAINER}
Architecture: all
Installed-Size: {size}
Description: {SUMMARY}
 {DETAIL}
"""
# opkg keeps a changed config and writes the new default next to it as
# <file>-opkg; the settings are migrated by uci-defaults, so drop it.
keep = ''.join('[ -f "${IPKG_INSTROOT}%s" ] && rm -f "${IPKG_INSTROOT}%s-opkg"\n' % (c, c) for c in CONFFILES)
postinst = """#!/bin/sh
""" + keep + """[ -n "$IPKG_INSTROOT" ] && exit 0
[ -f /etc/uci-defaults/40_luci-hg633 ] && ( . /etc/uci-defaults/40_luci-hg633 ) && rm -f /etc/uci-defaults/40_luci-hg633
exit 0
"""
prerm = """#!/bin/sh
[ -n "$IPKG_INSTROOT" ] && exit 0
/etc/init.d/hg633-companion stop 2>/dev/null
/etc/init.d/hg633-companion disable 2>/dev/null
exit 0
"""
ctl = [('', None, 0o755), ('control', control.encode(), 0o644), ('conffiles', ''.join(c + '\n' for c in CONFFILES).encode(), 0o644),
       ('postinst', postinst.encode(), 0o755), ('prerm', prerm.encode(), 0o755)]
ipk = out / f'{NAME}_{VERSION}_all.ipk'
outer = [('debian-binary', b'2.0\n', 0o644), ('data.tar.gz', tgz(data), 0o644), ('control.tar.gz', tgz(ctl), 0o644)]
raw = io.BytesIO()
with tarfile.open(fileobj=raw, mode='w', format=tarfile.GNU_FORMAT) as t:
    for name, b, m in outer:
        ti = tarfile.TarInfo('./' + name); ti.size, ti.mtime, ti.mode, ti.uname, ti.gname = len(b), MTIME, m, 'root', 'root'
        t.addfile(ti, io.BytesIO(b))
with gzip.GzipFile(str(ipk), mode='wb', mtime=MTIME) as g: g.write(raw.getvalue())
print('IPK', ipk, ipk.stat().st_size, hashlib.sha256(ipk.read_bytes()).hexdigest())
