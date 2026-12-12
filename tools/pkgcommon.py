"""Shared package contents for build-ipk.py and build-apk.py.

Both formats carry exactly the same files, modes and metadata."""
import os, re, sys, pathlib, subprocess

root = pathlib.Path(__file__).resolve().parent.parent
pkg = root / 'luci-app-hg633'
NAME = 'luci-app-hg633'
_mk = (pkg / 'Makefile').read_text()
VERSION = re.search(r'PKG_VERSION:=(\S+)', _mk).group(1) + '-r' + re.search(r'PKG_RELEASE:=(\S+)', _mk).group(1)
EXEC = {'usr/sbin/hg633-companion', 'usr/libexec/rpcd/luci.hg633', 'etc/init.d/hg633-companion', 'etc/uci-defaults/40_luci-hg633'}
CONFFILES = ['/etc/config/hg633']
MTIME = int(os.environ.get('SOURCE_DATE_EPOCH', '1797000000'))
DEPENDS = ['libc', 'luci-base', 'rpcd', 'uclient-fetch']
LICENSE = 'GPL-2.0-only'
URL = 'https://github.com/ozgunokan/luci-app-HG633'
MAINTAINER = 'ozgunokan'
SUMMARY = 'HG633 modem companion: DSL status and control, clock sync, firmware updates, management VLAN setup'
DETAIL = 'for a Huawei HG633 running the HG633 OpenWrt port (r35 or later).'


def out_dir():
    out = pathlib.Path(sys.argv[sys.argv.index('--out') + 1]) if '--out' in sys.argv else root / 'dist'
    out.mkdir(parents=True, exist_ok=True)
    return out


def collect(out):
    """Return {path without leading slash: bytes}, including the compiled Turkish catalog."""
    files = {}
    for p in sorted((pkg / 'root').rglob('*')):
        if p.is_file(): files[p.relative_to(pkg / 'root').as_posix()] = p.read_bytes()
    for p in sorted((pkg / 'htdocs').rglob('*')):
        if p.is_file(): files['www/' + p.relative_to(pkg / 'htdocs').as_posix()] = p.read_bytes()
    lmo = out / 'hg633.tr.lmo'
    subprocess.check_call([sys.executable, str(root / 'tools/po2lmo.py'), str(pkg / 'po/tr/hg633.po'), str(lmo)])
    files['usr/lib/lua/luci/i18n/hg633.tr.lmo'] = lmo.read_bytes(); lmo.unlink()
    for k, v in files.items():
        assert b'\r\n' not in v or k.endswith('.lmo'), 'CRLF in ' + k
    return files


def mode(path):
    return 0o755 if path in EXEC else 0o644


def dirs_of(paths):
    dirs = set()
    for k in paths:
        parts = k.split('/')[:-1]
        for i in range(1, len(parts) + 1): dirs.add('/'.join(parts[:i]))
    return sorted(dirs)
