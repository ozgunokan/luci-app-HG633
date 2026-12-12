#!/usr/bin/env python3
"""Build luci-app-hg633-<version>.apk (apk-tools v3, OpenWrt 25.x) without the SDK.

Writes the v3 package format ("adb", see apk-tools doc/apk-v3.5 and
src/app_mkpkg.c): an ADB block holding the package object (info, paths,
scripts), then one DATA block per non-empty file. The package is not signed;
install it with `apk add --allow-untrusted`. Contents and metadata are the
same as the ipk (tools/pkgcommon.py), plus the /lib/apk/packages/<name>.list,
.conffiles and .conffiles_static files OpenWrt's default_postinst and
sysupgrade use.
usage: build-apk.py [--out DIR] [--no-compress]"""
import sys, struct, hashlib, zlib
from pkgcommon import NAME, VERSION, MTIME, DEPENDS, LICENSE, URL, MAINTAINER, SUMMARY, DETAIL, CONFFILES, \
    out_dir, collect, mode, dirs_of

SCHEMA_PACKAGE = 0x676b6370  # 'pckg'
T_INT, T_INT32, T_INT64 = 0x10000000, 0x20000000, 0x30000000
T_BLOB8, T_BLOB16, T_BLOB32, T_ARRAY, T_OBJECT = 0x80000000, 0x90000000, 0xa0000000, 0xd0000000, 0xe0000000
NULL = 0


class Adb:
    """Minimal ADB writer: values are appended to one buffer that starts with
    the 8-byte adb_hdr; equal data is stored once, as apk mkpkg does."""

    def __init__(self):
        self.buf = bytearray(8)
        self.cache = {}

    def _raw(self, data, align):
        self.buf += bytes(-len(self.buf) % align)
        off = len(self.buf)
        self.buf += data
        assert off < 0x10000000
        return off

    def _data(self, data, align, cache=True):
        if not cache: return self._raw(data, align)
        key = (bytes(data), align)
        if key not in self.cache: self.cache[key] = self._raw(data, align)
        return self.cache[key]

    def blob(self, b, cache=True):
        if isinstance(b, str): b = b.encode()
        if not b: return NULL
        if len(b) > 0xffff: return T_BLOB32 | self._data(struct.pack('<I', len(b)) + b, 4, cache)
        if len(b) > 0xff: return T_BLOB16 | self._data(struct.pack('<H', len(b)) + b, 2, cache)
        return T_BLOB8 | self._data(struct.pack('<B', len(b)) + b, 1, cache)

    def int(self, v):
        if v >= 1 << 32: return T_INT64 | self._data(struct.pack('<Q', v), 4)
        if v >= 0x10000000: return T_INT32 | self._data(struct.pack('<I', v), 4)
        return T_INT | v

    def _slots(self, vals, typ):
        vals = list(vals)
        while vals and vals[-1] == NULL: vals.pop()
        if not vals: return NULL
        return typ | self._data(struct.pack('<%dI' % (len(vals) + 1), len(vals) + 1, *vals), 4)

    def obj(self, fields):
        """fields: {index (1-based): value}"""
        n = max(fields) if fields else 0
        return self._slots([fields.get(i, NULL) for i in range(1, n + 1)], T_OBJECT)

    def arr(self, items):
        return self._slots([v for v in items if v != NULL], T_ARRAY)


def block(typ, payload):
    raw = struct.pack('<I', (typ << 30) + 4 + len(payload)) + payload
    return raw + bytes(-len(raw) % 8)


out = out_dir()
files = collect(out)
listed = sorted('/' + k for k in files)
meta = 'lib/apk/packages/' + NAME
files[meta + '.list'] = ''.join(p + '\n' for p in listed).encode()
files[meta + '.conffiles'] = ''.join(c + '\n' for c in CONFFILES).encode()
files[meta + '.conffiles_static'] = ''.join(
    f'{c} {hashlib.sha256(files[c[1:]]).hexdigest()}\n' for c in CONFFILES).encode()

head = 'export root="${IPKG_INSTROOT}"\nexport pkgname="%s"\n' % NAME
# apk keeps a changed config and writes the new default next to it as
# <file>.apk-new; the settings are migrated by uci-defaults, so drop it.
keep = ''.join('[ -f "${IPKG_INSTROOT}%s" ] && rm -f "${IPKG_INSTROOT}%s.apk-new"\n' % (c, c) for c in CONFFILES)
postinst = ('#!/bin/sh\n' + keep + '[ "${IPKG_NO_SCRIPT}" = "1" ] && exit 0\n'
            '[ -s ${IPKG_INSTROOT}/lib/functions.sh ] || exit 0\n. ${IPKG_INSTROOT}/lib/functions.sh\n'
            + head + 'add_group_and_user\ndefault_postinst\n')
prerm = ('#!/bin/sh\n[ -s ${IPKG_INSTROOT}/lib/functions.sh ] || exit 0\n. ${IPKG_INSTROOT}/lib/functions.sh\n'
         + head + 'default_prerm\n')
postrm = ('#!/bin/sh\n[ -n "${IPKG_INSTROOT}" ] && exit 0\n'
          'rm -f /tmp/luci-indexcache /tmp/luci-indexcache.*\nrm -rf /tmp/luci-modulecache/\n'
          '/etc/init.d/rpcd reload 2>/dev/null\nexit 0\n')

db = Adb()
acl_dir = db.obj({1: db.int(0o755), 2: db.blob('root'), 3: db.blob('root')})
dirs = [''] + dirs_of(files)
order = []  # (dir index, file index, data) for the DATA blocks
paths = []
for di, d in enumerate(dirs, 1):
    names = sorted((k for k in files if k.rpartition('/')[0] == d), key=lambda k: k.encode())
    entries = []
    for fi, k in enumerate(names, 1):
        data = files[k]
        acl = db.obj({1: db.int(mode(k)), 2: db.blob('root'), 3: db.blob('root')})
        entries.append(db.obj({1: db.blob(k.rpartition('/')[2]), 2: acl, 3: db.int(len(data)),
                               4: db.int(MTIME), 5: db.blob(hashlib.sha256(data).digest())}))
        if data: order.append((di, fi, data))
    paths.append(db.obj({1: db.blob(d), 2: acl_dir, 3: db.arr(entries)}))
assert dirs == sorted(dirs, key=lambda d: d.encode())

uid = db.blob(bytes(20), cache=False)
deps = db.arr(db.obj({1: db.blob(n)}) for n in sorted(set(DEPENDS), key=str.encode))
info = db.obj({1: db.blob(NAME), 2: db.blob(VERSION), 3: uid, 4: db.blob(SUMMARY + ' ' + DETAIL), 5: db.blob('noarch'),
               6: db.blob(LICENSE), 7: db.blob(NAME), 8: db.blob(MAINTAINER), 9: db.blob(URL), 11: db.int(MTIME),
               12: db.int(max(1, sum(len(v) for v in files.values()))), 15: deps})
postup = postinst.replace('#!/bin/sh\n', '#!/bin/sh\nexport PKG_UPGRADE=1\n', 1)
scripts = db.obj({3: db.blob(postinst), 4: db.blob(prerm), 5: db.blob(postrm), 7: db.blob(postup)})
root_val = db.obj({1: info, 2: db.arr(paths), 3: scripts})
struct.pack_into('<BBHI', db.buf, 0, 0, 0, 0, root_val)
# unique id: first 20 bytes of the sha256 of the ADB block with the id zeroed (as mkpkg)
uoff = (uid & 0x0fffffff) + 1
db.buf[uoff:uoff + 20] = hashlib.sha256(bytes(db.buf)).digest()[:20]

body = b'ADB.' + struct.pack('<I', SCHEMA_PACKAGE) + block(0, bytes(db.buf))
for di, fi, data in order:
    body += block(2, struct.pack('<II', di, fi) + data)
if '--no-compress' not in sys.argv:
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    body = b'ADBd' + c.compress(body) + c.flush()
apk = out / f'{NAME}-{VERSION}.apk'
apk.write_bytes(body)
print('APK', apk, apk.stat().st_size, hashlib.sha256(body).hexdigest())
