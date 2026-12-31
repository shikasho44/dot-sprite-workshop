"""Assemble the static pages. Run from the repository with python scripts/build_web.py."""

import argparse
from base64 import b64encode
from html.parser import HTMLParser
from html import escape
import json
import sys
from pathlib import Path
import posixpath
import re
import shutil
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from console_messages import message
from localization import CATALOGS, NAMES, render

WEB = ROOT / 'web'
OUT = ROOT / 'dist-web'
SHARED = ('style.css', 'i18n.js', 'sheet.html', 'sheet.js', 'sheet.css', 'pixel-tools.js',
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
    header = header.replace('data-i18n="common.name">', 'data-i18n="web.sheet">')
    sheet = sheet.replace('<main class="desk">', '<main class="desk web">')
    sheet = sheet.replace('</head>', '  <link rel="stylesheet" href="./web.css">\n</head>')
    return sheet[:sheet.index('<header class="masthead">')] + header + sheet[sheet.index('</header>') + 9:]


def motion_page(page, workshop):
    # One panel for both: the workshop shows it in a dialog, the web page shows it in place.
    panel = re.search(r'<dialog id="motion-dialog"[^>]*>(.*?)</dialog>', workshop, re.S)[1]
    panel = re.sub(r'\s*<div class="motion-head">.*?</div>', '', panel, count=1, flags=re.S)
    before, rest = page.split('<!-- MOTION-PANEL -->')
    return before + panel + rest.split('<!-- /MOTION-PANEL -->')[1]


BASE = 'https://fourthplace43.com/tools/dot-sprite-workshop/'


def public_page(source, name, lang):
    def folder(code):
        return '' if code == 'ja' else code + '/'

    parent = '../' if folder(lang) else './'
    slug = '' if name == 'index.html' else name
    page = render(source, lang)
    page = page.replace(BASE + slug + '"', BASE + folder(lang) + slug + '"')
    page = re.sub(r'((?:src|srcset|href|content)=")\./(?![\w-]+\.html)',
                  lambda m: m[1] + parent, page)
    links = []
    switches = []
    for code, native in NAMES.items():
        links.append(f'<link rel="alternate" hreflang="{code}" href="{BASE}{folder(code)}{slug}">')
        if code != lang:
            switches.append(f'<a href="{parent}{folder(code)}{name}" lang="{code}" hreflang="{code}">'
                            f'{escape(native)}</a>')
    links.append(f'<link rel="alternate" hreflang="x-default" href="{BASE}en/{slug}">')
    page = page.replace('</nav>', '  ' + ' '.join(switches) + '\n    </nav>', 1)
    page = page.replace('</head>', '  ' + '\n  '.join(links) + '\n</head>')
    names = escape(json.dumps(NAMES, ensure_ascii=False))
    return page.replace('i18n.js" defer', f'i18n.js" data-web data-languages="{names}" defer')


def build(allowed):
    sources = {name: ROOT / name for name in SHARED}
    for lang in CATALOGS:
        sources[f'locales/{lang}.json'] = ROOT / 'locales' / f'{lang}.json'
    for path in WEB.rglob('*'):
        if path.is_file() and path.suffix in {'.html', '.js', '.css'}:
            name = path.relative_to(WEB).as_posix()
            if name in sources:
                raise ValueError(message('duplicate', name))
            sources[name] = path
    sources['og.png'] = WEB / 'og.png' if (WEB / 'og.png').is_file() else ROOT / 'og.png'
    if not sources['og.png'].is_file():
        sources['og.png'] = ROOT / 'samples/penguin.png'
    text = {name: path.read_text(encoding='utf-8') for name, path in sources.items()
            if path.is_file() and path.suffix in {'.html', '.js', '.css'}}
    if 'sheet.html' in text and 'index.html' in text:
        text['sheet.html'] = web_sheet(text['sheet.html'], text['index.html'])
    text['motion.html'] = motion_page(text['motion.html'], (ROOT / 'index.html').read_text(encoding='utf-8'))

    needed = set(sources) | {'index.html', 'image.html', 'motion.html'}
    for name, content in text.items():
        needed.update(references(name, content))
    needed.discard('locales/offline.js')  # Generated from the final sample set.
    for name in needed:
        if re.fullmatch(r'samples/[A-Za-z0-9_-]+\.png', name):
            sources[name] = ROOT / name
    missing = {name for name in needed if name not in sources or not sources[name].is_file()}
    if missing - allowed:
        raise ValueError(message('missingFiles', ', '.join(sorted(missing - allowed))))
    if missing:
        print(message('skipFiles', ', '.join(sorted(missing))))
    if OUT.resolve() != OUT:
        raise ValueError(message('link'))
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    for name in sorted(needed - missing):
        target = OUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if name.endswith('.html'):
            for lang in CATALOGS:
                dest = target if lang == 'ja' else OUT / lang / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(public_page(text[name], name, lang), encoding='utf-8', newline='\n')
        elif name in text:
            target.write_text(text[name], encoding='utf-8', newline='\n')
        else:
            shutil.copyfile(sources[name], target)
    # Keep file:// support separate so HTTP pages share the original images and JSON.
    samples = {sources[name].name: 'data:image/png;base64,' + b64encode(sources[name].read_bytes()).decode()
               for name in sorted(needed - missing) if name.startswith('samples/')}
    offline = json.dumps({'catalogs': CATALOGS, 'samples': samples}, ensure_ascii=False)
    (OUT / 'locales/offline.js').write_text(f"'use strict';\nglobalThis.workshopOffline = {offline};\n", encoding='utf-8')
    print(message('built', OUT.name, sum(p.is_file() for p in OUT.rglob('*'))))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--allow-missing', action='append', default=[], metavar='FILE',
                        help=message('preview'))
    args = parser.parse_args()
    try:
        build(set(args.allow_missing))
    except (OSError, ValueError) as error:
        parser.error(str(error))
