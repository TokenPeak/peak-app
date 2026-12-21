import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkChangelog } from '../scripts/changelog.mjs'
import { appendEvent } from '../scripts/release.mjs'
import { classifyChange, hasShippedChange, isShippedPath } from '../scripts/release-impact.mjs'
import { bumpVersion } from '../scripts/version.ts'
import { config, firstCommit, makeChangelog, makeFixture, secondCommit, thirdCommit } from './helpers/release-fixture.mjs'

const released = ['Fixed', 'Sample a']
const docsCommit = 'd'.repeat(40)
const classify = (...entries) => classifyChange(makeChangelog(released), makeChangelog(released, ...entries), '1.0.0')

for (const [name, entries, expected] of [
  ['a fix', [['Fixed', 'New']], 'patch'],
  ['a security fix', [['Security', 'New']], 'patch'],
  ['a compatible feature', [['Added', 'New']], 'minor'],
  ['a compatible capability under Changed', [['Changed', '**Feature:** New']], 'minor'],
  ['a compatible fix under Changed', [['Changed', '**Fix:** New']], 'patch'],
  ['a refactor that adds a capability', [['Changed', '**Feature:** Refactor']], 'minor'],
  ['an incompatible change under Added', [['Added', '**Breaking:** New']], 'major'],
  ['a marker that matches its group', [['Fixed', '**Fix:** New'], ['Removed', '**Breaking:** Old']], 'major'],
  ['an internal change next to a feature', [['Changed', '**Internal:** One'], ['Changed', '**Feature:** Two']], 'minor'],
  ['a deprecation', [['Deprecated', 'New']], 'minor'],
  ['a removal', [['Removed', 'New']], 'major'],
  ['a breaking fix', [['Fixed', '**Breaking:** New']], 'major'],
  ['a breaking refactor', [['Changed', '**Breaking:** Refactor']], 'major'],
  ['a refactor without observable change', [['Changed', '**Internal:** Refactor']], 'none'],
  ['a refactor that also fixes a bug', [['Changed', '**Internal:** Refactor'], ['Fixed', 'New']], 'patch'],
  ['the highest of several changes', [['Fixed', 'One'], ['Added', 'Two'], ['Removed', 'Three']], 'major'],
]) test('classifies ' + name + ' as ' + expected, () => assert.equal(classify(...entries), expected))

test('missing, edited, removed or misplaced declarations never default to a patch', () => {
  assert.throws(() => classify(), /without a changelog entry/)
  const check = (base, next) => classifyChange(base, next, '1.0.0')
  const old = makeChangelog(released)
  assert.throws(() => check(old, makeChangelog(['Fixed', 'Reworded'])), /edited or removed/)
  assert.throws(() => check(old, makeChangelog(['Added', 'Other'])), /edited or removed/)
  assert.throws(() => check(old, makeChangelog(['Misc', 'Other'])), /Invalid changelog/)
  const moved = '# Changelog\n\n## Unreleased\n\n## 1.0.0 - 2026-12-20\n\n### Fixed\n\n- Sample a\n'
  assert.throws(() => check(old, moved), /without a changelog entry/)
  assert.throws(() => check(old, moved + '- Late addition\n'), /must be unreleased/)
  // The same wording may describe a later fix. Moving the old entry must not hide it.
  assert.equal(check(old, moved.replace('Unreleased\n', 'Unreleased\n\n### Fixed\n\n- Sample a\n')), 'patch')
})

test('the docs check rejects malformed and misplaced markers', () => {
  for (const entries of [
    [['Changed', 'No level']],
    [['Changed', 'BREAKING: x']], [['Changed', '**Breaking** x']], [['Changed', '**breaking:** x']],
    [['Changed', '**Fix:**x']], [['Changed', '**Fix:**']], [['Changed', '**Minor:** x']], [['Added', 'Breaking change: x']],
    [['Changed', '**Fix:** **Breaking:** x']], [['Fixed', 'x **Breaking:** y']], [['Added', '**Feature:** Fix: x']],
    [['Fixed', '**Internal:** x']], [['Fixed', '**Feature:** x']], [['Added', '**Fix:** x']],
    [['Added', '**Internal:** x']], [['Removed', '**Internal:** x']], [['Deprecated', '**Fix:** x']],
    [['Changed', '**Fix:** x'], ['Changed', '**Breaking:** x']], [['Added', 'x'], ['Changed', '**Internal:** x']],
  ]) {
    assert.ok(checkChangelog(makeChangelog(...entries), null).length, JSON.stringify(entries))
    assert.throws(() => classify(...entries), /Invalid changelog/)
  }
  // Ordinary words are not markers.
  assert.deepEqual(checkChangelog(makeChangelog(['Fixed', '**Breaking:** x'], ['Changed', '**Internal:** y'],
    ['Added', 'Feature list on the home screen'], ['Security', 'Internal links open safely']), null), [])
})

test('only known unpublished paths are ignored and version parts reset', () => {
  for (const path of ['README.md', 'tests/a.test.mjs', '.github/workflows/verify.yml', 'scripts/check-docs.mjs']) {
    assert.equal(isShippedPath(path), false, path)
  }
  for (const path of ['src/a.md', 'public/a.txt', 'index.html', 'package-lock.json', 'vite.config.ts', 'vercel.json',
    'scripts/version.ts', 'scripts/build-version.mjs', 'unknown']) assert.equal(isShippedPath(path), true, path)
  assert.deepEqual(['patch', 'minor', 'major'].map(impact => bumpVersion([1, 2, 3], impact).join('.')),
    ['1.2.4', '1.3.0', '2.0.0'])
  for (const impact of ['none', 'initial', undefined]) assert.throws(() => bumpVersion([1, 2, 3], impact))
  assert.throws(() => bumpVersion([1, 2, Number.MAX_SAFE_INTEGER], 'patch'))
})

test('every script the build loads counts as published', () => {
  const inputs = new Set()
  const visit = path => {
    if (inputs.has(path)) return
    inputs.add(path)
    for (const [, target] of readFileSync(path, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      visit(new URL(target, 'file:///' + path).pathname.slice(1))
    }
  }
  visit('vite.config.ts')
  assert.ok(inputs.has('scripts/site-version.mjs'))
  for (const path of inputs) {
    assert.equal(isShippedPath(path), true, path)
    const tree = sha => [{ path, mode: '100644', type: 'blob', sha }]
    assert.equal(hasShippedChange(tree(firstCommit), tree(secondCommit)), true, path)
  }
})

function commit(fixture, sha, entries, { channel = 'production', sameAs } = {}) {
  fixture.state.changelogs.set(sha, makeChangelog(...entries))
  if (sameAs) fixture.state.published.set(sha, sameAs)
  fixture.state.heads[channel === 'production' ? 'main' : 'dev'] = sha
  return fixture.source(sha, channel)
}

async function live() {
  const fixture = makeFixture()
  const first = await fixture.ready()
  await fixture.change(first, 'first')
  return { fixture, first }
}

for (const [group, version, text = 'New'] of [['Fixed', '2.4.9'], ['Added', '2.5.0'], ['Removed', '3.0.0'],
  ['Changed', '2.4.9', '**Fix:** New'], ['Changed', '2.5.0', '**Feature:** New'], ['Changed', '3.0.0', '**Breaking:** New']]) {
  test('the release job allocates ' + version + ' for ' + group + ' ' + text, async () => {
    const { fixture } = await live()
    const input = commit(fixture, secondCommit, [released, [group, text]])
    const ticket = await fixture.ready(input)
    assert.equal(ticket.version, version)
    assert.equal((await fixture.change(ticket, 'second')).version, version)
  })
}

test('docs-only and internal-only commits reserve nothing, deploy nothing and stay auditable', async () => {
  for (const [entries, options] of [
    [[released], { sameAs: firstCommit }],
    [[released, ['Added', 'Documented early']], { sameAs: firstCommit }],
    [[released, ['Changed', '**Internal:** Refactor']], {}],
  ]) {
    const { fixture } = await live()
    const events = fixture.state.ledger.events.length
    const input = commit(fixture, docsCommit, entries, options)
    assert.equal((await fixture.coordinator.stage(input)).status, 'skipped')
    assert.equal((await fixture.coordinator.auditQueue(input)).status, 'skipped')
    assert.equal(fixture.state.ledger.events.length, events)
    assert.equal(fixture.state.creates, 1)
  }
})

test('undeclared published changes and unreadable evidence block without using a number', async () => {
  for (const tamper of [
    () => {},
    ...[['Changed', 'Ambiguous'], ['Added', '**Internal:** Contradictory']].map(entry =>
      state => { state.changelogs.set(secondCommit, makeChangelog(released, entry)) }),
    state => { state.changelogs.set(secondCommit, '# Changelog\n') },
    state => { state.changelogs.set(firstCommit, makeChangelog(['Fixed', 'Unknown to the new commit'])) },
    state => { state.hook = url => { if (url.pathname.includes('/git/blobs/')) throw new Error('offline') } },
  ]) {
    const { fixture } = await live()
    const input = commit(fixture, secondCommit, [released])
    tamper(fixture.state)
    const events = fixture.state.ledger.events.length
    await assert.rejects(fixture.coordinator.stage(input))
    assert.equal(fixture.state.ledger.events.length, events)
    assert.equal(fixture.state.creates, 1)
  }
})

test('a docs-only commit takes over an unreleased number and retires the old candidate', async () => {
  for (const outcome of ['ready', 'failed']) {
    const { fixture } = await live()
    const entries = [released, ['Added', 'New']]
    const input = commit(fixture, secondCommit, entries)
    if (outcome === 'ready') await fixture.ready(input)
    else {
      const { deploymentId } = await fixture.coordinator.stage(input)
      fixture.state.deployments.get(deploymentId).readyState = 'ERROR'
      await assert.rejects(fixture.coordinator.checkBuild(input.requestId, 'production'), /Build failed/)
    }
    const next = await fixture.ready(commit(fixture, docsCommit, entries, { sameAs: secondCommit }))
    assert.equal(next.version, '2.5.0')
    await assert.rejects(fixture.change(input, 'retired'))
    assert.equal((await fixture.change(next, 'second')).version, '2.5.0')
    // Once live, further docs-only commits need no release at all.
    const later = commit(fixture, thirdCommit, entries, { sameAs: secondCommit })
    assert.equal((await fixture.coordinator.stage(later)).status, 'skipped')
  }
})

test('numbers only go up after a failed major candidate and after a rollback', async () => {
  const { fixture, first } = await live()
  const major = await fixture.ready(commit(fixture, secondCommit, [released, ['Removed', 'Old']]))
  assert.equal(major.version, '3.0.0')
  const fix = await fixture.ready(commit(fixture, thirdCommit, [released, ['Fixed', 'New']]))
  assert.equal(fix.version, '3.0.1')
  await fixture.change(fix, 'fix')
  await fixture.change(first, 'restore', 'rollback')
  const events = fixture.state.ledger.events.length
  const docs = commit(fixture, docsCommit, [released, ['Fixed', 'New']], { sameAs: thirdCommit })
  assert.equal((await fixture.coordinator.stage(docs)).status, 'skipped')
  assert.equal(fixture.state.ledger.events.length, events)
  const next = await fixture.ready(commit(fixture, 'e'.repeat(40), [released, ['Fixed', 'New'], ['Fixed', 'Next']]))
  assert.equal(next.version, '3.0.2')
})

test('dev numbers name the planned release and never repeat when that plan changes', async () => {
  const { fixture } = await live()
  const versions = []
  for (const [sha, group] of [['1', 'Fixed'], ['2', 'Removed'], ['3', 'Fixed'], ['4', 'Removed']]) {
    const input = commit(fixture, sha.repeat(40), [released, [group, 'New']], { channel: 'dev' })
    versions.push((await fixture.ready(input)).version)
  }
  assert.deepEqual(versions, ['2.4.9-dev.1', '3.0.0-dev.1', '2.4.9-dev.2', '3.0.0-dev.2'])
})

test('a live release that changes during classification rejects the reservation', async () => {
  const fixture = makeFixture()
  const first = await fixture.ready()
  // The fixture keeps PR evidence for one commit at a time. Serve each step its own.
  const firstEvidence = { ...fixture.state.evidence }
  const input = commit(fixture, secondCommit, [released, ['Added', 'New']], { channel: 'dev' })
  const devEvidence = { ...fixture.state.evidence }
  const { classify: original } = fixture.store
  fixture.store.classify = async (...args) => {
    fixture.store.classify = original
    const impact = await original(...args)
    Object.assign(fixture.state.evidence, firstEvidence)
    await fixture.change(first, 'first')
    Object.assign(fixture.state.evidence, devEvidence)
    return impact
  }
  await assert.rejects(fixture.coordinator.stage(input), /Stale release classification/)
  assert.equal(fixture.state.creates, 1)
  assert.equal((await fixture.ready({ ...input, requestId: 'fresh' })).version, '2.5.0-dev.1')
})

test('concurrent and repeated requests use one number', async () => {
  const { fixture } = await live()
  const input = commit(fixture, secondCommit, [released, ['Added', 'New']])
  const requests = [input, input, { ...input, requestId: 'other-1' }, { ...input, requestId: 'other-2' }]
  const results = await Promise.allSettled(requests.map(item => fixture.coordinator.stage(item)))
  assert.deepEqual(results.filter(item => item.status === 'fulfilled').map(item => item.value.version), ['2.5.0'])
  await assert.rejects(fixture.coordinator.stage(input), /Already reserved/)
  assert.equal(fixture.state.ledger.events.filter(event => event.type === 'reserve').length, 2)
  assert.equal(fixture.state.creates, 2)
})

test('a caller cannot choose the impact, base, replaced number or version', async () => {
  const { fixture, first } = await live()
  const input = commit(fixture, secondCommit, [released, ['Fixed', 'New']])
  const { evidenceDigest } = await fixture.store.verifySource(input)
  const command = { type: 'reserve', ...input, evidenceDigest, impact: 'patch', baseCommit: firstCommit, replaces: null }
  const revision = JSON.stringify(fixture.state.ledger)
  for (const change of [{ impact: 'major' }, { impact: 'minor' }, { impact: 'none' }, { impact: 'initial' },
    { impact: undefined }, { baseCommit: null }, { baseCommit: thirdCommit }, { replaces: first.requestId },
    { replaces: 'unknown' }, { replaces: undefined }]) {
    await assert.rejects(appendEvent(fixture.store, { ...command, ...change }))
    assert.equal(JSON.stringify(fixture.state.ledger), revision)
  }
  await appendEvent(fixture.store, { ...command, version: '9.9.9' })
  assert.equal(fixture.state.ledger.events.at(-1).version, '2.4.9')
  fixture.state.ledger.events.at(-1).impact = 'minor'
  await assert.rejects(fixture.snapshot(), /Inconsistent/)
  assert.equal(config.initialVersion, '2.4.8')
})
