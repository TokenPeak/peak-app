import assert from 'node:assert/strict'
import test from 'node:test'
import { checkChangelog } from '../scripts/changelog.mjs'

const unreleased = '# Changelog\n\n## Unreleased\n\n### Added\n\n- Sample entry\n'
const release = title => `\n## ${title}\n\n### Fixed\n\n- Sample fix\n`

test('accepts unreleased changes, an empty Unreleased section and ordered releases', () => {
  assert.deepEqual(checkChangelog(unreleased, null), [])
  assert.deepEqual(checkChangelog('# Changelog\n\n## Unreleased\n' + release('1.0.0 - 2026-12-20'), '1.0.0'), [])
  // Numeric order, not text order.
  assert.deepEqual(checkChangelog(unreleased + release('1.0.10 - 2026-12-21') + release('1.0.9 - 2026-12-20'), '1.0.9'), [])
})

test('refuses to list a release before the first version is configured', () => {
  assert.match(checkChangelog(unreleased + release('1.0.0 - 2026-12-20'), null).join(), /no release exists/)
})

for (const [name, markdown, expected] of [
  ['an empty file', '', /first section/],
  ['a release above Unreleased', release('1.0.0 - 2026-12-20') + unreleased, /first section/],
  ['a repeated Unreleased section', unreleased + '\n## Unreleased\n', /expected "## x\.y\.z/],
  ['a dev version', unreleased + release('1.0.0-dev.1 - 2026-12-20'), /expected "## x\.y\.z/],
  ['a leading zero', unreleased + release('1.00.0 - 2026-12-20'), /expected "## x\.y\.z/],
  ['a missing date', unreleased + release('1.0.0'), /expected "## x\.y\.z/],
  ['an impossible date', unreleased + release('1.0.0 - 2026-02-30'), /expected "## x\.y\.z/],
  ['a version before the series', unreleased + release('0.9.9 - 2026-12-20'), /older than initialVersion/],
  ['a repeated version', unreleased + release('1.0.0 - 2026-12-20').repeat(2), /unique and newest first/],
  ['ascending versions', unreleased + release('1.0.9 - 2026-12-20') + release('1.0.10 - 2026-12-21'), /unique and newest first/],
  ['a release without entries', unreleased + '\n## 1.0.0 - 2026-12-20\n', /no entries/],
  ['an unknown group', unreleased.replace('Added', 'Misc'), /unknown group/],
  ['a repeated group', unreleased + '\n### Added\n\n- Again\n', /repeated group/],
  ['an empty group', unreleased.replace('- Sample entry', ''), /empty group/],
  ['an entry outside a group', unreleased.replace('### Added\n', ''), /group heading/],
]) {
  test('rejects ' + name, () => assert.match(checkChangelog(markdown, '1.0.0').join('\n'), expected))
}
