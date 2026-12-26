"""Exercise the deploy retry against a local branch that moves during ingest."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).with_name('push-refresh.sh').resolve()


def git(repo, *args):
    return subprocess.check_output(['git', *args], cwd=repo, text=True).strip()


def commit(repo, path, value):
    file = repo / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(value)
    git(repo, 'add', path)
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.org',
        'commit', '-qm', value)
    return git(repo, 'rev-parse', 'HEAD')


class RefreshTest(unittest.TestCase):
    def race(self, path, allowed):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'source'
            remote = Path(tmp) / 'origin.git'
            runner = Path(tmp) / 'runner'
            git(tmp, 'init', '-q', '-b', 'main', str(source))
            commit(source, 'web/public/v1/manifest.json', 'old')
            git(tmp, 'clone', '-q', '--bare', str(source), str(remote))
            # Match actions/checkout, including the shallow boundary.
            git(tmp, 'clone', '-q', '--depth=1', remote.as_uri(), str(runner))
            git(runner, 'checkout', '-q', '--detach')
            git(runner, 'config', 'user.name', 'Runner')
            git(runner, 'config', 'user.email', 'runner@example.org')
            commit(runner, 'web/public/v1/manifest.json', 'refresh')
            other = commit(source, path, 'concurrent change')
            git(source, 'push', '-q', str(remote), 'main')

            result = subprocess.run(['bash', SCRIPT], cwd=runner, capture_output=True,
                                    text=True, env={**os.environ, 'GITHUB_REF_NAME': 'main'})
            log = result.stdout + result.stderr
            if allowed:
                self.assertEqual(result.returncode, 0, log)
                self.assertEqual(git(remote, 'rev-parse', 'main^'), other)
                self.assertEqual(git(remote, 'show', 'main:web/public/v1/manifest.json'), 'refresh')
            else:
                self.assertNotEqual(result.returncode, 0, log)
                self.assertIn('::error::Ingest inputs or generated data changed', log)
                self.assertEqual(git(remote, 'rev-parse', 'main'), other)

    def test_replays_only_the_refresh_after_an_unrelated_push(self):
        self.race('web/src/App.tsx', allowed=True)

    def test_blocks_even_clean_merges_when_inputs_or_other_generated_files_change(self):
        for path in ('ingest/main.ts', 'shared/schema.ts', 'package.json', 'package-lock.json',
                     'tsconfig.json', '.github/workflows/deploy.yml', 'web/public/v1/graphs/new.json'):
            with self.subTest(path=path):
                self.race(path, allowed=False)
