# Contributing

This guide applies to Peak App. Engineering conventions are in [AGENTS.md](AGENTS.md), and the visual and interaction specification is in [DESIGN.md](DESIGN.md). Check code, docs and verification results against the actual scope of the change, and preserve unrelated changes in the working tree.

## Branch workflow

Start each change on a new branch. Merge the completed work into `dev`. Update `main` only through a GitHub pull request from `dev`.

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

This repository has no commit-message linter, Git hooks or release automation (no changelog generation or version tagging), so check the format and length yourself.

## Verification and documentation

For doc changes, check links, paths and Markdown, and check the diff for whitespace errors; for code changes, run `npm run lint` and `npm run build`. UI changes are also checked at a 390px viewport for layout, keyboard focus and the relevant states. There is no test script, so do not claim tests passed; for checks you could not run, state why and what they would have covered.

Changes to code ownership or engineering rules update AGENTS.md; changes to visual tokens, components or interaction contracts update DESIGN.md; changes to startup, configuration, feature boundaries or verification update README.md and the related examples. Check that links still work, and state why a doc needed no update.

When finishing, keep local verification, commits, remote pushes, CI, publishing and deployment separate; never treat success in one as completion of another.
