# Contributing

This guide applies to Peak App. Engineering conventions are in [AGENTS.md](AGENTS.md), and the visual and interaction specification is in [DESIGN.md](DESIGN.md). Check code, docs and verification results against the actual scope of the change, and preserve unrelated changes in the working tree.

## Branch workflow

- Keep `main` and `dev` as the long-lived remote branches.
- For each development change, create a new branch, commit on it, and merge it into `dev`.
- Update `main` only through a GitHub pull request from `dev`. See the [activation block](#release-review) before relying on the review gate.

## Commit messages

Use Conventional Commits: `type(scope): summary`. The scope is optional. The subject line, including `type(scope): `, is at most 100 characters, and the summary must truthfully describe the commit. Write commit messages in English, like the project docs.

Types: `feat` new feature; `fix` bug fix; `build` build system or dependencies; `perf` performance; `docs` documentation; `test` tests; `refactor` refactoring; `chore` maintenance; `ci` continuous integration; `style` formatting that does not change behavior; `revert` revert.

For a breaking change, add `!` before the colon and explain the impact and the migration path in a `BREAKING CHANGE:` footer in the body:

```text
type(scope)!: summary

BREAKING CHANGE: what breaks and how to migrate.
```

Examples: `feat: implement static pages from the Peak design`, `docs: update the project overview`.

Before committing, check the staged diff and the candidate subject, and commit only files within the scope of the change. Keep the real author identity and the existing signing configuration; never fake an identity or bypass signing. Without explicit authorization, do not commit, push, tag, publish or rewrite existing history.

Check commit format and length manually. The [release coordinator](README.md#release-coordination) is separate from PR verification. Ordinary builds and tests do not write to Git, tag releases or deploy.

## Verification and documentation

For docs, run `npm run check:docs` and check the diff for whitespace errors. For code, run `npm run check` to exercise the full build gate. For UI changes, also check layout, keyboard focus and relevant states at 390px. Report any checks you could not run.

GitHub Actions verifies pushes and pull requests targeting `dev` or `main`. Vercel runs its own checks through `npm run build`. See [build and deployment checks](README.md#build-and-deployment-checks) for scope and bypass paths.

The release workflow is an inactive review draft. When updating either workflow, compare workflow names, triggers, permissions and status checks, then reconcile the verification scripts and command tables in README.md and AGENTS.md. Recheck the approved gate digest after merging. Keep provider secrets out of PR code and leave release activation to a separate authorized change.

The release verifier consumes the exact PR gate status context, pending description, success text, bot identity, workflow paths, job names, CI steps and merge strategy. Compare these contracts and the release policy digests when integrating a separately hardened gate. A stale, missing or incompatible proof must block. Do not grant the release job permission to publish PR review statuses.

Changes to code ownership or engineering rules update AGENTS.md; changes to visual tokens, components or interaction contracts update DESIGN.md; changes to startup, configuration, feature boundaries or verification update README.md and the related examples. Check that links still work, and state why a doc needed no update.

When finishing, keep local verification, commits, remote pushes, CI, publishing and deployment separate; never treat success in one as completion of another.

## Release review

**Activation is blocked.** Do not merge on the strength of this candidate or an inherited green App status. The [release gate](README.md#release-review-gate) requires a same-repository `dev` to `main` PR, successful Node 24 and 26 checks from one full CI attempt and two independent reviews of the same proposed merge. Use a fresh revision after any possible successful status, even a subsequently revoked success. Before the first success, retry the entire CI matrix together and verify the current attempt and status source. [A retry cannot instantly invalidate a previous success](README.md#reruns-and-status-ownership).

Each CLI must finish successfully with a schema-valid PASS for every assigned file in every batch. Multi-batch changes also require both summary passes. [Unsupported changes](README.md#special-files) block the full PR before external review. P0 or P1 findings block even if the verdict says PASS. Treat money and wallet safety issues as at least P1. P2 and P3 are advisory. A BLOCK verdict, malformed result, partial coverage, skip, timeout, cancellation or unavailable provider cannot authorize merging. Review logs identify file positions in GitHub's PR files list and severity without printing patch text or model prose.

Run `node --test tests/pr-gate.test.mjs` for changes to the gate. Its simulated approvals exercise the verifier and carry text that release evidence rejects. [Synthetic results and CLI results without platform receipts](README.md#official-reviews-and-synthetic-tests) cannot approve. The workflow can only publish blocking states. Neither a passing test nor a successful pilot establishes [exclusive enforcement at merge time](README.md#merge-authority-and-cutover). A manual check, comment, reaction, skipped job or workflow completion cannot authorize a merge. A future protected path must still require manual initiation and all existing repository rules.

Unexpected job SHAs, incomplete status history, missing reviewer preflight, repeated JSON fields and suspected release credential assignments all block the candidate. A local failure alone does not revoke an existing GitHub approval.

The [offline image experiment](README.md#offline-png-and-ico-experiment) can verify synthetic file and pixel hashes. It cannot approve a raster change. Keep changes to either side of a PNG or ICO blocked, even if all text reviews pass.
