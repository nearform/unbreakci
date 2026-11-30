# UnbreakCI

![CI](https://github.com/nearform/bench-template/actions/workflows/ci.yml/badge.svg?event=push)
[![Continuous Delivery](https://github.com/nearform/unbreakci/actions/workflows/cd.yml/badge.svg)](https://github.com/nearform/unbreakci/actions/workflows/cd.yml)

## What does it do?

- UnbreakCI is a Node.js Fastify served [GitHub Application](https://docs.github.com/en/developers/apps/getting-started-with-apps/about-apps) that automatically adds broken dependabot bumps to a configured project board column
- Cards are added only for public repositories and private repositories with the `hub_supported` custom property set to `true`. Internal repositories and private repositories without this opt-in are excluded
- A card a human parks in one of the `PROTECTED_COLUMNS` (for example `Blocked` or `Done`), or one already in the escalation column, is left where it is — a later failing check suite will not pull it back to the default column (`COLUMN_NAME`). An unlabelled card found anywhere else is still returned to the default column, since nothing marks it as deliberately placed (GitHub Projects itself can add a card and set its status). This is in addition to the escalation-label rule below, which already leaves a labelled card wherever it has been moved
- If the bump PR is closed with unmerged commits, it will be removed from the project board
- If a dependabot PR is labelled with `ESCALATION_LABEL`, it is added to the board in `ESCALATION_COLUMN` rather than the default column, and a later failing check suite will not move it out again. The two columns can be the same (for example both `Backlog`), in which case failed and escalated PRs land together
- A card the app adds to the board can also be given single-select field values, such as `Work type = Chore` and `Stream = Hub`, through `CARD_FIELDS`. Cards already on the board are never changed
- Column, field and option names are matched case-insensitively, ignoring surrounding spaces, so `backlog` finds a `Backlog` column
  - It listens to `check_suite` and `pull_request` [webhook events](https://docs.github.com/en/developers/webhooks-and-events/webhooks/webhook-events-and-payloads) to perform those actions

## Environment

- Node.js application using [Fastify](https://github.com/fastify/fastify) server
- UnbreakCI runs using cloud functions on GCP Cloud Run

## Setup

### GitHub App

- Create a personal account or organization level GitHub App by following [this step-by-step guide](https://docs.github.com/en/developers/apps/building-github-apps/creating-a-github-app);

### Repository

- Fork this repo
- Go to **Repo Settings > Secrets and variables > Actions** and create the following.

Under the **Variables** tab. These are not sensitive and appear in the workflow logs:

- `APP_ID_DEV` / `APP_ID_PROD`: The App ID, found on the App configuration page
- `PR_AUTHOR`: The PR author to monitor, e.g. `dependabot`. Shared by both environments
- `PROJECT_NUMBER_DEV` / `PROJECT_NUMBER_PROD`: The GitHub board number
- `COLUMN_NAME_DEV` / `COLUMN_NAME_PROD`: The default board column that broken dependabot PRs are moved to, e.g. `Backlog`
- `ESCALATION_LABEL`: The label meaning a PR needs a maintainer, e.g. `requires-human`. Shared by both environments. Leave it unset to switch the behaviour off
- `ESCALATION_COLUMN_DEV` / `ESCALATION_COLUMN_PROD`: The board column that labelled PRs are moved to, e.g. `Backlog`. It may be the same as `COLUMN_NAME`. The name is matched case-insensitively, but must otherwise match the column name, including any emoji. Leave it unset to switch the behaviour off
- `PROTECTED_COLUMNS_DEV` / `PROTECTED_COLUMNS_PROD`: A comma-separated list of columns the bot must not move a card out of, e.g. `Blocked,Done`. A card parked in one of these is left alone; an unlabelled card in any other column is still returned to the default column. Each name is matched case-insensitively, but must otherwise match the board column, including any emoji; spaces inside a name are kept, while spaces around the commas are ignored. While escalation is configured (both `ESCALATION_LABEL` and `ESCALATION_COLUMN` set), the escalation column is already protected by the escalation rule, so it does not need listing here. Leave it unset to protect no columns
- `CARD_FIELDS_DEV` / `CARD_FIELDS_PROD`: A comma-separated list of `Field=Option` pairs to set on a card when the app adds it to the board, e.g. `Work type=Chore,Stream=Hub`. Each field must be a single-select field on the board. Names are matched case-insensitively and spaces around the commas and the `=` are ignored. A field or option the board does not have is logged as a warning and skipped; it never stops the card being added or moved. Cards that were already on the board are not changed. Leave it unset to set no fields
- `GCP_PROJECT_ID`: The name or number of the GCP project
- `GCP_SERVICE_ACCOUNT`: E-mail address or unique identifier of the Google Cloud service account used to deploy
- `GCP_WORKLOAD_IDENTITY_PROVIDER`: The full identifier of the Workload Identity Provider, including the project number, pool name and provider name

Under the **Secrets** tab:

- `GCP_APP_KEY_DEV` / `GCP_APP_KEY_PROD`: Private key generated on the App creation
- `GCP_WEBHOOK_SECRET_DEV` / `GCP_WEBHOOK_SECRET_PROD`: Password that validates the webhook requests. Must match the one set on the App

Both escalation settings must be filled in for the behaviour to apply, so leaving either unset keeps it off. GitHub rejects an empty variable value, so unset it rather than blanking it.

(If no column name is supplied, the PR will be moved to a temporary "No Status" column);

## Configuring the App

- Paste the Cloud Run server URL on the App configuration Page over the "Webhook" field
- The Webhook secret added below the webhook URL in the app should be the same as the one stored in the GitHub Action Secrets
- Add the following permissions to your App:
  - **Repository permissions > Pull Requests** (read)
  - **Repository permissions > Checks** (read)
  - **Organization permissions > Projects** (read/write)
- Subscribe to **Pull Request** and **Check Suite** events

## Dev environment

The dev app is deployed and configured [here](https://github.com/organizations/nearform/settings/apps/unbreak-ci-dev).
It adds the issues in a separate board: https://github.com/orgs/nearform/projects/20

That board is still on the old layout: it has its own status names and no `Work type` or `Stream` field, so the `_DEV` variables keep their old values and `CARD_FIELDS_DEV` stays unset until it is reorganised.

The dev app is connected to a sample repository: https://github.com/nearform/unbreak-ci-test-repo

By default, the dependabot integration is disabled in the sample repository to avoid tickets to be added to the main board. 
It can be enabled at this address: https://github.com/nearform/unbreak-ci-test-repo/settings/security_analysis
