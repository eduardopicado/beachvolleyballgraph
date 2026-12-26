"""Open a refresh PR from a main-only job with a short-lived installation token."""

import json
import os
import subprocess


def api(endpoint, **fields):
    args = ['gh', 'api', endpoint]
    for key, value in fields.items():
        args.extend(['-f', f'{key}={value}'])
    return json.loads(subprocess.check_output(args, text=True))


def require_protection(rules):
    if not any(rule['type'] == 'pull_request' for rule in rules):
        raise ValueError('Enable the pull request rule on main.')
    for rule in rules:
        if rule['type'] != 'required_status_checks':
            continue
        params = rule['parameters']
        if params.get('strict_required_status_checks_policy') and any(
            check['context'] == 'check' for check in params['required_status_checks']
        ):
            return
    raise ValueError('Require the check job and up-to-date branches on main.')


def propose(repo, base, branch, sha):
    root = f'repos/{repo}'
    require_protection(api(f'{root}/rules/branches/main'))
    if api(f'{root}/git/ref/heads/main')['object']['sha'] != base:
        raise ValueError('main moved during ingest. Start a fresh run on main.')
    if api(f'{root}/git/ref/heads/{branch}')['object']['sha'] != sha:
        raise ValueError('The refresh branch changed before PR creation.')

    pr = api(f'{root}/pulls', base='main', head=branch,
             title='Refresh FIVB data', body=f'Generated from `{base}`. If main moves, regenerate the archive.')
    print(pr['html_url'], flush=True)
    # Only request GitHub's native auto-merge. Never use an immediate merge
    # or an administrative override when protection or CI is missing.
    api('graphql', query='''
        mutation($pr: ID!, $sha: GitObjectID!) {
          enablePullRequestAutoMerge(input: {
            pullRequestId: $pr, expectedHeadOid: $sha, mergeMethod: MERGE
          }) { pullRequest { number } }
        }''', pr=pr['node_id'], sha=sha)


if __name__ == '__main__':
    propose(os.environ['GITHUB_REPOSITORY'], os.environ['GITHUB_SHA'],
            os.environ['REFRESH_BRANCH'],
            os.environ['REFRESH_SHA'])
