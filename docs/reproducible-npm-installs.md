# Reproducible npm installs

This repository commits `package-lock.json` (lockfile version 3) so CI and container builds use the exact dependency tree resolved and reviewed for the application.

## Local development

- Use Node.js 22, matching the production container and CI runtime.
- Run `npm ci` after checking out the repository or changing dependency declarations.
- When intentionally changing dependencies, run `npm install`, review the resulting `package.json` and `package-lock.json` changes together, then commit both files.
- Do not hand-edit the lockfile.

## Automation

- Editorial CI uses `npm ci` before syntax checks and tests.
- Dependency audit installs the locked tree with install scripts disabled before running `npm audit`.
- The Docker image installs production dependencies with `npm ci --omit=dev`.

A dependency change is not ready to merge unless the lockfile is updated and the CI, restore integration, and security-audit checks pass.
