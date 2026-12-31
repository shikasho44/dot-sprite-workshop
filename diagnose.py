"""Check an installation without starting the browser or contacting any server."""

import argparse
from importlib.metadata import PackageNotFoundError, version
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys

from console_messages import message
from runtime_paths import COMFY, DATA, EDIT_ASSETS, PIXEL, ROOT, TRANSLATION, UBA
from setup_models import BASE, DOWNLOADS, EDIT, fetch_models, model_inventory


LOCATIONS = {'pixelart-50m': PIXEL, 'ubanova-16': UBA,
             'pixelart-50m/models/clip_text': PIXEL / 'models/clip_text',
             'translation': TRANSLATION, 'image-edit': EDIT_ASSETS}
STATUS = {'ok': message('ok'), 'missing': message('missing'), 'damaged': message('damaged')}


def run_probe(args):
    try:
        return subprocess.run(args, capture_output=True, encoding='utf-8', errors='replace',
                              timeout=15, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None


def gpu_status():
    cards = run_probe(['nvidia-smi', '--query-gpu=name,memory.total,driver_version', '--format=csv,noheader'])
    names = cards.stdout.strip() if cards and cards.returncode == 0 else ''
    then = ('import json, torch; a=torch.cuda.is_available(); '
            'print(json.dumps({"build":str(torch.__version__), "cuda":bool(a)}))')
    probe = run_probe([sys.executable, '-X', 'utf8', '-c', then])
    if probe and probe.returncode == 0:
        runtime = json.loads(probe.stdout.strip().splitlines()[-1])
        if runtime['cuda']:
            verify = run_probe([sys.executable, '-c', "import torch; torch.empty(1, device='cuda')"])
            runtime['cuda'] = bool(verify and verify.returncode == 0)
        return names, runtime
    return names, None


def free_space(path):
    actual = path.resolve()
    while not actual.exists() and actual != actual.parent:
        actual = actual.parent
    return shutil.disk_usage(actual).free


def size_text(byte_count):
    if byte_count >= 1024**3:
        return f'{byte_count / 1024**3:.2f} GiB'
    if byte_count >= 1024**2:
        return f'{byte_count / 1024**2:.1f} MiB'
    if byte_count >= 1024:
        return f'{byte_count / 1024:.1f} KiB'
    return f'{byte_count} B'


def missing_packages():
    needed = ['torch']
    needed.extend(line.split('==', 1)[0].split('[', 1)[0] for line in
                  (ROOT / 'requirements.txt').read_text(encoding='utf-8').splitlines()
                  if line and not line.startswith('#'))
    missing = []
    for package in needed:
        try:
            version(package)
        except PackageNotFoundError:
            missing.append(package)
    return missing


def check_models(label, rows):
    missing = [row for row in rows if row[-1] != 'ok']
    print(message('verified', label, len(rows) - len(missing), len(rows)))
    for row in missing:
        print(f'  [{STATUS[row[-1]]}] {row[2]}/{row[3]}')
    bytes_left = sum(row[-2]['size'] for row in missing)
    print(message('size', size_text(bytes_left)))
    return bytes_left


def diagnose():
    bits = struct.calcsize('P') * 8
    print(message('version', sys.version.split()[0], bits, sys.executable))
    if bits != 64 or sys.version_info[:2] != (3, 12):
        print(message('needPython'))
    print(message('log', ROOT / "setup-log.txt"))
    if os.environ.get('LOCALAPPDATA'):
        fallback = Path(os.environ['LOCALAPPDATA']) / 'DotSpriteWorkshop' / 'setup-log.txt'
        if fallback.is_file():
            print(message('alternate', fallback))
    missing = missing_packages()
    print(message('absent', ', '.join(missing)) if missing else message('installed'))
    cards, runtime = gpu_status()
    print('\n[GPU]')
    print(message('cards', cards.replace('\n', '\n  ') or message('notDetected')))
    if not cards and sys.platform == 'win32':
        adapters = run_probe(['powershell', '-NoProfile', '-Command',
                              '[Console]::OutputEncoding=[Text.Encoding]::UTF8; '
                              'Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name'])
        if adapters and adapters.returncode == 0 and adapters.stdout.strip():
            print(message('adapters', ', '.join(adapters.stdout.strip().splitlines())))
    if runtime:
        configured = os.environ.get('SPRITE_DEVICE', 'auto').lower()
        print(message('cuda', runtime['build'], message('yes') if runtime['cuda'] else message('no')))
        backend = 'CPU' if configured == 'cpu' or not runtime['cuda'] else 'NVIDIA CUDA'
        print(message('backend', configured, backend))
        if configured == 'cuda' and not runtime['cuda']:
            print(message('check'))
    else:
        print(message('dll'))
    print(message('space'))
    for label, path in [(message('app'), DATA), (message('temp'), DOWNLOADS),
                        (message('runtime'), Path(sys.executable).parent)]:
        print(message('free', label, size_text(free_space(path)), path))
    base_rows = list(model_inventory(BASE, LOCATIONS))
    edit_rows = list(model_inventory(EDIT, LOCATIONS))
    base_bytes = check_models(message('base'), base_rows)
    edit_bytes = check_models(message('edit'), edit_rows)
    comfy_ready = (COMFY / 'comfy/sd.py').is_file()
    print(message('comfy', message('present') if comfy_ready else message('none')))
    if base_bytes and min(free_space(DATA), free_space(DOWNLOADS)) < base_bytes:
        print(message('baseSpace'))
    if edit_bytes and min(free_space(DATA), free_space(DOWNLOADS)) < edit_bytes:
        print(message('editSpace'))
    print(message('repair'))


def repair(edit):
    try:
        version('huggingface_hub')
        version('filelock')
    except PackageNotFoundError as exc:
        raise RuntimeError(message('first')) from exc
    count = fetch_models(EDIT if edit else BASE, LOCATIONS)
    if not edit and not missing_packages() and all(LOCATIONS[key] == DATA / key for key in ('pixelart-50m', 'ubanova-16', 'translation')):
        (DATA / '.base-ready').touch()
    print(message('done', count))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', nargs='?', choices=['menu', 'check', 'repair', 'repair-edit'], default='menu')
    action = parser.parse_args().action
    if action in ('menu', 'check'):
        diagnose()
    if action == 'menu':
        answer = input(message('menu')).strip().lower()
        action = {'r': 'repair', 'i': 'repair-edit'}.get(answer, 'check')
    if action.startswith('repair'):
        repair(action == 'repair-edit')


if __name__ == '__main__':
    try:
        main()
    except (EOFError, KeyboardInterrupt):
        print(message('cancel'))
        raise SystemExit(1) from None
    except Exception as error:
        print(message('failure', error), file=sys.stderr)
        raise SystemExit(1) from None
