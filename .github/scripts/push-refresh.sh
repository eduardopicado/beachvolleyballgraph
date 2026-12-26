#!/usr/bin/env bash
# HEAD is the single data commit made by deploy.yml. A clean rebase alone
# cannot tell whether the new branch tip would generate the same archive.
set -euo pipefail

branch="refs/heads/$GITHUB_REF_NAME"
for attempt in 1 2 3; do
  if git push origin "HEAD:$branch"; then exit 0; fi
  if [ "$attempt" = 3 ]; then
    echo "::error::Could not push the refreshed data after three attempts."
    exit 1
  fi

  git fetch --no-tags origin "$branch"
  tip=$(git rev-parse FETCH_HEAD)
  parent=$(git rev-parse HEAD^)
  if ! git merge-base --is-ancestor "$parent" "$tip"; then
    echo "::error::Branch history changed during ingest. Start a new refresh from the latest commit."
    exit 1
  fi

  # Compare the inputs and previous archive, excluding our own generated diff.
  # A concurrent refresh can add files without creating a merge conflict.
  if ! git diff --quiet "$parent" "$tip" -- \
      ingest shared web/public/v1 package.json package-lock.json npm-shrinkwrap.json \
      .npmrc tsconfig.json .github/workflows/deploy.yml .github/scripts/push-refresh.sh; then
    echo "::error::Ingest inputs or generated data changed. Start a new refresh from the latest commit."
    exit 1
  fi
  git rebase --onto "$tip" "$parent"
done
