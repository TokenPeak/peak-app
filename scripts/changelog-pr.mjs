import { execFileSync } from 'node:child_process'
import { checkChangelog, getExpectedVersion, getHighestImpact, readEntries, readReleases } from './changelog.mjs'
import { isShippedPath } from './release-impact.mjs'
import { requireCommit } from './version.ts'

const runGit = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const isReleased = entry => entry.title !== 'Unreleased'
const describe = entry => [entry.title, entry.group, entry.text].join('\n')

// A pull request into main that publishes files or changes the changelog is the release: main deploys on merge.
// It adds exactly one version on top of main's newest one, raised by the entries it releases.
function checkRelease(base, next, initialVersion) {
  const live = readReleases(base).sections[0]?.version
  const { sections: [top, previous], unreleased } = readReleases(next)
  const errors = []
  if (unreleased.length) errors.push('a release into main must leave Unreleased empty; run node scripts/release-prepare.mjs on dev')
  if (!top || top.version === live || previous?.version !== live) {
    errors.push('a release into main adds exactly one version section above ' + (live ?? 'nothing'))
    return errors
  }
  // Only the new section counts. An entry moved into or hidden under an older section would change the version.
  const kept = readEntries(next).filter(entry => isReleased(entry) && !entry.title.startsWith(top.version + ' - '))
  if (kept.map(describe).join('\0') !== readEntries(base).filter(isReleased).map(describe).join('\0')) {
    errors.push("a release into main must leave main's released sections unchanged")
  }
  try {
    const expected = getExpectedVersion(live, getHighestImpact(top.entries), initialVersion)
    if (top.version !== expected) errors.push(`${top.version}: expected ${expected} from the released entries`)
  } catch (error) {
    errors.push(`${top.version}: ${error.message}`)
  }
  return errors
}

// An early reminder for pull requests into dev. For main it also checks the release version.
export function checkPullRequest({ paths, base, next, initialVersion, target }) {
  const errors = checkChangelog(next, initialVersion)
  // Numbered sections come last. Match them first so a repeated text stays under Unreleased.
  const added = readEntries(next).reverse()
  function take({ group, text }) {
    const index = added.findIndex(entry => entry.group === group && entry.text === text)
    if (index !== -1) added.splice(index, 1)
    return index !== -1
  }
  const before = readEntries(base)
  for (const entry of before.filter(isReleased)) {
    if (!take(entry)) errors.push(`${entry.title}: a released entry was edited or removed: "${entry.text}"`)
  }
  // Unreleased entries may still be reworded, reclassified or dropped.
  for (const entry of before) if (!isReleased(entry)) take(entry)
  const shipped = paths.filter(isShippedPath)
  // The build reads the changelog, so a changelog-only change into main is a release too.
  if (target === 'main' && (shipped.length || paths.includes('CHANGELOG.md'))) {
    return [...errors, ...checkRelease(base, next, initialVersion)]
  }
  for (const entry of added.filter(isReleased)) {
    errors.push(`${entry.title}: a new entry must be unreleased: "${entry.text}"`)
  }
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
