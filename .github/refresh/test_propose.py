"""No API writes. Run with python3 -B -m unittest discover -s .github/refresh."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import propose


RULES = [
    {'type': 'pull_request'},
    {'type': 'required_status_checks', 'parameters': {
        'strict_required_status_checks_policy': True,
        'required_status_checks': [{'context': 'check'}],
    }},
]


class ProposalTest(unittest.TestCase):
    def test_missing_or_loose_rules(self):
        for rules in ([], RULES[:1], RULES[1:],
                      [RULES[0], {'type': 'required_status_checks', 'parameters': {
                          'strict_required_status_checks_policy': False,
                          'required_status_checks': [{'context': 'check'}]}}],
                      [RULES[0], {'type': 'required_status_checks', 'parameters': {
                          'strict_required_status_checks_policy': True,
                          'required_status_checks': [{'context': 'another-job'}]}}]):
            with self.subTest(rules=rules), self.assertRaises(ValueError):
                propose.require_protection(rules)

    def test_stale_base_or_replaced_branch(self):
        for base, head, error in [('changed', 'data', 'main moved'),
                                  ('base', 'changed', 'refresh branch changed')]:
            with patch.object(propose, 'api', side_effect=[
                RULES, {'object': {'sha': base}}, {'object': {'sha': head}},
                AssertionError('A stale proposal must never reach PR creation'),
            ]), self.assertRaisesRegex(ValueError, error):
                propose.propose('owner/site', 'base', 'branch', 'data')

    def test_only_requests_auto_merge_for_the_generated_commit(self):
        with patch.object(propose, 'api', side_effect=[
            RULES, {'object': {'sha': 'base'}}, {'object': {'sha': 'data'}},
            {'node_id': 'PR_1', 'html_url': 'test-pr'}, {},
        ]) as api:
            propose.propose('owner/site', 'base', 'branch', 'data')
        create, enable = api.call_args_list[-2:]
        self.assertEqual(create.args, ('repos/owner/site/pulls',))
        self.assertEqual(create.kwargs['base'], 'main')
        self.assertEqual(create.kwargs['head'], 'branch')
        self.assertEqual(enable.args, ('graphql',))
        self.assertEqual(enable.kwargs['pr'], 'PR_1')
        self.assertEqual(enable.kwargs['sha'], 'data')
        self.assertIn('enablePullRequestAutoMerge', enable.kwargs['query'])
        self.assertIn('expectedHeadOid: $sha', enable.kwargs['query'])


class PushTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.name', 'Test')
        self.git('config', 'user.email', 'test@example.org')
        self.data = self.root / 'web/public/v1'
        self.data.mkdir(parents=True)
        (self.data / 'manifest.json').write_text('{}')
        self.git('add', '.')
        self.git('commit', '-qm', 'base')
        self.base = self.git('rev-parse', 'HEAD')
        self.git('clone', '-q', '--bare', '.', 'remote.git')
        self.git('remote', 'add', 'origin', 'remote.git')

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, text=True).strip()

    def push(self):
        out = self.root / 'output'
        result = subprocess.run(['bash', Path(__file__).resolve().with_name('push.sh')],
                                cwd=self.root, capture_output=True, text=True, env={
                                    **os.environ, 'GITHUB_REF': 'refs/heads/main',
                                    'GITHUB_SHA': self.base, 'GITHUB_OUTPUT': str(out),
                                    'GITHUB_RUN_ID': '12', 'GITHUB_RUN_ATTEMPT': '2',
                                    'ALLOW_DATA_REGRESSION': 'false'})
        self.assertEqual(self.git('--git-dir=remote.git', 'rev-parse', 'main'), self.base)
        return result, out.read_text() if out.exists() else ''

    def test_new_branch_only(self):
        (self.data / 'new.json').write_text('{}')
        result, output = self.push()
        self.assertEqual(result.returncode, 0, result.stderr)
        branch = 'automation/refresh-12-2'
        sha = self.git('--git-dir=remote.git', 'rev-parse', branch)
        self.assertNotEqual(sha, self.base)
        self.assertEqual(output, f'pr_sha={sha}\npr_branch={branch}\n')

    def test_no_change(self):
        result, output = self.push()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(output, '')

    def test_rejects_non_data(self):
        (self.data / 'unexpected.js').write_text('test')
        result, output = self.push()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('only propose generated JSON', result.stdout)
        self.assertEqual(output, '')
