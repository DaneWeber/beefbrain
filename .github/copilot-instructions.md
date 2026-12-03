# GitHub Copilot Instructions

## Local Development

Do not use Windows tooling. The DevContainer (`.devcontainer/`) is the primary environment; outside it, use WSL and ASDF (`.tool-versions`) for node and pnpm.

Every package tests with Vitest (`pnpm test`); `make check` formats, lints, and tests everything. Character data lives in `data/parties/<party>/*.bnb.yaml`.

The Copilot cloud agent environment is prepared by `.github/workflows/copilot-setup-steps.yml` (node 24, pnpm, installed dependencies, built `bnb-core`). Keep it in sync with the CI workflows when toolchain versions change.

## Continuous Improvement

Suggest improvements to this instructions file as well as other documentation so that the next person to work on the project has an easier time.

## Gotchas

BeefBrain has a custom YAML filetype that is valid YAML, but has many special formatting and auto-calculation rules. These files should have a `*.bnb.yaml` double-extension.
