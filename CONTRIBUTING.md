# Contributing

This guide applies to Peak App. Engineering conventions are in [AGENTS.md](AGENTS.md), and the visual and interaction specification is in [DESIGN.md](DESIGN.md). Check code, docs and verification results against the actual scope of the change, and preserve unrelated changes in the working tree.

## Branch workflow

- Keep `main`, `dev` and `test` as the long-lived remote branches.
- For each development change, create a new branch, commit on it, and merge it into `dev`.
- Merge `dev` into `test` to run the [test branch CI/CD](README.md#test-branch-cicd) workflow and deploy to the test site. Acceptance there precedes a pull request from `dev` to `main`.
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

## Changelog

Record each change that users or integrators notice under `Unreleased` in [CHANGELOG.md](CHANGELOG.md), in the same change. Leave out changes that only touch docs, tests or CI. The changelog is public, so never include credentials, personal data, private hosts or unannounced plans.

- Write one plain sentence per entry under `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` or `Security`. State what is off by default or not yet verified. Start each `Changed` entry with an [impact marker](#semantic-versioning).
- If later work belongs to an entry that is still unreleased, update that entry instead of adding another. Add a pull request link before the release if one helps.
- Never reword, reclassify or remove an entry once it is live, not even to fix a typo or add a link. The pull request check into `main` would block the next release until the old text is back. Describe a correction in a new entry.
- To release, fetch `origin` and run `node scripts/release-prepare.mjs` on `dev`. It reads `main`'s newest version from `origin/main`, moves the `Unreleased` entries under `## x.y.z - YYYY-MM-DD` with the version they raise and leaves `Unreleased` empty. If `dev` gains entries before the merge, run it again: it folds them into the version still waiting for `main`. Commit it on `dev`, then open or update the `dev` to `main` pull request. Do not list `dev` or preview versions.
- `npm run check:docs` checks the structure, dates and version order. It rejects any released version while `initialVersion` in [release.config.json](release.config.json) is unset. It cannot tell whether a version was deployed.

On pull requests to `dev` or `main`, the same command compares the test merge with the target branch. It fails if:

- Published files changed without a new or updated `Unreleased` entry. Anything that is not known to be docs, tests, CI or another unpublished file counts as published. A refactor with no observable effect still needs an `**Internal:**` entry, which raises no version. So does a revert that only removes an entry.
- An entry under a version heading was edited or removed, or a new one was added there. Moving an unchanged entry between sections is allowed.
- Any impact is missing, unclear or contradictory.

A pull request into `main` that publishes files or changes `CHANGELOG.md` is the release, because `main` deploys on merge and its build reads the changelog. Instead of the first two rules it must add exactly one version above `main`'s newest, equal to that version raised by the highest impact of the new entries (`initialVersion` for the first release), leave `Unreleased` empty and leave `main`'s released sections exactly as they are. A section of `**Internal:**` entries alone cannot be released.

This is an early reminder. It does not know which commit is live, so it cannot protect a live entry that still sits under `Unreleased`, and it cannot judge whether an entry describes the change. Review both. Direct pushes are not compared. A production build repeats the version check on its own changelog. To try the check locally, use `node scripts/release-job.mjs impact <base-sha> <new-sha>`, which is stricter about unreleased entries.

The changelog never deploys anything. Its groups are the input for [semantic versioning](#semantic-versioning).

## Semantic versioning

**Status: production is blocked.** [release-prepare](scripts/release-prepare.mjs) computes versions, and the pull request check and the production build verify them. Production builds then stop until the Codex code review and a successful verification run of the exact commit are enforced (see [application version](README.md#application-version)). Do not change `initialVersion` to try these rules.

The rules follow [Semantic Versioning 2.0.0](https://semver.org/). The release script, never a person or a commit subject, derives the next production version from the entries released since the newest version. The highest impact applies once per release. The first release uses `initialVersion` as is.

| Actual effect on users or integrators | Changelog entry | Version |
| --- | --- | --- |
| Incompatible: they must act, or something they rely on stops working, such as a link, saved setting, required configuration or supported flow | `Removed`, or an entry in any group starting `**Breaking:**` | Major |
| Compatible new capability or deprecation | `Added`, `Deprecated`, or `Changed` starting `**Feature:**` | Minor |
| Compatible bug or security fix | `Fixed`, `Security`, or `Changed` starting `**Fix:**` | Patch |
| Published files change with no observable difference, such as a pure refactor | `Changed` starting `**Internal:**` | None. It waits on `dev` for the next release |
| Only docs, tests, CI or other files that are not published | None | None |

`Changed` says nothing about compatibility, so it has no default level. Each entry there needs exactly one of the four markers. Other groups need no marker. They accept `**Breaking:**`, or a marker that matches their own level. A missing, repeated, misplaced or contradictory marker is an error, as is the same unreleased text listed at two levels.

Classify by compatibility and behavior, not by the commit type or the word "refactor". A refactor that fixes a bug is a patch, one that adds a capability is a minor change, and one that breaks an existing use is a major change. Scripts that the build loads count as published files. Infrastructure is not internal by default: use `**Internal:**` only after comparing builds with numbering off and on. If the effect is unproven, choose the higher level. `npm run check:docs` enforces the markers. Preview a classification with `node scripts/release-job.mjs impact <live-sha> <new-sha>`, which only reads local Git.

- **Fail closed.** Published files changed without a new entry, an edited or missing released entry, an unclear impact level or a version that does not follow blocks the release. None of them defaults to a patch.
- **Not provided.** Without a ledger nothing ties a version to one deployment. A redeploy, a direct push to `main` or a second merge before the first build finishes can serve different artifacts under one version. After an Instant Rollback, `main`'s newest version is no longer the one being served. Branch protection and review must prevent these.

## Verification and documentation

For docs, run `npm run check:docs` and check the diff for whitespace errors. For code, run `npm run check` to exercise the full build gate. For UI changes, also check layout, keyboard focus and relevant states at 390px. Report any checks you could not run.

GitHub Actions verifies pushes and pull requests targeting `dev` or `main`. Vercel runs its own checks through `npm run build`. See [build and deployment checks](README.md#build-and-deployment-checks) for scope and bypass paths.

The release workflow is installed but disabled until the repository variable `PEAK_RELEASE_ENABLED` is `true`. When updating either workflow, compare workflow names, triggers, permissions and status checks, then reconcile the verification scripts and command tables in README.md and AGENTS.md. Recheck the approved gate digest after merging. Keep provider secrets out of PR code and leave release activation to a separate authorized change.

The release verifier consumes the exact PR gate status context, pending description, success text, bot identity, workflow paths, job names, CI steps and merge strategy. Compare these contracts and the release policy digests when integrating a separately hardened gate. A stale, missing or incompatible proof must block. Do not grant the release job permission to publish PR review statuses.

Changes to code ownership or engineering rules update AGENTS.md; changes to visual tokens, components or interaction contracts update DESIGN.md; changes to startup, configuration, feature boundaries or verification update README.md and the related examples. Check that links still work, and state why a doc needed no update.

When finishing, keep local verification, commits, remote pushes, CI, publishing and deployment separate; never treat success in one as completion of another.

## Release review

**Activation is blocked.** Do not merge on the strength of this candidate or an inherited green App status. The [release gate](README.md#release-review-gate) requires a same-repository `dev` to `main` PR, successful Node 24 and 26 checks from one full CI attempt and a Codex review of the same proposed merge. Use a fresh revision after any possible successful status, even a subsequently revoked success. Before the first success, retry the entire CI matrix together and verify the current attempt and status source. [A retry cannot instantly invalidate a previous success](README.md#reruns-and-status-ownership).

The Codex CLI must finish successfully with a schema-valid PASS for every assigned file in every batch. Multi-batch changes also require the summary pass. [Unsupported changes](README.md#special-files) block the full PR before external review. P0 or P1 findings block even if the verdict says PASS. Treat money and wallet safety issues as at least P1. P2 and P3 are advisory. A BLOCK verdict, malformed result, partial coverage, skip, timeout, cancellation or unavailable provider cannot authorize merging. Review logs identify file positions in GitHub's PR files list and severity without printing patch text or model prose.

Run `node --test tests/pr-gate.test.mjs` for changes to the gate. Its simulated approvals exercise the verifier and carry text that release evidence rejects. [Synthetic results and CLI results without platform receipts](README.md#official-reviews-and-synthetic-tests) cannot approve. The workflow can only publish blocking states. Neither a passing test nor a successful pilot establishes [exclusive enforcement at merge time](README.md#merge-authority-and-cutover). A manual check, comment, reaction, skipped job or workflow completion cannot authorize a merge. A future protected path must still require manual initiation and all existing repository rules.

Unexpected job SHAs, incomplete status history, missing reviewer preflight, repeated JSON fields and suspected release credential assignments all block the candidate. A local failure alone does not revoke an existing GitHub approval.

The [offline image experiment](README.md#offline-png-and-ico-experiment) can verify synthetic file and pixel hashes. It cannot approve a raster change. Keep changes to either side of a PNG or ICO blocked, even if all text reviews pass.
