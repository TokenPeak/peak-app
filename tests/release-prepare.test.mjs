import assert from 'node:assert/strict'
import test from 'node:test'
import { checkChangelog } from '../scripts/changelog.mjs'
import { prepareRelease } from '../scripts/release-prepare.mjs'

const intro = '# Changelog\n\nIntro.\n\n## Unreleased\n'
const withPending = (markdown, group, text) => markdown.replace('## Unreleased\n', `## Unreleased\n\n### ${group}\n\n- ${text}\n`)
const main = intro + '\n## 1.0.2 - 2026-12-20\n\n### Changed\n\n- **Breaking:** One\n'
const prepared = intro + '\n## 1.0.3 - 2026-12-21\n\n### Fixed\n\n- Two\n' + main.slice(intro.length)

test('the first release is initialVersion whatever its impact, and each later one follows its entries', () => {
  const first = prepareRelease(intro + '\n### Changed\n\n- **Breaking:** One\n', undefined, '1.0.2', '2026-12-20')
  assert.deepEqual(first, { version: '1.0.2', markdown: main })
  const second = prepareRelease(withPending(first.markdown, 'Fixed', 'Two'), '1.0.2', '1.0.2', '2026-12-21')
  assert.deepEqual(second, { version: '1.0.3', markdown: prepared })
  assert.deepEqual(checkChangelog(second.markdown, '1.0.2'), [])
  for (const [group, text, version] of [['Added', 'Three', '1.1.0'], ['Changed', '**Feature:** Three', '1.1.0'],
    ['Removed', 'Three', '2.0.0'], ['Security', 'Three', '1.0.4']]) {
    assert.equal(prepareRelease(withPending(second.markdown, group, text), '1.0.3', '1.0.2', '2026-12-22').version, version)
  }
})

test('entries that reach dev after prepare join the version still waiting for main', () => {
  // Main has no release yet, so the waiting 1.0.2 takes the new entry and stays initialVersion.
  assert.deepEqual(prepareRelease(withPending(main, 'Added', 'Two'), undefined, '1.0.2', '2026-12-21'), { version: '1.0.2',
    markdown: intro + '\n## 1.0.2 - 2026-12-21\n\n### Added\n\n- Two\n\n### Changed\n\n- **Breaking:** One\n' })
  // Main has 1.0.2. The waiting 1.0.3 merges groups and is raised again by the new entries.
  assert.deepEqual(prepareRelease(withPending(prepared, 'Fixed', 'Three'), '1.0.2', '1.0.2', '2026-12-22'), { version: '1.0.3',
    markdown: intro + '\n## 1.0.3 - 2026-12-22\n\n### Fixed\n\n- Three\n- Two\n' + main.slice(intro.length) })
  assert.equal(prepareRelease(withPending(prepared, 'Added', 'Four'), '1.0.2', '1.0.2', '2026-12-22').version, '1.1.0')
})

test('nothing to release, internal-only work or an unexpected changelog prepares nothing', () => {
  for (const [markdown, released, initialVersion, message] of [
    [intro, undefined, '1.0.2', /Internal-only or empty/],
    [withPending(intro, 'Changed', '**Internal:** One'), undefined, '1.0.2', /Internal-only/],
    [withPending(intro, 'Changed', 'One'), undefined, '1.0.2', /Fix CHANGELOG.md first/],
    [withPending(intro, 'Fixed', 'One'), undefined, null, /initialVersion/],
    [main, '1.0.1', '1.0.2', /not in CHANGELOG.md/],
    [prepared, undefined, '1.0.2', /More than one version/],
    ['## Unreleased\n\n### Fixed\n\n- One\n', undefined, '1.0.2', /title above/],
  ]) assert.throws(() => prepareRelease(markdown, released, initialVersion, '2026-12-20'), message)
})
