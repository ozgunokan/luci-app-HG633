#!/usr/bin/env python3
"""Build po/templates/hg633.pot and po/tr/hg633.po.
msgids: _('...') in the views plus the DSL labels the modem sends
(tools/dsl-labels.txt). Turkish: tools/tr.json, then the HG633 port's
own dictionary (--hg633 path to HG633-OpenWRT-Port) for the DSL labels."""
import re, json, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
pkg = root / 'luci-app-hg633'
ids = []
def add(s):
    if s and s not in ids: ids.append(s)
pat = re.compile(r"_\(\s*'((?:[^'\\]|\\.)*)'\s*\)|_\(\s*\"((?:[^\"\\]|\\.)*)\"\s*\)")
for js in sorted((pkg / 'htdocs').rglob('*.js')):
    for a, b in pat.findall(js.read_text(encoding='utf-8')):
        add(re.sub(r"\\(.)", r"\1", a or b))
for p in sorted((pkg / 'root/usr/share/luci/menu.d').glob('*.json')):
    for v in json.loads(p.read_text()).values(): add(v.get('title'))
for line in (root / 'tools/dsl-labels.txt').read_text(encoding='utf-8').splitlines(): add(line.strip())
# error strings from the backend
for s in re.findall(r"(?:json_error|REASON=|save_check \w+|job FAILED)\s*['\"]([^'\"$]+)['\"]", (pkg / 'root/usr/sbin/hg633-companion').read_text()): add(s)
# messages the modem API sends back in English (tools/modem-messages.txt)
for line in (root / 'tools/modem-messages.txt').read_text(encoding='utf-8').splitlines(): add(line.strip())
tr = json.loads((root / 'tools/tr.json').read_text(encoding='utf-8'))
port = {}
if '--hg633' in sys.argv:
    # The port's generated dictionary: HG633I18n.add({tr:{exact:{...},...}})
    js = (pathlib.Path(sys.argv[sys.argv.index('--hg633') + 1]) / 'main/payload/www/luci-static/hg633-modern/i18n-tr.js').read_text(encoding='utf-8')
    i = js.index('{"', js.index('exact:'))
    port = json.JSONDecoder().raw_decode(js[i:])[0]
def esc(s): return s.replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n')
head = 'msgid ""\nmsgstr "Content-Type: text/plain; charset=UTF-8"\n'
pot = [head]; po = [head + '"Language: tr\\n"\n']; missing = []
for s in ids:
    pot.append('\nmsgid "%s"\nmsgstr ""\n' % esc(s))
    t = tr.get(s) or port.get(s)
    if not t: missing.append(s); continue
    po.append('\nmsgid "%s"\nmsgstr "%s"\n' % (esc(s), esc(t)))
(pkg / 'po/templates').mkdir(parents=True, exist_ok=True); (pkg / 'po/tr').mkdir(parents=True, exist_ok=True)
(pkg / 'po/templates/hg633.pot').write_text(''.join(pot), encoding='utf-8')
(pkg / 'po/tr/hg633.po').write_text(''.join(po), encoding='utf-8')
print('PO_IDS', len(ids), 'MISSING', len(missing))
for s in missing: print('  missing:', s)
