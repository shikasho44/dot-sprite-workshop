"""Locale checks without a browser, real model files or a running server."""

from base64 import b64encode
from io import BytesIO
import json
import os
from pathlib import Path
import shutil
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
with patch.dict(os.environ, SPRITE_DATA=str(ROOT / 'qa')):
    import app
    import projects
    import localization
    from scripts import build_web


class LocaleTests(unittest.TestCase):
    def scratch(self):
        # Inherit the workspace ACL on Windows.
        directory = ROOT / 'qa' / f'localization-{uuid4().hex}'
        directory.mkdir()
        self.addCleanup(shutil.rmtree, directory)
        return directory

    def get(self, path, accept='en-US', cookie=''):
        handler = app.Handler.__new__(app.Handler)
        handler.path = path
        handler.server = SimpleNamespace(server_port=8765)
        handler.headers = {'Host': 'localhost:8765', 'Accept-Language': accept, 'Cookie': cookie}
        handler.send_data = Mock()
        handler.do_GET()
        status, body, mime = handler.send_data.call_args.args
        self.assertEqual(status, 200)
        return body.decode('utf-8')

    def test_first_paint(self):
        for path in ('/', '/sheet.html'):
            english = self.get(path)
            self.assertIn('<html lang="en">', english)
            self.assertIn('data-languages=', english)
            self.assertNotIn('ドット絵工房', english)
            self.assertIn('<html lang="ja">', self.get(path, 'ja-JP'))
            self.assertIn('<html lang="ja">', self.get(path, cookie='workshop-lang=ja'))
        self.assertIn('Generate 4 candidates', self.get('/'))
        self.assertIn('>16 colors</option>', self.get('/'))
        self.assertNotIn('{count}', self.get('/'))
        self.assertIn('Gold key&#10;Silver shield', self.get('/'))
        for tag, catalog in localization.CATALOGS.items():
            self.assertEqual(json.loads(self.get(f'/locales/{tag}.json')), catalog)

    def test_errors(self):
        handler = app.Handler.__new__(app.Handler)
        handler.path = '/generate'
        handler.server = SimpleNamespace(server_port=8765)
        handler.headers = Mock()
        handler.headers.get.side_effect = {'Host': 'localhost:8765', 'Content-Length': '11'}.get
        handler.headers.get_content_type.return_value = 'application/json'
        handler.rfile = BytesIO(b'{"seed":-1}')
        handler.send_json = Mock()
        handler.do_POST()
        status, error = handler.send_json.call_args.args
        self.assertEqual(status, 400)
        self.assertEqual(error, {'error': localization.ja('error.seed'), 'code': 'error.seed', 'vars': {}})
        with patch.object(app, 'model_status', return_value={'translation': False}):
            with self.assertRaises(localization.MessageError) as caught:
                app.require_models(['translation'])
        response = caught.exception.response()
        self.assertIn('日英翻訳', response['error'])
        self.assertEqual(response['vars'], {'models': ['translation']})

    def test_history(self):
        with patch.object(projects, 'DATA', self.scratch()):
            projects.save_entry(1, 'generation', '旧名', {'result': {'model': 'compare'}})
            entry = projects.save_generation(1, '鍵', {'model': 'pixelart-50m', 'translation_edited': True,
                                                     'variation': {'closeness': 'near'}}, batch='batch-1')
            recent, old = projects.list_history(1, None)['entries']
            self.assertIsNone(old['title'])
            self.assertEqual(old['label'], '旧名')
            self.assertEqual(recent['title'], {'kind': 'generation', 'model': 'pixelart-50m', 'prompt': '鍵',
                                               'batch': True, 'edited': True, 'variation': True})
            self.assertTrue(projects.rename_entry(entry, 'My key'))
            renamed = projects.list_history(1, None)['entries'][0]
            self.assertEqual(renamed['label'], 'My key')
            self.assertIsNone(renamed['title'])
            self.assertEqual(projects.get_entry(entry)['data']['prompt'], '鍵')
            image = b64encode((ROOT / 'samples/chest_1.png').read_bytes()).decode()
            payload = {'project': 1, 'files': [{'name': 'example.png', 'data': image}], 'label': 'My sprite'}
            custom = projects.save_studio(payload)
            self.assertIsNone(projects.get_entry(custom)['data']['title'])
            candidate = projects.save_studio(dict(payload, title_kind='candidate'))
            self.assertEqual(projects.get_entry(candidate)['data']['title'],
                             {'kind': 'candidate', 'count': 1, 'name': 'example.png'})

    def test_partial_locale(self):
        with patch.dict(localization.CATALOGS, {'es-419': {'common.native': 'Español', 'app.results': 'Candidatos'}}), \
                patch.dict(localization.NAMES, {'es-419': 'Español'}):
            page = self.get('/', 'es-419,en;q=0.9')
            self.assertIn('<html lang="es-419">', page)
            self.assertIn('>Candidatos</h2>', page)
            self.assertIn('>Generate 4 candidates</button>', page)

    def test_web(self):
        with patch.object(build_web, 'OUT', self.scratch() / 'web'):
            build_web.build(set())
            out = build_web.OUT
            self.assertEqual((out / 'og.png').read_bytes(), (build_web.WEB / 'og.png').read_bytes())
            is_file = Path.is_file
            with patch.object(Path, 'is_file', lambda p: p != build_web.WEB / 'og.png' and is_file(p)):
                with self.assertRaisesRegex(ValueError, 'og.png'):
                    build_web.build(set())
            self.assertTrue((out / 'locales/offline.js').is_file())
            self.assertEqual({p.suffix for p in (out / 'en').iterdir()}, {'.html'})
            for name in ('index.html', 'sheet.html', 'image.html', 'motion.html'):
                slug = '' if name == 'index.html' else name
                for folder, tag in [('', 'ja'), ('en/', 'en')]:
                    html = (out / folder / name).read_text(encoding='utf-8')
                    self.assertIn(f'<html lang="{tag}">', html)
                    url = build_web.BASE + folder + slug
                    self.assertIn(f'rel="canonical" href="{url}"', html)
                    self.assertIn(f'property="og:url" content="{url}"', html)
                    self.assertIn(f'hreflang="x-default" href="{build_web.BASE}en/{slug}"', html)
                    for code in ('ja', 'en'):
                        self.assertIn(f'rel="alternate" hreflang="{code}"', html)
                    self.assertIn('<meta name="description"', html)
                    self.assertIn('property="og:description"', html)
                    if tag == 'en':
                        self.assertNotRegex(html.replace('日本語', ''), r'[ぁ-龠]')
                        self.assertIn('src="../i18n.js"', html)
                    for asset in build_web.references(folder + name, html):
                        self.assertTrue((out / asset).is_file(), asset)


if __name__ == '__main__':
    unittest.main()
