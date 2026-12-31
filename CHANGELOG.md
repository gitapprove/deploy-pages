# Changelog

The section for a version becomes that version's GitHub release notes in `GitApprove/deploy-pages`.
`@v1` follows the newest 1.x release. A breaking change is a new major version.

## 1.0.0

Publishes a built directory to the repository's GitApprove Pages site, or to a pull request's
preview, from GitHub Actions or GitApprove Actions. Only files the site does not already store are
sent, and nothing is published until every file has arrived.
