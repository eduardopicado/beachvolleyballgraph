# Daily data refreshes on protected main

Enable this mode after the workflow lands on `main`. Schedule the switch
between refreshes. With `REFRESH_VIA_PR` unset, the existing direct push
remains in use.

## One-time configuration

1. Create a private [GitHub App](https://github.com/settings/apps/new) for
   this repository. Disable webhooks. Grant repository **Contents** and
   **Pull requests** read and write. Install it only on this repository.
   Leave the App off the ruleset bypass list.
2. In **Settings → Secrets and variables → Actions**, save the App's client ID
   as the variable `REFRESH_APP_CLIENT_ID`. Generate a private key and save the
   complete PEM as the secret `REFRESH_APP_PRIVATE_KEY`. Keep the key out of
   Git and workflow logs.
3. Under **Settings → General → Pull Requests**, enable **Allow auto-merge**
   and **Allow merge commits**. Consider automatically deleting merged branches.
4. Under **Settings → Rules → Rulesets**, set the active branch ruleset's
   target to the default branch, `main`. Require a pull request and the
   **check** status from GitHub Actions (the job in `ci.yml`). Enable **Require
   branches to be up to date before merging**. The workflow checks the active
   rulesets API. A classic branch rule alone does not satisfy this check.
   A required human approval will hold the PR until someone approves it.
5. Set the Actions variable `REFRESH_VIA_PR` to `true`. Run **Rebuild data
   and deploy** manually on `main` once. Verify that the first run ends with
   a data PR, **CI** runs on the PR and the merged push runs the deployment.
   Leave the data-regression override off for normal refreshes.

GitHub plan limits apply to protected branches and auto-merge on private
repositories. Confirm these features are available before changing visibility.

## What runs

Scheduled and manual refreshes on `main` run the existing ingest checks and
regression guard. Only JSON under `web/public/v1/` may be committed by the
proposal step. The workflow token pushes a unique branch. A separate job
uses the App's short-lived token to open a PR so the usual PR workflow runs.
It requests native auto-merge for that head SHA. There is no immediate merge
or direct push fallback. No change produces no PR or deployment.

The normal PR check includes Playwright. The merged push builds and tests
the publishing checkout again before uploading it to either host. This costs
a second browser run per refresh. Announcements use the tournament list from
before the push. Manual runs on other branches retain their existing behaviour.

If the base moves, close the outdated data PR and start a fresh run from the
latest `main`. Do not resolve generated archives by hand or update them with
a merge. If configuration or CI fails, fix the cause and start a new run,
closing any superseded PR first. A failed proposal never publishes its data.
Disabling the variable restores the direct workflow, which cannot push to a
branch that requires PRs.
