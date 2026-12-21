import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkPullRequest, readPullRequest } from '../scripts/changelog-pr.mjs'
import { isShippedPath } from '../scripts/release-impact.mjs'

// Each section is [title, ...[group, text]], newest first.
const makeChangelog = (...sections) => '# Changelog\n' + sections.map(([title, ...entries]) =>
  `\n## ${title}\n` + [...new Set(entries.map(([group]) => group))].map(group =>
    `\n### ${group}\n\n` + entries.filter(([name]) => name === group).map(([, text]) => `- ${text}\n`).join('')).join('')).join('')
const pending = (...entries) => ['Unreleased', ...entries]
const first = ['1.0.2 - 2026-12-20', ['Added', 'One']]
const check = (base, next, paths = ['src/App.tsx'], initialVersion = '1.0.2') =>
  checkPullRequest({ paths, base, next, initialVersion })
const live = makeChangelog(pending(), first)

test('a published change needs a new or updated unreleased entry', () => {
  for (const path of ['src/App.tsx', 'public/a.txt', 'package-lock.json', 'vite.config.ts', 'scripts/release.mjs', 'unknown']) {
    assert.match(check(live, live, ['README.md', path]).join(), /without a new or updated Unreleased entry/, path)
    assert.deepEqual(check(live, makeChangelog(pending(['Fixed', 'Two']), first), [path]), [], path)
  }
  // Follow-up work may update the entry it belongs to instead of adding another.
  const open = makeChangelog(pending(['Added', 'Two']), first)
  assert.match(check(open, open).join(), /without a new or updated/)
  assert.deepEqual(check(open, makeChangelog(pending(['Added', 'Two (#12)']), first)), [])
  assert.deepEqual(check(open, makeChangelog(pending(['Removed', 'Two']), first)), [])
  // Dropping or only reformatting an entry declares nothing.
  assert.match(check(open, live).join(), /without a new or updated/)
  assert.match(check(open, open.replace('- Two', '-  Two\n ')).join(), /without a new or updated/)
})

test('before the first release the whole changelog is unreleased', () => {
  for (const initialVersion of [null, '1.0.2']) {
    const next = makeChangelog(pending(['Added', 'One']))
    assert.deepEqual(check('', next, undefined, initialVersion), [])
    assert.deepEqual(check(next, makeChangelog(pending(['Added', 'Reworded'])), undefined, initialVersion), [])
    assert.match(check(next, next, undefined, initialVersion).join(), /without a new or updated/)
    assert.ok(check('', '', undefined, initialVersion).length)
  }
  const open = makeChangelog(pending(['Added', 'One']))
  // Recording the first release moves entries. It must not invent any or precede the series.
  assert.deepEqual(check(open, live, ['CHANGELOG.md']), [])
  assert.match(check(open, live, ['CHANGELOG.md'], null).join(), /no release exists/)
  assert.match(check(open, live.replace('1.0.2', '1.0.1'), ['CHANGELOG.md']).join(), /older than initialVersion/)
  assert.match(check(open, live + '- Late\n', ['CHANGELOG.md']).join(), /must be unreleased: "Late"/)
  // Moving entries is not a declaration for code in the same pull request.
  assert.match(check(open, live).join(), /without a new or updated/)
})

test('released entries cannot be reworded, reclassified or removed, even in a docs-only change', () => {
  for (const entries of [[['Added', 'One (#12)']], [['Fixed', 'One']], [['Added', 'Other']], [['Added', '**Breaking:** One']]]) {
    const next = makeChangelog(pending(), [first[0], ...entries])
    assert.match(check(live, next, ['CHANGELOG.md']).join(), /1\.0\.2 - 2026-12-20: a released entry was edited or removed: "One"/)
  }
  for (const next of ['', makeChangelog(pending())]) {
    assert.match(check(live, next, ['CHANGELOG.md']).join(), /edited or removed/)
  }
  const second = ['1.0.3 - 2026-12-21', ['Fixed', 'Two']]
  const both = makeChangelog(pending(), second, first)
  assert.deepEqual(check(makeChangelog(pending(['Fixed', 'Two']), first), both, ['CHANGELOG.md']), [])
  assert.match(check(both, makeChangelog(pending(), second), ['CHANGELOG.md']).join(), /edited or removed: "One"/)
  // The same wording may describe a later change without hiding the released one.
  assert.deepEqual(check(live, makeChangelog(pending(['Added', 'One']), first)), [])
  // An entry filed under the wrong release can move back. Otherwise the release job would stay blocked.
  assert.deepEqual(check(both, makeChangelog(pending(['Fixed', 'Two']), first), ['CHANGELOG.md']), [])
})

test('docs, tests and CI need no entry, and an internal refactor declares no version', () => {
  const paths = ['README.md', 'CHANGELOG.md', 'tests/a.test.mjs', '.github/workflows/verify.yml', 'scripts/check-docs.mjs']
  assert.deepEqual(check(live, live, paths), [])
  assert.deepEqual(check(live, live, []), [])
  assert.match(check(live, live, [...paths, 'src/a.md']).join(), /entry: src\/a\.md$/)
  assert.deepEqual(check(live, makeChangelog(pending(['Changed', '**Internal:** Refactor']), first)), [])
  assert.equal(isShippedPath('scripts/changelog-pr.mjs'), false)
})

test('an unclear, contradictory or malformed declaration fails for every kind of change', () => {
  for (const [group, text, expected] of [
    ['Changed', 'Refactor', /needs an impact marker/], ['Changed', '**Minor:** x', /needs an impact marker/],
    ['Changed', '**Fix:** **Breaking:** x', /malformed or repeated/], ['Fixed', '**Internal:** x', /contradicts/],
    ['Misc', 'x', /unknown group/],
  ]) {
    for (const path of ['src/App.tsx', 'README.md']) {
      assert.match(check(live, makeChangelog(pending([group, text]), first), [path]).join(), expected)
    }
  }
})

const [merge, base, head] = ['a', 'b', 'c'].map(letter => letter.repeat(40))
function makeGit({ parents = [base, head], missing = [] } = {}) {
  return (command, ...args) => {
    const revision = args[0].split(':')[0]
    if (command === 'rev-list') return [merge, ...parents].join(' ') + '\n'
    if (command === 'ls-tree') return missing.includes(revision) ? '' : '100644 blob x\tCHANGELOG.md\n'
    if (command === 'show') return 'changelog of ' + revision
    assert.deepEqual([command, ...args], ['diff', '--name-only', '--no-renames', '-z', base, merge])
    return 'src/中文.ts\0README.md\0'
  }
}

test('the comparison uses only the test merge and its first parent', () => {
  assert.deepEqual(readPullRequest(merge, makeGit()),
    { paths: ['src/中文.ts', 'README.md'], base: 'changelog of ' + base, next: 'changelog of ' + merge })
  assert.equal(readPullRequest(merge, makeGit({ missing: [base] })).base, '')
  // A shallow clone hides the parents. A plain or octopus commit has no target branch.
  for (const parents of [[], [base], [base, head, head]]) {
    assert.throws(() => readPullRequest(merge, makeGit({ parents })), /test merge with both parents/)
  }
  assert.throws(() => readPullRequest(head, makeGit()), /test merge/)
  for (const commit of [undefined, '', 'HEAD']) assert.throws(() => readPullRequest(commit, makeGit()), /full Git SHA/)
  assert.throws(() => readPullRequest(merge, () => { throw new Error('unreadable') }), /unreadable/)
})

test('the verification workflow runs this check with the history it needs', () => {
  const workflow = readFileSync('.github/workflows/verify.yml', 'utf8')
  assert.match(workflow, /actions\/checkout@[^\n]+\n +with:\n +fetch-depth: 2\n/)
  assert.match(readFileSync('scripts/check-docs.mjs', 'utf8'), /GITHUB_EVENT_NAME === 'pull_request'/)
})

test('a published pull request into main is the release and carries the next version', () => {
  const release = (base, next, paths = ['src/App.tsx']) =>
    checkPullRequest({ paths, base, next, initialVersion: '1.0.2', target: 'main' })
  const fix = ['1.0.3 - 2026-12-21', ['Fixed', 'Two']]
  assert.deepEqual(release(live, makeChangelog(pending(), fix, first)), [])
  // Main has no version before the first release, which is initialVersion whatever its impact.
  assert.deepEqual(release(makeChangelog(pending()), makeChangelog(pending(), ['1.0.2 - 2026-12-20', ['Removed', 'One']])), [])
  for (const [next, message] of [
    [makeChangelog(pending(['Fixed', 'Two']), first), /leave Unreleased empty/],
    [makeChangelog(pending(), ['1.0.4 - 2026-12-21', ['Fixed', 'Two']], first), /expected 1\.0\.3/],
    [makeChangelog(pending(), ['1.0.3 - 2026-12-21', ['Added', 'Two']], first), /expected 1\.1\.0/],
    [makeChangelog(pending(), ['1.0.3 - 2026-12-21', ['Changed', '**Internal:** Two']], first), /Internal-only/],
    [makeChangelog(pending(), ['1.1.0 - 2026-12-22', ['Added', 'Three']], fix, first), /exactly one version/],
    [live, /exactly one version/],
  ]) assert.match(release(live, next).join(), message)
  // A docs-only pull request into main releases nothing and cannot add a version.
  assert.deepEqual(release(live, live, ['README.md']), [])
  assert.match(release(live, makeChangelog(pending(), fix, first), ['README.md']).join(), /must be unreleased/)
  // The build reads the changelog, so changing it is a release even without published files.
  assert.deepEqual(release(live, makeChangelog(pending(), fix, first), ['CHANGELOG.md']), [])
  assert.match(release(live, makeChangelog(pending(), ['1.0.2 - 2026-12-20', ['Added', 'One (#3)']]), ['CHANGELOG.md']).join(),
    /exactly one version/)
  // Only the new section counts: an older section can neither hide a new entry nor give one away.
  const big = makeChangelog(pending(['Removed', 'Big']), first)
  assert.deepEqual(release(big, makeChangelog(pending(), ['2.0.0 - 2026-12-21', ['Removed', 'Big'], ['Fixed', 'Two']], first)), [])
  for (const next of [
    makeChangelog(pending(), fix, ['1.0.2 - 2026-12-20', ['Added', 'One'], ['Removed', 'Big']]),
    makeChangelog(pending(), ['1.1.0 - 2026-12-21', ['Added', 'One'], ['Fixed', 'Two']], ['1.0.2 - 2026-12-20', ['Fixed', 'Other']]),
  ]) assert.match(release(big, next).join(), /released sections unchanged/)
  // Pull requests into dev keep the unreleased rule.
  assert.match(check(live, makeChangelog(pending(), fix, first)).join(), /must be unreleased/)
})
