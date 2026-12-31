"""Run both released sprite generators on this PC."""

import argparse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
from time import perf_counter
import webbrowser
from urllib.parse import parse_qs, urlsplit

import projects
from variation import START_TIME, decode_candidate, sample_variation

from runtime_paths import ROOT as HERE, PIXEL, UBA, TRANSLATION, choose_device
MODELS = {'pixelart-50m': 32, 'ubanova-16': 16}
COMPARE = 'compare'
REFERENCE = 'reference'
REPAIR_HINT = 'Diagnose.cmd を開き、診断のあとで R を選ぶと、足りないファイルだけを取得します。'
# Folders in model-integrity.json, and where this install actually loads each from.
MODEL_FOLDERS = {
    'pixelart-50m/models/clip_text': PIXEL / 'models/clip_text',
    'pixelart-50m': PIXEL,
    'ubanova-16': UBA,
    'translation': TRANSLATION,
}
MODEL_NEEDS = {
    'pixelart-50m': ('pixelart-50m', 'pixelart-50m/models/clip_text'),
    'ubanova-16': ('ubanova-16', 'pixelart-50m/models/clip_text'),
    'translation': ('translation',),
}
MODEL_LABELS = {'pixelart-50m': 'pixelart-50m', 'ubanova-16': 'UbaNova-16', 'translation': '日英翻訳'}
JAPANESE = re.compile(r'[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f々]')
os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['TRANSFORMERS_OFFLINE'] = '1'
sys.dont_write_bytecode = True
sys.path[:0] = [str(PIXEL), str(UBA)]


def model_status():
    """Report which base models are installed, by file presence and size (no hashing)."""
    integrity = json.loads((HERE / 'model-integrity.json').read_text(encoding='utf-8'))
    complete = dict.fromkeys(MODEL_FOLDERS, True)
    for key, spec in integrity.items():
        # Longest folder first, so clip_text files are not counted as pixelart-50m.
        folder = next((name for name in MODEL_FOLDERS if key.startswith(name + '/')), None)
        if folder is None:
            continue
        try:
            ok = (MODEL_FOLDERS[folder] / key[len(folder) + 1:]).stat().st_size == spec['size']
        except OSError:
            ok = False
        complete[folder] = complete[folder] and ok
    return {name: all(complete[folder] for folder in needs) for name, needs in MODEL_NEEDS.items()}


def require_models(names):
    status = model_status()
    missing = [MODEL_LABELS[name] for name in names if not status[name]]
    if missing:
        raise ValueError(f'{"・".join(missing)}のモデルがこのPCに見つかりません。{REPAIR_HINT}')


class Generators:
    def __init__(self):
        self.loaded = {}
        self.lock = threading.Lock()
        self.translator = None
        self.device = None

    def use_device(self, torch):
        if self.device is None:
            self.device = choose_device(torch)
        return self.device

    def translate(self, prompt, torch, english=None):
        if english:
            # The user corrected the shown translation. Use it as-is.
            return english, english, 0
        if not JAPANESE.search(prompt):
            return prompt, None, 0
        require_models(['translation'])
        started = perf_counter()
        if self.translator is None:
            from transformers import MarianMTModel, MarianTokenizer

            tokenizer = MarianTokenizer.from_pretrained(TRANSLATION, local_files_only=True)
            model = MarianMTModel.from_pretrained(TRANSLATION, local_files_only=True).to(self.device).eval()
            self.translator = tokenizer, model
        tokenizer, model = self.translator
        tokens = tokenizer(prompt, return_tensors='pt').to(self.device)
        with torch.inference_mode():
            output = model.generate(**tokens, max_new_tokens=128)
        translated = tokenizer.decode(output[0], skip_special_tokens=True).strip().rstrip('.。')
        translated = re.sub(r'^(?:a|an|the)\s+', '', translated, flags=re.IGNORECASE)
        if not translated or JAPANESE.search(translated):
            raise ValueError('英訳できませんでした。説明を短くするか、英語で入力してください。')
        return translated, translated, perf_counter() - started

    def load_pixelart(self, torch):
        from safetensors.torch import load_file
        from pixelart.model import UNet, sample
        from pixelart.postprocess import to_rgba_u8
        from pixelart.text import TextEncoder, caption_for_prompt

        runtime = PIXEL
        cfg = json.loads((runtime / 'config.json').read_text(encoding='utf-8'))
        model = UNet(**cfg['model_cfg']).to(self.device).eval()
        model.load_state_dict(load_file(runtime / 'model.safetensors'))
        encoder = TextEncoder(self.device, cfg['text_encoder'])
        defaults = cfg['sampler_defaults']

        def generate(prompt, seed, source=None, closeness=None):
            tok, mask, pool = (x.to(self.device) for x in encoder.encode([caption_for_prompt(prompt)] * 4))
            ntok, nmask, npool = (x.to(self.device) for x in encoder.encode(['']))
            noise = torch.Generator(device=self.device).manual_seed(seed)
            sampler = sample if source is None else sample_variation
            options = {} if source is None else {'image': source, 't0': START_TIME[closeness]}
            result = sampler(model, tok.float(), mask, pool.float(), ntok.float().expand(4, -1, -1),
                             nmask.expand(4, -1), npool.float().expand(4, -1), steps=defaults['steps'],
                             cfg=defaults['cfg'], cfg_interval=tuple(defaults['cfg_interval']),
                             generator=noise, **options)
            return to_rgba_u8(result.cpu())

        return generate

    def load_ubanova(self):
        import infer

        infer.CLIP_MODEL_NAME = str(PIXEL / 'models/clip_text')
        engine = infer.SpriteGenerator(str(UBA / 'model.pt'), str(UBA / 'palette.npy'), device=self.device)
        return lambda prompt, seed: engine.generate(prompt, n=4, seed=seed)

    def generate(self, key, prompt, english=None, seed=None, *, source=None, closeness=None):
        require_models(list(MODELS) if key == COMPARE else [key])
        with self.lock:
            import torch

            self.use_device(torch)
            prompt, translation, translation_seconds = self.translate(prompt, torch, english)
            if seed is None:
                seed = secrets.randbits(31)
            if key == COMPARE:
                result = {'model': COMPARE, 'batches': [self.generate_batch(name, prompt, seed, torch) for name in MODELS]}
            elif source is not None:
                result = self.generate_batch(key, prompt, seed, torch, source, closeness)
                result['variation'] = {'closeness': closeness}
            else:
                result = self.generate_batch(key, prompt, seed, torch)
            return {**result, 'translation': translation, 'translation_seconds': translation_seconds,
                    'translation_edited': bool(english)}

    def generate_batch(self, key, prompt, seed, torch, *variation):
        load_start = perf_counter()
        cold = key not in self.loaded
        if cold:
            self.loaded[key] = self.load_pixelart(torch) if key == 'pixelart-50m' else self.load_ubanova()
        if self.device == 'cuda':
            torch.cuda.synchronize()
        ready = perf_counter()
        images = self.loaded[key](prompt, seed, *variation)
        if self.device == 'cuda':
            torch.cuda.synchronize()
        elapsed = perf_counter() - ready
        size = MODELS[key]
        if len(images) != 4 or any(im.mode != 'RGBA' or im.size != (size, size) for im in images):
            raise RuntimeError('Unexpected sprite count or format')
        encoded = []
        for image in images:
            with BytesIO() as data:
                image.save(data, format='PNG')
                encoded.append(base64.b64encode(data.getvalue()).decode('ascii'))
        return {'model': key, 'size': size, 'seed': seed, 'seconds': elapsed,
                'load_seconds': ready - load_start if cold else 0, 'images': encoded}

    @staticmethod
    def finish_summary(finish):
        palette = finish['palette']
        return {'size': finish['size'], 'margin': finish['margin'], 'colors': finish['colors'],
                'palette': ['#%02x%02x%02x' % rgb for rgb in palette] if palette else None}

    def reference_preview(self, raw, finish):
        from reference import encode_png, load_input, remove_background, sprite

        return {'model': REFERENCE, 'size': finish['size'], 'seed': secrets.randbits(31),
                'finish': self.finish_summary(finish),
                'original': encode_png(sprite(remove_background(load_input(raw)), **finish)), 'images': []}

    def generate_from_image(self, prompt, raw, english, finish, seed=None):
        from reference import encode_png, load_input, redraw, remove_background, sprite

        image = remove_background(load_input(raw))
        original = encode_png(sprite(image, **finish))
        with self.lock:
            import torch

            if self.use_device(torch) != 'cuda':
                raise ValueError('AIでの描き直しにはCUDA対応のNVIDIA GPUが必要です。変換見本はCPUでも作れます。')
            # Short Japanese edit requests often omit the verb (e.g. 金色に).
            request = prompt + 'してください' if prompt.endswith('に') else prompt
            instruction, translation, translation_seconds = self.translate(request, torch, english)
            # The edit process owns the GPU until all four candidates are ready.
            self.loaded.clear()
            self.translator = None
            torch.cuda.empty_cache()
            if seed is None:
                seed = secrets.randbits(31)
            images, seconds = redraw(image, instruction, seed, finish)
        return {'model': REFERENCE, 'size': finish['size'], 'seed': seed, 'seconds': seconds,
                'finish': self.finish_summary(finish),
                'translation': translation, 'translation_seconds': translation_seconds,
                'translation_edited': bool(english), 'original': original, 'images': images}


ENGINE = Generators()
WORKSHOP_CSP = "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'"
# The bundled Studio uses inline style attributes, a <style> block in its guide, and blob: URLs
# for video input. Scripts stay limited to this origin.
STUDIO_CSP = ("default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
              "media-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'")
PAGES = {
    '/': (HERE / 'index.html', 'text/html; charset=utf-8'),
    '/sheet.html': (HERE / 'sheet.html', 'text/html; charset=utf-8'),
    '/sheet.css': (HERE / 'sheet.css', 'text/css; charset=utf-8'),
    '/sheet.js': (HERE / 'sheet.js', 'text/javascript; charset=utf-8'),
    '/pixel-tools.js': (HERE / 'pixel-tools.js', 'text/javascript; charset=utf-8'),
    '/style.css': (HERE / 'style.css', 'text/css; charset=utf-8'),
    '/app.js': (HERE / 'app.js', 'text/javascript; charset=utf-8'),
    '/batch.js': (HERE / 'batch.js', 'text/javascript; charset=utf-8'),
    '/motion.js': (HERE / 'motion.js', 'text/javascript; charset=utf-8'),
    '/handoff.js': (HERE / 'handoff.js', 'text/javascript; charset=utf-8'),
    '/workshop-link.js': (HERE / 'workshop-link.js', 'text/javascript; charset=utf-8'),
    '/project-api.js': (HERE / 'project-api.js', 'text/javascript; charset=utf-8'),
    '/project-panel.js': (HERE / 'project-panel.js', 'text/javascript; charset=utf-8'),
    '/studio-link.js': (HERE / 'studio-link.js', 'text/javascript; charset=utf-8'),
    '/studio-link.css': (HERE / 'studio-link.css', 'text/css; charset=utf-8'),
    '/favicon.svg': (HERE / 'favicon.svg', 'image/svg+xml'),
    '/favicon.ico': (HERE / 'favicon.svg', 'image/svg+xml'),
    **{f'/sample/{i}.png': (HERE / f'samples/chest_{i}.png', 'image/png') for i in range(1, 5)},
}


class Handler(BaseHTTPRequestHandler):
    def allowed_host(self):
        return self.headers.get('Host') in {f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}'}

    def send_data(self, status, data, mime, filename=None, csp=WORKSHOP_CSP):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if filename:
            self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
        self.send_header('Content-Security-Policy', csp)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def send_json(self, status, data):
        self.send_data(status, json.dumps(data, ensure_ascii=False).encode(), 'application/json; charset=utf-8')

    def do_GET(self):
        if not self.allowed_host():
            self.send_error(403)
        elif self.path == '/health':
            self.send_json(200, {'app': 'pixel-sprite-maker'})
        elif self.path == '/projects' or self.path.startswith('/projects/'):
            self.get_projects()
        elif self.path == '/capabilities':
            from motion import studio_cli
            from reference import editing_available

            image_edit = editing_available()
            if image_edit:
                import torch

                image_edit = torch.cuda.is_available()
            self.send_json(200, {'image_edit': image_edit, 'studio_cli': studio_cli() is not None,
                                 'models': model_status(), 'repair_hint': REPAIR_HINT})
        elif self.path.startswith('/studio/'):
            from studio_mount import studio_asset

            asset = studio_asset(self.path)
            if asset is None:
                self.send_error(404, 'Pixel Motion Studio browser asset not found')
            else:
                self.send_data(200, *asset, csp=STUDIO_CSP)
        elif self.path in PAGES:
            path, mime = PAGES[self.path]
            try:
                data = path.read_bytes()
            except OSError:
                self.send_error(404)
                return
            self.send_data(200, data, mime)
        else:
            self.send_error(404)

    # Browsers and preview panes probe pages with HEAD. Same headers as GET, no body.
    do_HEAD = do_GET

    def do_POST(self):
        if not self.allowed_host() or self.headers.get('Origin', f'http://{self.headers.get("Host")}') != f'http://{self.headers.get("Host")}':
            self.send_error(403)
            return
        if self.path in {'/motion-preview', '/motion-export', '/motion-frames'}:
            self.do_motion()
            return
        action = re.fullmatch(r'/projects/entries/([1-9][0-9]{0,17})/(rename|delete)', self.path)
        if self.path in {'/projects', '/projects/studio'} or action:
            self.post_projects(action)
            return
        if self.path not in {'/generate', '/generate-variation', '/generate-from-image', '/reference-preview'}:
            self.send_error(404)
            return
        variation = self.path == '/generate-variation'
        image_mode = self.path in {'/generate-from-image', '/reference-preview'}
        preview_only = self.path == '/reference-preview'
        try:
            size = int(self.headers.get('Content-Length', '0'))
            limit = 14 * 1024 * 1024 if image_mode or variation else 4096
            if self.headers.get_content_type() != 'application/json' or not 0 < size <= limit:
                raise ValueError()
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError()
            model, prompt = payload.get('model'), payload.get('prompt')
            seed = payload.get('seed')
            if 'seed' in payload and (type(seed) is not int or not 0 <= seed <= 2147483647):
                self.send_json(400, {'error': '番号は0〜2147483647の整数で指定してください。'})
                return
            batch = payload.get('batch')
            if 'batch' in payload and (self.path != '/generate' or not isinstance(batch, str)
                                       or not 1 <= len(batch.strip()) <= 80):
                self.send_json(400, {'error': 'まとめて作る回の名前は1〜80文字で指定してください。'})
                return
            if not preview_only and (not isinstance(prompt, str) or not 1 <= len(prompt.strip()) <= 200):
                raise ValueError()
            english = payload.get('english')
            if english is not None:
                if (preview_only or not isinstance(english, str) or not 1 <= len(english.strip()) <= 200
                        or JAPANESE.search(english)):
                    self.send_json(400, {'error': '英訳は英語で1〜200文字にしてください。'})
                    return
                english = english.strip()
            if variation:
                if model is not None and model != 'pixelart-50m':
                    self.send_json(400, {'error': '似た別案はpixelart-50mの候補から作れます。'})
                    return
                closeness = payload.get('closeness')
                if not isinstance(closeness, str) or closeness not in START_TIME:
                    self.send_json(400, {'error': '近さは「近い」「ふつう」「遠い」から選んでください。'})
                    return
                image = payload.get('image')
                if not isinstance(image, str) or not image:
                    self.send_json(400, {'error': '似た別案の元になる候補を選んでください。'})
                    return
            elif image_mode:
                image = payload.get('image')
                if not isinstance(image, str) or not image:
                    raise ValueError()
                from reference import ReferenceError as FinishError, parse_finish

                try:
                    finish = parse_finish(payload.get('finish'))
                except FinishError as exc:
                    self.send_json(400, {'error': str(exc)})
                    return
            elif not isinstance(model, str) or (model not in MODELS and model != COMPARE):
                raise ValueError()
        except ValueError:
            message = '10 MB以下の画像を選び、指示を1〜200文字で入力してください。' if image_mode else 'モデルを選び、文章を1〜200文字で入力してください。'
            self.send_json(400, {'error': message})
            return
        try:
            if preview_only:
                result = ENGINE.reference_preview(image, finish)
            elif variation:
                result = ENGINE.generate('pixelart-50m', prompt.strip(), english, seed,
                                         source=decode_candidate(image), closeness=closeness)
                if payload.get('translation_edited') is False:
                    result['translation_edited'] = False
            elif image_mode:
                result = ENGINE.generate_from_image(prompt.strip(), image, english, finish, seed)
            else:
                result = ENGINE.generate(model, prompt.strip(), english, seed)
        except ValueError as exc:
            self.send_json(422, {'error': str(exc)})
            return
        except Exception as exc:
            print(f'Generation failed: {exc}', file=sys.stderr, flush=True)
            self.send_json(500, {'error': '生成に失敗しました。起動ウィンドウのログを確認してから、もう一度お試しください。'
                                          '続くときは Diagnose.cmd でPythonとモデルの状態を確かめられます。'})
            return
        if 'project' in payload:
            try:
                original = {'data': image, 'name': payload.get('image_name')} if image_mode else None
                if variation:
                    original = {'data': image}
                    for key, maximum in [('candidate', 4), ('parent', 10**18 - 1)]:
                        value = payload.get(key)
                        if type(value) is int and 1 <= value <= maximum:
                            original[key] = value
                result['history_id'] = projects.save_generation(
                    payload['project'], prompt.strip() if isinstance(prompt, str) else '', result, original, batch)
            except (ValueError, OSError, sqlite3.Error) as exc:
                print(f'Could not save generation: {exc}', file=sys.stderr, flush=True)
                result['history_error'] = '候補を作成しました。履歴に保存できなかったので、必要なPNGを保存してください。'
        self.send_json(200, result)

    def get_projects(self):
        url = urlsplit(self.path)
        try:
            history = re.fullmatch(r'/projects/([1-9][0-9]{0,17})/history', url.path)
            entry = re.fullmatch(r'/projects/entries/([1-9][0-9]{0,17})', url.path)
            if url.path == '/projects':
                self.send_json(200, projects.list_projects())
            elif history:
                raw = parse_qs(url.query).get('before', [''])[0]
                if raw and not re.fullmatch(r'[1-9][0-9]{0,17}', raw):
                    raise ValueError()
                self.send_json(200, projects.list_history(int(history[1]), int(raw) if raw else None))
            elif entry:
                item = projects.get_entry(int(entry[1]))
                self.send_json(200 if item else 404, item or {'error': '保存した作業が見つかりません。'})
            else:
                self.send_error(404)
        except ValueError:
            self.send_json(400, {'error': '履歴の番号を確認してください。'})
        except (OSError, sqlite3.Error):
            self.send_json(500, {'error': '履歴を開けません。dataフォルダの権限を確認してください。'})

    def post_projects(self, action=None):
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if action and action[2] == 'delete' and size == 0:
                self.edit_entry(action, {})
                return
            limit = projects.MAX_STUDIO_BYTES if self.path == '/projects/studio' else 4096
            if self.headers.get_content_type() != 'application/json' or not 0 < size <= limit:
                self.send_json(413, {'error': '保存できるデータ量を超えています。コマ数か画像サイズを減らしてください。'})
                return
            request = json.loads(self.rfile.read(size))
            if not isinstance(request, dict):
                raise ValueError('保存する内容を確認してください。')
            if action:
                self.edit_entry(action, request)
                return
            if self.path == '/projects':
                new_id = projects.create_project(request.get('name'))
            else:
                new_id = projects.save_studio(request)
            self.send_json(201, {'id': new_id})
        except ValueError as exc:
            self.send_json(422, {'error': str(exc)})
        except (OSError, sqlite3.Error):
            self.send_json(500, {'error': '保存できません。dataフォルダの書き込み権限と空き容量を確認してください。'})

    def edit_entry(self, action, request):
        entry = int(action[1])
        if action[2] == 'rename':
            updated = projects.rename_entry(entry, request.get('label'))
        else:
            updated = projects.delete_entry(entry)
        if updated:
            self.send_json(200, {'id': entry})
        else:
            self.send_json(404, {'error': '保存した作業が見つかりません。'})

    def do_motion(self):
        from motion import frame_sequence, motion_frames, preview, studio_zip

        try:
            size = int(self.headers.get('Content-Length', '0'))
            if self.headers.get_content_type() != 'application/json' or not 0 < size <= 104_000:
                raise ValueError()
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError()
        except ValueError:
            self.send_json(400, {'error': 'PNGと範囲指定を確認してください。'})
            return
        try:
            frames = motion_frames(payload)
            if self.path == '/motion-export':
                data = studio_zip(frames)
                self.send_data(200, data, 'application/zip', 'pixel-motion-studio.zip')
            elif self.path == '/motion-frames':
                self.send_json(200, frame_sequence(frames))
            else:
                self.send_json(200, preview(frames))
        except ValueError as exc:
            self.send_json(422, {'error': str(exc)})
        except Exception as exc:
            print(f'Motion failed: {exc}', file=sys.stderr, flush=True)
            self.send_json(500, {'error': 'モーションを書き出せませんでした。起動ウィンドウを確認してください。'})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--open', action='store_true')
    args = parser.parse_args()
    url = f'http://127.0.0.1:{args.port}/'
    try:
        server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    except OSError:
        if args.open:
            from urllib.request import urlopen

            try:
                with urlopen(url + 'health', timeout=2) as response:
                    if json.load(response) == {'app': 'pixel-sprite-maker'}:
                        webbrowser.open(url)
                        return
            except (OSError, ValueError):
                pass
        raise
    with server:
        print(f'Pixel Sprite Maker: {url}', flush=True)
        if args.open:
            threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == '__main__':
    main()
