"""Shared locale discovery, first paint and backwards-compatible API errors."""

from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
import re


LOCALES = Path(__file__).resolve().parent / 'locales'
CATALOGS = {p.stem: json.loads(p.read_text(encoding='utf-8')) for p in sorted(LOCALES.glob('*.json'))
            if re.fullmatch(r'[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*', p.stem)}
NAMES = {tag: messages['common.native'] for tag, messages in CATALOGS.items()}


def language(preferences):
    for tag in preferences:
        tag = tag.lower()
        while tag:
            for name in NAMES:
                if name.lower() == tag:
                    return name
            tag = tag.rpartition('-')[0]
    return 'en'


def messages(lang):
    return {**CATALOGS['ja'], **CATALOGS['en'], **CATALOGS[lang]}


def ja(key, **values):
    if 'models' in values:
        values['models'] = ja('common.list').join(
            ja('app.translator') if name == 'translation' else name for name in values['models'])
    return CATALOGS['ja'][key].format(**values)


class MessageError(ValueError):
    def __init__(self, code, **values):
        self.code = code
        self.values = values
        super().__init__(ja(code, **values))

    def response(self):
        return {'error': str(self), 'code': self.code, 'vars': self.values}


def failure(code, **values):
    return MessageError(code, **values).response()


def error_response(exc):
    return exc.response() if isinstance(exc, MessageError) else failure('error.invalid')


class Page(HTMLParser):
    """Replace only marked text nodes and attributes, keeping controls intact."""

    def __init__(self, catalog):
        super().__init__()
        self.catalog = catalog
        self.stack = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        raw = self.get_starttag_text()
        for pair in fields.get('data-i18n-attr', '').split():
            name, key = pair.split(':')
            value = escape(self.catalog[key]).replace('\n', '&#10;')
            raw = re.sub(fr' {re.escape(name)}="[^"]*"', lambda _: f' {name}="{value}"', raw)
        self.parts.append(raw)
        if tag not in ('input', 'link', 'meta', 'img', 'br', 'source'):
            self.stack.append((fields.get('data-i18n'), fields.get('data-i18n-count')))

    def handle_endtag(self, tag):
        self.stack.pop()
        self.parts.append(f'</{tag}>')

    def handle_data(self, data):
        key, count = self.stack[-1] if self.stack else (None, None)
        if key and data.strip():
            value = self.catalog[key]
            if count is not None:
                if isinstance(value, dict):
                    value = value['one' if count == '1' else 'other']
                value = value.replace('{count}', count)
            if key == 'web.rights':
                before, after = value.split('{terms}')
                value = before if self.parts[-1] != '</a>' else after
            data = data.replace(data.strip(), value)
        self.parts.append(escape(data, quote=False))

    def handle_decl(self, decl):
        self.parts.append(f'<!{decl}>')

    def handle_comment(self, comment):
        self.parts.append(f'<!--{comment}-->')


def render(page, lang):
    parser = Page(messages(lang))
    parser.feed(page)
    parser.close()
    return ''.join(parser.parts).replace('<html lang="ja">', f'<html lang="{lang}">')

