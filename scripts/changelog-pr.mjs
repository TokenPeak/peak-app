import { execFileSync } from 'node:child_process'
import { checkChangelog, readEntries } from './changelog.mjs'
import { isShippedPath } from './release-impact.mjs'
import { requireCommit } from './version.ts'

const runGit = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

// An early reminder for pull requests. It knows the target branch, not the live release,
// so the release job still classifies again before it allocates a number.
export function checkPullRequest({ paths, base, next, initialVersion }) {
  const errors = checkChangelog(next, initialVersion)
  // Numbered sections come last. Match them first so a repeated text stays under Unreleased.
  const added = readEntries(next).reverse()
  function take({ group, text }) {
    const index = added.findIndex(entry => entry.group === group && entry.text === text)
    if (index !== -1) added.splice(index, 1)
    return index !== -1
  }
  const isReleased = entry => entry.title !== 'Unreleased'
  const before = readEntries(base)
  for (const entry of before.filter(isReleased)) {
    if (!take(entry)) errors.push(`${entry.title}: a released entry was edited or removed: "${entry.text}"`)
  }
  // Unreleased entries may still be reworded, reclassified or dropped.
  for (const entry of before) if (!isReleased(entry)) take(entry)
  for (const entry of added.filter(isReleased)) {
    errors.push(`${entry.title}: a new entry must be unreleased: "${entry.text}"`)
  }
  const shipped = paths.filter(isShippedPath)
  if (shipped.length && !added.length) {
    errors.push('published files changed without a new or updated Unreleased entry: ' + shipped.slice(0, 5).join(', ') +
      (shipped.length > 5 ? ` and ${shipped.length - 5} more` : ''))
  }
  return errors
}

// GitHub checks out a test merge whose first parent is the target branch.
// Any other shape throws, because the comparison would be meaningless.
export function readPullRequest(commit, git = runGit) {
  requireCommit(commit)
  const [head, base, ...others] = git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')
  if (head !== commit || others.length !== 1) {
    throw new Error('Expected the pull request test merge with both parents (fetch-depth: 2)')
  }
  const readChangelog = revision => git('ls-tree', revision, '--', 'CHANGELOG.md')
    ? git('show', revision + ':CHANGELOG.md') : ''
  return {
    paths: git('diff', '--name-only', '--no-renames', '-z', base, head).split('\0').filter(Boolean),
    base: readChangelog(base), next: readChangelog(head),
  }
}
