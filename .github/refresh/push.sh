#!/usr/bin/env bash
# Only push a new data branch. The App opens its PR in a separate job.
set -euo pipefail
[[ "$GITHUB_REF" == refs/heads/main && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
git add -- web/public/v1
if git diff --cached --quiet; then
  echo 'No new data to propose.'
  exit 0
fi
if ! git diff --cached --quiet --no-renames -- . ':(exclude,glob)web/public/v1/**/*.json'; then
  echo '::error::A refresh may only propose generated JSON.'
  exit 1
fi
suffix=""
if [[ "$ALLOW_DATA_REGRESSION" == true ]]; then
  suffix=" [regression check bypassed — see run log for what shrank]"
fi
git commit -m "Refresh FIVB data ($(date -u +%Y-%m-%d))$suffix"
branch="automation/refresh-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
git push origin "HEAD:refs/heads/$branch"
echo "pr_sha=$(git rev-parse HEAD)" >> "$GITHUB_OUTPUT"
echo "pr_branch=$branch" >> "$GITHUB_OUTPUT"
