#!/usr/bin/env python3
"""Publish dist/ ipk + apk as a GitHub release (tag v<version>).

Uses the existing Git HTTPS credential in memory; never prints or saves it.
Refuses to run unless HEAD is pushed and the packages are rebuilt from HEAD.

    python3 tools/publish-release.py --notes notes.md
"""
import argparse, hashlib, json, pathlib, subprocess, sys, urllib.error, urllib.parse, urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import pkgcommon  # noqa: E402

REPOSITORY = 'ozgunokan/luci-app-HG633'
root = pathlib.Path(__file__).resolve().parent.parent


def git(*args):
    return subprocess.run(['git', '-C', str(root), *args], text=True, capture_output=True, check=True).stdout.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--notes', type=pathlib.Path, required=True)
    a = ap.parse_args()
    assert not git('status', '--porcelain', '--untracked-files=no'), 'Working tree not clean'
    head = git('rev-parse', 'HEAD')
    git('fetch', '-q', 'origin')
    assert git('rev-parse', 'origin/main') == head, 'HEAD is not pushed to origin/main'
    version = pkgcommon.VERSION
    tag = 'v' + version.split('-r')[0]
    dist = root / 'dist'
    files = [dist / f'luci-app-hg633_{version}_all.ipk', dist / f'luci-app-hg633-{version}.apk']
    # Rebuild from HEAD and compare: the uploaded bytes are the reviewed ones.
    before = {f.name: f.read_bytes() for f in files}
    for tool in ('build-ipk.py', 'build-apk.py'):
        subprocess.run([sys.executable, str(root / 'tools' / tool)], check=True, capture_output=True)
    for f in files:
        assert f.read_bytes() == before[f.name], f'{f.name} differs from a fresh build'
    sums = ''.join(f'{hashlib.sha256(before[f.name]).hexdigest()}  {f.name}\n' for f in files)
    body = a.notes.read_text(encoding='utf-8').rstrip() + '\n\nSHA256:\n```\n' + sums + '```\n'

    r = subprocess.run(['git', '-C', str(root), 'credential', 'fill'], text=True, capture_output=True, check=True,
                       input='protocol=https\nhost=github.com\npath=' + REPOSITORY + '.git\n\n')
    token = dict(l.split('=', 1) for l in r.stdout.splitlines() if '=' in l).get('password')
    assert token, 'Existing HTTPS Git credential required'

    def request(url, method='GET', data=None, content='application/json'):
        p = urllib.parse.urlparse(url)
        assert p.scheme == 'https' and p.netloc in ('api.github.com', 'uploads.github.com')
        h = {'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
             'User-Agent': 'luci-app-hg633-release', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': content}
        if isinstance(data, (dict, list)):
            data = json.dumps(data).encode()
        with urllib.request.urlopen(urllib.request.Request(url, data=data, method=method, headers=h), timeout=120) as res:
            return json.loads(res.read() or b'null')

    api = 'https://api.github.com/repos/' + REPOSITORY
    try:
        rel = request(f'{api}/releases/tags/{tag}')
        assert rel['target_commitish'] in (head, 'main') and not rel['draft'], 'Existing release does not match'
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        rel = request(f'{api}/releases', 'POST', {'tag_name': tag, 'target_commitish': head,
                                                  'name': f'luci-app-hg633 {tag}', 'body': body,
                                                  'draft': False, 'prerelease': False})
    have = {x['name']: x for x in rel.get('assets', [])}
    up = rel['upload_url'].split('{')[0]
    for f in files + [None]:
        name, data, ctype = (f.name, before[f.name], 'application/octet-stream') if f else ('SHA256SUMS', sums.encode(), 'text/plain')
        if name in have:
            assert have[name]['size'] == len(data), f'{name} already uploaded with another size'
            continue
        request(up + '?name=' + urllib.parse.quote(name), 'POST', data, ctype)
    print('RELEASE', rel['html_url'])
    for f in files:
        print('ASSET', f.name, len(before[f.name]), hashlib.sha256(before[f.name]).hexdigest())


if __name__ == '__main__':
    main()
