"""Assemble the static pages. Run from the repository with python scripts/build_web.py."""

import argparse
from base64 import b64encode
from html.parser import HTMLParser
from pathlib import Path
import posixpath
import re
import shutil
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
OUT = ROOT / 'dist-web'
SHARED = ('style.css', 'sheet.html', 'sheet.js', 'sheet.css', 'pixel-tools.js',
          'motion-tools.js', 'motion.js', 'handoff.js', 'favicon.svg')


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        for key in ('src', 'href', 'poster'):
            if fields.get(key):
                self.urls.append(fields[key])
        if fields.get('property') == 'og:image':
            self.urls.append(fields['content'])
        for variant in (fields.get('srcset') or '').split(','):
            if variant.strip():
                self.urls.append(variant.split()[0])


def references(name, content):
    if name.endswith('.html'):
        parser = Links()
        parser.feed(content)
        urls = parser.urls
    elif name.endswith('.css'):
        urls = re.findall(r'''(?:url\(\s*|@import\s+)["']?([^"')\s]+)''', content)
    elif name.endswith('.js'):
        urls = re.findall(r'''["'](\./[^"'\s]+\.(?:html|js|png|svg|css))["']''', content)
    else:
        return
    for url in urls:
        parts = urlsplit(url)
        if parts.scheme or parts.netloc or not parts.path:
            continue
        path = unquote(parts.path)
        if path.endswith('/'):
            path += 'index.html'
        yield posixpath.normpath(posixpath.join(posixpath.dirname(name), path))


def web_sheet(sheet, home):
    # The desktop server keeps its own header and has no web-only routes.
    start = home.index('<nav class="web-nav"')
    header = home[start:home.index('</header>', start) + len('</header>')]
    header = header.replace(' aria-current="page"', '').replace(
        'href="./sheet.html"', 'href="./sheet.html" aria-current="page"')
    header = header.replace('<h1>ドット絵工房</h1>', '<h1>素材シートをまとめて変換</h1>')
    sheet = sheet.replace('<main class="desk">', '<main class="desk web">')
    sheet = sheet.replace('</head>', '  <link rel="stylesheet" href="./web.css">\n</head>')
    return sheet[:sheet.index('<header class="masthead">')] + header + sheet[sheet.index('</header>') + 9:]


def motion_page(page, workshop):
    # One panel for both: the workshop shows it in a dialog, the web page shows it in place.
    panel = re.search(r'<dialog id="motion-dialog"[^>]*>(.*?)</dialog>', workshop, re.S)[1]
    panel = re.sub(r'\s*<div class="motion-head">.*?</div>', '', panel, count=1, flags=re.S)
    before, rest = page.split('<!-- MOTION-PANEL -->')
    return before + panel + rest.split('<!-- /MOTION-PANEL -->')[1]


def build(allowed):
    sources = {name: ROOT / name for name in SHARED}
    for path in WEB.rglob('*'):
        if path.is_file() and path.suffix in {'.html', '.js', '.css'}:
            name = path.relative_to(WEB).as_posix()
            if name in sources:
                raise ValueError(f'共通ファイルと名前が重なっています。{name}')
            sources[name] = path
    sources['og.png'] = WEB / 'og.png' if (WEB / 'og.png').is_file() else ROOT / 'og.png'
    text = {name: path.read_text(encoding='utf-8') for name, path in sources.items()
            if path.is_file() and path.suffix in {'.html', '.js', '.css'}}
    if 'sheet.html' in text and 'index.html' in text:
        text['sheet.html'] = web_sheet(text['sheet.html'], text['index.html'])
    text['motion.html'] = motion_page(text['motion.html'], (ROOT / 'index.html').read_text(encoding='utf-8'))

    needed = set(sources) | {'index.html', 'image.html', 'motion.html'}
    for name, content in text.items():
        needed.update(references(name, content))
    for name in needed:
        if re.fullmatch(r'samples/[A-Za-z0-9_-]+\.png', name):
            sources[name] = ROOT / name
    missing = {name for name in needed if name not in sources or not sources[name].is_file()}
    if missing - allowed:
        raise ValueError('ファイルが足りません。' + '、'.join(sorted(missing - allowed)))
    if missing:
        print('確認用に省略します。' + '、'.join(sorted(missing)))
    # file:// images taint canvases in some browsers. Embed only the small bundled examples.
    for sample in sorted(needed - missing):
        if sample.startswith('samples/'):
            data = b64encode(sources[sample].read_bytes()).decode('ascii')
            for name in text:
                if name.endswith('.html'):
                    text[name] = text[name].replace(f'src="./{sample}"', f'src="data:image/png;base64,{data}"')

    if OUT.resolve() != OUT:
        raise ValueError('dist-web のリンク先には書き込めません。')
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    for name in sorted(needed - missing):
        target = OUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if name in text:
            target.write_text(text[name], encoding='utf-8', newline='\n')
        else:
            shutil.copyfile(sources[name], target)
    print(f'{OUT.name}/ に {len(needed - missing)} ファイルを作りました。')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--allow-missing', action='append', default=[], metavar='FILE',
                        help='確認用に欠けていてもよいファイル名。複数ある場合は繰り返して指定します。')
    args = parser.parse_args()
    try:
        build(set(args.allow_missing))
    except (OSError, ValueError) as error:
        parser.error(str(error))
