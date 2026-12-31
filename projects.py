"""Local project data shared by Workshop and the bundled Studio."""

import base64
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
import sqlite3
from uuid import uuid4

from runtime_paths import DATA
from localization import MessageError, ja


PROJECTS = """
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    updated TEXT NOT NULL
);
"""
HISTORY = """
CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project INTEGER NOT NULL REFERENCES projects(id),
    kind TEXT NOT NULL CHECK (kind IN ('generation','studio')),
    label TEXT NOT NULL,
    created TEXT NOT NULL,
    has_motion INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL
);
"""
HISTORY_INDEX = 'CREATE INDEX IF NOT EXISTS project_history ON history(project, id DESC)'
PAGE_SIZE = 30
MAX_STUDIO_BYTES = 32 * 1024 * 1024
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'


def now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds')


def prepare_history(db, path):
    row = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='history'").fetchone()
    if row and 'AUTOINCREMENT' not in row[0].upper():
        backup = path.with_name(path.name + '.before-v0.7.0')
        if not backup.is_file():
            temporary = backup.with_suffix('.' + uuid4().hex + '.tmp')
            try:
                # Read the committed snapshot while BEGIN IMMEDIATE excludes other writers.
                with closing(sqlite3.connect(path)) as source, closing(sqlite3.connect(temporary)) as copy:
                    source.backup(copy)
                temporary.rename(backup)
            finally:
                temporary.unlink(missing_ok=True)
        db.execute('ALTER TABLE history RENAME TO history_old')
        db.execute(HISTORY)
        db.execute('''INSERT INTO history(id, project, kind, label, created, has_motion, data)
                      SELECT id, project, kind, label, created, has_motion, data FROM history_old''')
        db.execute('DROP TABLE history_old')
    elif not row:
        db.execute(HISTORY)
    db.execute(HISTORY_INDEX)


@contextmanager
def connection():
    DATA.mkdir(parents=True, exist_ok=True)
    path = DATA / 'projects.sqlite3'
    database = sqlite3.connect(path, timeout=10)
    database.row_factory = sqlite3.Row
    try:
        database.execute('PRAGMA foreign_keys = ON')
        with database:
            database.execute('BEGIN IMMEDIATE')
            prepare_history(database, path)
            database.execute(PROJECTS)
            database.execute("INSERT OR IGNORE INTO projects VALUES (1, ?, '')", (ja('history.default'),))
            yield database
    finally:
        database.close()


def list_projects():
    with connection() as db:
        return [dict(row) for row in db.execute('SELECT * FROM projects ORDER BY updated DESC, id DESC')]


def create_project(name):
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
        raise MessageError('error.projectName')
    with connection() as db:
        project = db.execute('INSERT INTO projects(name, updated) VALUES (?, ?)', (name.strip(), now())).lastrowid
    return project


def list_history(project, before):
    with connection() as db:
        rows = db.execute('''
            SELECT id, kind, label, created, has_motion, json_extract(data, '$.title') AS title,
                   CASE WHEN kind = 'generation' THEN json_extract(data, '$.result.model') END AS model
            FROM history
            WHERE project = ? AND (? IS NULL OR id < ?)
            ORDER BY id DESC LIMIT ?
        ''', (project, before, before, PAGE_SIZE + 1)).fetchall()
    entries = [dict(row) for row in rows[:PAGE_SIZE]]
    for entry in entries:
        if entry['title']:
            entry['title'] = json.loads(entry['title'])
    return {'entries': entries,
            'before': rows[PAGE_SIZE - 1]['id'] if len(rows) > PAGE_SIZE else None}


def get_entry(entry):
    with connection() as db:
        row = db.execute('SELECT * FROM history WHERE id = ?', (entry,)).fetchone()
    if row is None:
        return None
    item = dict(row)
    item['data'] = json.loads(item['data'])
    return item


def save_entry(project, kind, label, payload):
    if type(project) is not int or not 0 < project < 2**63:
        raise MessageError('error.project')
    timestamp = now()
    with connection() as db:
        if not db.execute('UPDATE projects SET updated = ? WHERE id = ?', (timestamp, project)).rowcount:
            raise MessageError('error.projectMissing')
        entry = db.execute(
            'INSERT INTO history(project, kind, label, created, has_motion, data) VALUES (?, ?, ?, ?, ?, ?)',
            (project, kind, label, timestamp, bool(payload.get('motion')), json.dumps(payload, ensure_ascii=False)),
        ).lastrowid
    return entry


def edit_entry(entry, statement, params, created):
    with connection() as db:
        row = db.execute(statement + ' WHERE id = ? AND (? IS NULL OR created = ?) RETURNING project',
                         (*params, entry, created, created)).fetchone()
        if row is None:
            return False
        db.execute('UPDATE projects SET updated = ? WHERE id = ?', (now(), row['project']))
        return True


def rename_entry(entry, label, created=None):
    if not isinstance(label, str) or not 1 <= len(label.strip()) <= 120:
        raise MessageError('error.historyName')
    return edit_entry(entry, "UPDATE history SET label = ?, data = json_remove(data, '$.title')",
                      (label.strip(),), created)


def delete_entry(entry, created=None):
    return edit_entry(entry, 'DELETE FROM history', (), created)


def save_generation(project, prompt, result, original=None, batch=None):
    title = {'kind': 'generation', 'model': result['model'], 'prompt': prompt,
             'edited': bool(result.get('translation_edited')), 'variation': bool(result.get('variation')),
             'batch': bool(batch)}
    label = prompt or ja('history.preview')
    model = {'compare': ja('history.compare'), 'pixelart-50m': 'pixelart-50m', 'ubanova-16': 'UbaNova-16'}.get(title['model'])
    if model:
        label = ja('history.model', name=label, model=model)
    if title['edited']:
        label = ja('history.edited', name=label)
    if title['variation']:
        label = ja('history.variation', name=label)
    payload = {'prompt': prompt, 'result': result, 'input': original, 'title': title}
    if batch:
        label = ja('history.batch', name=label)
        payload['batch'] = batch.strip()
    return save_entry(project, 'generation', label, payload)


def save_studio(payload):
    label = payload.get('label')
    files = payload.get('files')
    fps = payload.get('fps')
    selected = payload.get('selected', 0)
    settings = payload.get('settings')
    motion = payload.get('motion')
    if (not isinstance(label, str) or not 1 <= len(label.strip()) <= 120 or
            not isinstance(files, list) or not 1 <= len(files) <= 64 or
            (fps is not None and (type(fps) is not int or not 1 <= fps <= 60)) or
            type(selected) is not int or not 0 <= selected < len(files) or
            (settings is not None and (not isinstance(settings, dict) or len(json.dumps(settings)) > 2000))):
        raise MessageError('error.frames')
    if motion is not None:
        effects = ('ripple', 'fire', 'wind', 'float', 'sparkle', 'glow', 'breathe', 'shake')
        if (not isinstance(motion, dict) or motion.get('effect') not in effects or
                motion.get('strength', 'normal') not in ('weak', 'normal', 'strong') or
                type(motion.get('frames', 10)) is not int or motion.get('frames', 10) not in (4, 6, 8, 10, 12, 16, 24) or
                type(motion.get('fps', 10)) is not int or motion.get('fps', 10) not in (4, 6, 8, 10, 12, 15, 20) or
                not isinstance(motion.get('image'), str) or not 1 <= len(motion['image']) <= 349_528 or
                not isinstance(motion.get('mask'), str) or not 1 <= len(motion['mask']) <= 16_384 or
                set(motion['mask']) - {'0', '1'}):
            raise MessageError('error.motion')
        motion = {key: motion[key] for key in ('effect', 'image', 'mask', 'strength', 'frames', 'fps') if key in motion}
    for item in files:
        if (not isinstance(item, dict) or not isinstance(item.get('name'), str) or
                not isinstance(item.get('data'), str) or not 1 <= len(item['name']) <= 100 or
                len(item['data']) > 12_000_000):
            raise MessageError('error.frameCount')
        try:
            raw = base64.b64decode(item['data'], validate=True)
            if not raw.startswith(PNG_SIGNATURE):
                raise ValueError()
        except ValueError:
            raise MessageError('error.frame') from None
    kind = payload.get('title_kind')
    title = {'kind': kind, 'count': len(files), 'name': files[0]['name']} if kind in (
        'motion', 'studio', 'candidate') else None
    return save_entry(payload.get('project'), 'studio', label.strip(), {
        'title': title,
        'files': files, 'fps': fps, 'selected': selected, 'settings': settings, 'motion': motion,
    })
