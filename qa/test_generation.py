"""Model-free checks for the generation endpoints and local history."""

import base64
from email.message import Message
from io import BytesIO
import json
import os
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
with patch.dict(os.environ, SPRITE_DATA=str(ROOT / 'qa')):
    import app
    import projects
    import reference
    import variation

try:
    import torch
except ImportError:
    torch = None


def png(size=(32, 32), mode='RGBA'):
    stream = BytesIO()
    Image.new(mode, size).save(stream, 'PNG')
    return base64.b64encode(stream.getvalue()).decode('ascii')


def post(path, payload):
    body = json.dumps(payload).encode()
    handler = app.Handler.__new__(app.Handler)
    handler.server = SimpleNamespace(server_port=8765)
    handler.path = path
    handler.headers = Message()
    handler.headers['Host'] = 'localhost:8765'
    handler.headers['Content-Type'] = 'application/json'
    handler.headers['Content-Length'] = str(len(body))
    handler.rfile = BytesIO(body)
    handler.send_json = Mock()
    handler.do_POST()
    handler.send_json.assert_called_once()
    return handler.send_json.call_args.args


class GenerationTests(unittest.TestCase):
    def setUp(self):
        # Inherit workspace permissions on Windows, including the sandbox identity.
        directory = ROOT / f'qa-generation-{uuid4().hex}'
        directory.mkdir()
        self.addCleanup(directory.rmdir)
        self.addCleanup((directory / 'projects.sqlite3').unlink, missing_ok=True)
        self.addCleanup((directory / 'projects.sqlite3.before-v0.7.0').unlink, missing_ok=True)
        self.enterContext(patch.object(projects, 'DATA', directory))
        self.enterContext(patch.object(app, 'model_status', return_value=dict.fromkeys(app.MODEL_NEEDS, True)))
        engine = app.Generators()
        engine.device = 'cpu'
        for name, size in app.MODELS.items():
            engine.loaded[name] = Mock(return_value=[Image.new('RGBA', (size, size))] * 4)
        self.enterContext(patch.object(app, 'ENGINE', engine))
        self.enterContext(patch.dict(sys.modules, torch=SimpleNamespace()))
        self.text = {'prompt': 'key', 'model': 'pixelart-50m'}
        self.variation = {'prompt': 'key', 'closeness': 'medium', 'image': png()}

    def test_invalid_seed(self):
        for path, request in [('/generate', self.text), ('/generate-from-image', {'prompt': 'key', 'image': png()}),
                              ('/generate-variation', self.variation)]:
            for value in (None, True, False, -1, 2147483648, 1.0, '1', []):
                with self.subTest(path=path, seed=value):
                    status, result = post(path, dict(request, seed=value))
                    self.assertEqual(status, 400)
                    self.assertIn('番号', result['error'])

    def test_seed_and_compare(self):
        with patch.object(app.secrets, 'randbits', return_value=123) as random:
            for seed in (0, 2147483647):
                status, result = post('/generate', dict(self.text, model='compare', seed=seed))
                self.assertEqual(status, 200)
                self.assertEqual([batch['seed'] for batch in result['batches']], [seed, seed])
                for generator in app.ENGINE.loaded.values():
                    generator.assert_called_with('key', seed)
            random.assert_not_called()
            self.assertEqual(post('/generate', self.text)[1]['seed'], 123)
            random.assert_called_once_with(31)
        with patch.object(app.ENGINE, 'generate_from_image', return_value={}) as edit:
            self.assertEqual(post('/generate-from-image', {'prompt': 'key', 'image': png(), 'seed': 0})[0], 200)
            self.assertEqual(edit.call_args.args[-1], 0)

    def test_batch_and_labels(self):
        for batch in (None, '', '  ', False, 5, 'x' * 81):
            self.assertEqual(post('/generate', dict(self.text, batch=batch))[0], 400)
        for batch in ('a', '回' * 80):
            status, result = post('/generate', dict(self.text, batch=batch, project=1, english='silver key'))
            self.assertEqual(status, 200)
            entry = projects.get_entry(result['history_id'])
            self.assertEqual(entry['label'], '[まとめ] key · pixelart-50m · 英訳を手直し')
            self.assertEqual(entry['data']['batch'], batch)
            self.assertEqual(entry['data']['result']['translation'], 'silver key')
        self.assertEqual(len(projects.list_history(1, None)['entries']), 2)

    def test_variation_validation(self):
        self.assertEqual(post('/generate-variation', dict(self.variation, model='ubanova-16'))[0], 400)
        for value in (None, '', 'close', 0, [], {}):
            self.assertEqual(post('/generate-variation', dict(self.variation, closeness=value))[0], 400)
        for size in ((16, 16), (32, 33), (64, 64)):
            status, result = post('/generate-variation', dict(self.variation, image=png(size)))
            self.assertEqual(status, 422)
            self.assertEqual(result['error'], '似た別案は 32×32 の候補から作れます。')
        for image in ('!', 'AAAA', '画像', png(mode='RGB')):
            status, result = post('/generate-variation', dict(self.variation, image=image))
            self.assertEqual(status, 422)
            self.assertIn('PNG', result['error'])
        app.model_status.return_value['pixelart-50m'] = False
        status, result = post('/generate-variation', self.variation)
        self.assertEqual(status, 422)
        self.assertIn(app.REPAIR_HINT, result['error'])

    def test_variation_and_source_history(self):
        self.assertEqual(variation.START_TIME, {'near': 0.6, 'medium': 0.75, 'far': 0.88})
        for distance in variation.START_TIME:
            request = dict(self.variation, seed=0, closeness=distance, project=1, candidate=2, parent=8)
            status, result = post('/generate-variation', request)
            self.assertEqual(status, 200)
            self.assertEqual(result['variation'], {'closeness': distance})
            self.assertEqual((result['seed'], result['size'], len(result['images'])), (0, 32, 4))
            entry = projects.get_entry(result['history_id'])
            self.assertEqual(entry['label'], 'key · pixelart-50m · 似た別案')
            self.assertEqual(entry['data']['input'], {'data': request['image'], 'candidate': 2, 'parent': 8})

    def test_history_migration(self):
        path = projects.DATA / 'projects.sqlite3'
        backup = projects.DATA / 'projects.sqlite3.before-v0.7.0'
        legacy = projects.HISTORY.replace(' AUTOINCREMENT', '')
        db = sqlite3.connect(path)
        try:
            with db:
                db.execute(projects.PROJECTS)
                db.execute(legacy)
                db.execute(projects.HISTORY_INDEX)
                db.execute("INSERT INTO projects VALUES (1, 'test', 'date')")
                db.execute("INSERT INTO history VALUES (7, 1, 'studio', 'old', 'date', 1, '{}')")
            # Fail after copying and dropping the old table, before commit.
            with patch.object(projects, 'HISTORY_INDEX', 'INVALID SQL'), self.assertRaises(sqlite3.Error):
                projects.list_projects()
            self.assertNotIn('AUTOINCREMENT', db.execute("SELECT sql FROM sqlite_master WHERE name='history'").fetchone()[0])
            self.assertEqual(db.execute('SELECT id, label FROM history').fetchall(), [(7, 'old')])
            self.assertTrue(backup.is_file())
            snapshot = backup.read_bytes()
            with db:
                db.execute("UPDATE history SET label = 'kept'")
            self.assertEqual(projects.get_entry(7)['label'], 'kept')
            self.assertTrue(projects.get_entry(7)['has_motion'])
            db.execute(legacy)
            self.assertEqual(db.execute('SELECT id, label FROM history').fetchall(), [(7, 'kept')])
            self.assertTrue(projects.delete_entry(7))
            self.assertGreater(projects.save_generation(1, 'new', self.text), 7)
            self.assertEqual(backup.read_bytes(), snapshot)
            copy = sqlite3.connect(backup)
            try:
                self.assertEqual(copy.execute('SELECT id, label FROM history').fetchall(), [(7, 'old')])
                self.assertNotIn('AUTOINCREMENT', copy.execute("SELECT sql FROM sqlite_master WHERE name='history'").fetchone()[0])
            finally:
                copy.close()
        finally:
            db.close()

    def test_stale_tab(self):
        old = projects.save_generation(1, 'key', self.text)
        created = projects.get_entry(old)['created']
        self.assertEqual(post(f'/projects/entries/{old}/delete', {'created': created})[0], 200)
        new = projects.save_generation(projects.create_project('other'), 'shield', self.text)
        self.assertGreater(new, old)
        for entry in (old, new):
            for action in ('rename', 'delete'):
                body = {'created': created if entry == old else 'stale', 'label': 'wrong'}
                self.assertEqual(post(f'/projects/entries/{entry}/{action}', body)[0], 404)
        self.assertEqual(projects.get_entry(new)['label'], 'shield · pixelart-50m')
        self.assertFalse((projects.DATA / 'projects.sqlite3.before-v0.7.0').exists())

    def test_edit_solid_subject(self):
        image = Image.new('RGB', (32, 32), 'white')
        ImageDraw.Draw(image).rectangle((6, 6, 25, 25), fill='red')
        request = {'prompt': 'blue', 'image': reference.encode_png(image), 'finish': {'size': 48, 'margin': 3}}
        app.ENGINE.device = 'cuda'
        with patch.dict(sys.modules, torch=Mock()), patch.object(reference, 'redraw', return_value=([], 0)) as edit:
            status, result = post('/generate-from-image', request)
        self.assertEqual(status, 200)
        self.assertEqual(edit.call_args.args[0].size, (20, 20))
        self.assertEqual(result['original'], post('/reference-preview', request)[1]['original'])
        preview = reference.load_input(result['original'])
        self.assertEqual(preview.getbbox(), (3, 3, 45, 45))
        self.assertEqual(preview.getpixel((24, 24)), (255, 0, 0, 255))

    def test_diagonal_outline(self):
        image = Image.new('RGB', (32, 32), 'white')
        ImageDraw.Draw(image).polygon([(16, 3), (29, 16), (16, 29), (3, 16)], outline='black')
        cut = reference.remove_background(image, holes='none')
        colors = dict((color, count) for count, color in cut.getcolors())
        self.assertEqual(colors[(0, 0, 0, 255)], 52)
        self.assertEqual(colors[(255, 255, 255, 255)], 313)
        self.assertEqual(reference.remove_background(image, holes='all').getpixel((13, 13))[3], 0)

    def test_rename_and_delete(self):
        one = projects.save_generation(1, 'key', self.text)
        other = projects.save_generation(1, 'shield', self.text)
        self.assertEqual(projects.list_history(1, None)['entries'][0]['model'], 'pixelart-50m')
        path = f'/projects/entries/{one}'
        for invalid in (None, True, '', ' ', 'x' * 121):
            self.assertEqual(post(path + '/rename', {'label': invalid})[0], 422)
        with patch.object(projects, 'now', return_value='renamed'):
            self.assertEqual(post(path + '/rename', {'label': '鍵' * 120})[0], 200)
        self.assertEqual(projects.list_projects()[0]['updated'], 'renamed')
        self.assertEqual(projects.get_entry(one)['label'], '鍵' * 120)
        self.assertEqual(projects.get_entry(one)['data']['prompt'], 'key')
        with patch.object(projects, 'now', return_value='deleted'):
            self.assertEqual(post(path + '/delete', {})[0], 200)
        self.assertEqual(projects.list_projects()[0]['updated'], 'deleted')
        self.assertIsNone(projects.get_entry(one))
        self.assertEqual(projects.get_entry(other)['label'], 'shield · pixelart-50m')
        self.assertEqual(post(path + '/delete', {})[0], 404)
        self.assertEqual(post(path + '/rename', {'label': '鍵'})[0], 404)


class FlowTests(unittest.TestCase):
    def setUp(self):
        self.image = Image.new('RGBA', (32, 32), (255, 99, 34, 0))
        self.image.putpixel((0, 0), (255, 0, 255, 255))

    def test_pixel_space(self):
        pixels = variation.candidate_pixels(self.image)
        self.assertEqual(pixels.shape, (4, 32, 32))
        self.assertEqual(pixels[:, 0, 0].tolist(), [1, -1, 1, 1])
        self.assertEqual(pixels[:, 0, 1].tolist(), [0, 0, 0, -1])

    @unittest.skipIf(torch is None, 'torch がありません')
    def test_flow_start_and_zero_time(self):
        ctx = torch.ones(4, 1, 1)
        calls = []

        def model(x, t, context, mask, pooled):
            calls.append((x.clone(), t.clone()))
            return torch.zeros_like(x)

        original = torch.from_numpy(variation.candidate_pixels(self.image))
        for time in (0., .45, .6, .75):
            calls.clear()
            result = variation.sample_variation(
                model, ctx, ctx, ctx, ctx, ctx, ctx, image=self.image, t0=time,
                steps=2, cfg=4, generator=torch.Generator().manual_seed(9), cfg_interval=(0., .4))
            noise = torch.randn(4, 4, 32, 32, generator=torch.Generator().manual_seed(9))
            expected = (1 - time) * original + time * noise
            self.assertEqual(result.shape, (4, 4, 32, 32))
            torch.testing.assert_close(calls[0][0][:4], expected)
            torch.testing.assert_close(result, expected.clamp(-1, 1))
            if time == 0:
                torch.testing.assert_close(result, original.expand_as(result))
            else:
                self.assertEqual([len(x) for x, t in calls], [4, 8, 8])
                self.assertAlmostEqual(calls[0][1][0].item(), time)


if __name__ == '__main__':
    unittest.main()
