#!/usr/bin/env python3
"""Compile a .po file to LuCI's .lmo format (same layout as luci-base po2lmo).

Layout: every msgstr (NUL padded to 4 bytes), then an index sorted by key
hash of (key_id, val_id, offset, length) big-endian uint32 entries, then the
uint32 offset of the index. key_id = sfh_hash(canonical msgid, len, len).
Only plain msgid/msgstr pairs (no plural forms, no context) are needed here.
usage: po2lmo.py input.po output.lmo"""
import struct, sys

M = 0xffffffff


def sfh_hash(data, init):
    def g16(i): return data[i] | (data[i + 1] << 8)
    def sc(b): return b - 256 if b > 127 else b   # (signed char)
    h = init & M
    n, rem = len(data) >> 2, len(data) & 3
    i = 0
    for _ in range(n):
        h = (h + g16(i)) & M
        tmp = ((g16(i + 2) << 11) ^ h) & M
        h = ((h << 16) ^ tmp) & M
        i += 4
        h = (h + (h >> 11)) & M
    if rem == 3:
        h = (h + g16(i)) & M
        h ^= (h << 16) & M
        h ^= (sc(data[i + 2]) << 18) & M
        h = (h + (h >> 11)) & M
    elif rem == 2:
        h = (h + g16(i)) & M
        h ^= (h << 11) & M
        h = (h + (h >> 17)) & M
    elif rem == 1:
        h = (h + sc(data[i])) & M
        h ^= (h << 10) & M
        h = (h + (h >> 1)) & M
    h ^= (h << 3) & M
    h = (h + (h >> 5)) & M
    h ^= (h << 4) & M
    h = (h + (h >> 17)) & M
    h ^= (h << 25) & M
    h = (h + (h >> 6)) & M
    return h


def canon(s):
    # lmo_canon_hash: leading/trailing whitespace dropped, runs collapsed
    return ' '.join(s.split()).encode('utf-8')


def parse(path):
    out, cur, key = [], None, None
    def unq(t):
        t = t.strip()[1:-1]
        return bytes(t, 'utf-8').decode('unicode_escape').encode('latin-1').decode('utf-8')
    for line in open(path, encoding='utf-8'):
        line = line.rstrip('\n')
        if line.startswith('msgid '):
            if key is not None and cur is not None: out.append((key, cur))
            key, cur, mode = unq(line[6:]), None, 'id'
        elif line.startswith('msgstr '):
            cur, mode = unq(line[7:]), 'str'
        elif line.startswith('"') and key is not None:
            if mode == 'id': key += unq(line)
            else: cur += unq(line)
    if key is not None and cur is not None: out.append((key, cur))
    return [(k, v) for k, v in out if k and v]


def main(src, dst):
    blob, index = bytearray(), []
    for k, v in parse(src):
        kb, vb = canon(k), v.encode('utf-8')
        key_id, val_id = sfh_hash(kb, len(kb)), sfh_hash(vb, len(vb))
        if key_id == val_id: continue
        index.append((key_id, val_id, len(blob), len(vb)))
        blob += vb + b'\0' * ((4 - len(vb) % 4) % 4)
    index.sort()
    pos = len(blob)
    for e in index: blob += struct.pack('>IIII', *e)
    blob += struct.pack('>I', pos)
    open(dst, 'wb').write(blob)
    print('LMO', dst, len(index), 'entries')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
