# GitApprove/deploy-pages

Publishes a built directory to the repository's GitApprove Pages site, from GitHub Actions or GitApprove Actions. A site that needs a build (Jekyll, Hugo, a JavaScript framework) publishes this way; a site that is already built in a branch publishes on push without a workflow (the repository's Pages tab).

```yaml
on:
  push: { branches: [main] }
  pull_request:
jobs:
  pages:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: npm ci && npm run build
      - uses: GitApprove/deploy-pages@v1
        with:
          directory: dist
          repo: acme/docs
          api-key: ${{ secrets.GITAPPROVE_API_KEY }}
```

| Input       | Required | Default                  | Meaning                                                                                        |
| ----------- | -------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| `directory` | yes      |                          | The folder whose contents become the site's root.                                              |
| `repo`      | no       | `GITHUB_REPOSITORY`      | The GitApprove repository, `owner/name` or its id.                                             |
| `api-key`   | yes      |                          | A GitApprove API key with the `pages:write` scope (keep it in a secret).                       |
| `pr-number` | no       | the event's pull request | Publish as that pull request's preview; `none` publishes to the site even on a `pull_request`. |
| `api-url`   | no       | `https://gitapprove.com` | The GitApprove URL.                                                                            |

Outputs: `url` (where the deployment is served) and `deployment-id`.

On a `pull_request` event the upload becomes the pull request's preview: its own address (`pr-<n>--<site>.<pages domain>`), the same visibility as the site, a `pages/preview` commit status with the link, and `previewUrl` on the pull request in the API. Otherwise it becomes the site's current deployment (roll back from the Pages tab, `gitapprove pages rollback`, or the API).

How it uploads (`deploy.mjs`, no dependencies): it hashes every file (SHA-256), sends the list, uploads only the files the site's store lacks (eight at a time), then finalizes. Nothing is published until every file arrived. A deployment over a cap (100,000 files, 25 MiB a file, 2 GiB in all) fails whole with the cap named. Lines of `_redirects` and `_headers` that break the format are reported as warnings. The action refuses to run in a `pull_request_target` workflow.
