// Moves the Unreleased entries under the version they raise. Run on dev before the dev-to-main pull request,
// then commit CHANGELOG.md there. It reads main's newest version from origin/main as last fetched (no network)
// and edits only CHANGELOG.md. No credentials.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { checkChangelog, getExpectedVersion, getHighestImpact, readReleases } from './changelog.mjs'
import { readVersionConfig } from './version.ts'

// `released` is main's newest version. A section prepared earlier but not on main yet takes the new
// entries too, so dev can keep receiving changes while its release pull request is open.
export function prepareRelease(markdown, released, initialVersion, date) {
  const errors = checkChangelog(markdown, initialVersion)
  if (errors.length) throw new Error('Fix CHANGELOG.md first: ' + errors[0])
  const { sections, unreleased } = readReleases(markdown)
  const index = released === undefined ? sections.length : sections.findIndex(section => section.version === released)
  if (index === -1) throw new Error(`main's newest version ${released} is not in CHANGELOG.md`)
  if (index > 1) throw new Error('More than one version is waiting for main')
  const entries = [...unreleased, ...(index ? sections[0].entries : [])]
  const version = getExpectedVersion(released, getHighestImpact(entries), initialVersion)
  // [intro, Unreleased, waiting section if any, released sections...], each merged group keeps its text.
  const parts = markdown.split(/^(?=## )/m)
  if (!parts[1]?.startsWith('## Unreleased\n')) throw new Error('Expected a title above ## Unreleased')
  const groups = new Map()
  for (const part of parts.slice(1, 2 + index)) {
    for (const block of part.split(/^(?=### )/m).slice(1)) {
      const name = block.split('\n', 1)[0].slice(4)
      groups.set(name, [...groups.get(name) ?? [], block.slice(block.indexOf('\n') + 1).trim()])
    }
  }
  const section = `## ${version} - ${date}\n` + [...groups].map(([name, items]) => `\n### ${name}\n\n${items.join('\n')}\n`).join('')
  const rest = parts.slice(2 + index).join('')
  const next = parts[0] + '## Unreleased\n\n' + section + (rest && '\n' + rest)
  if (checkChangelog(next, initialVersion).length) throw new Error('The prepared changelog is invalid')
  return { version, markdown: next }
}

if (import.meta.main) {
  // A stale origin/main can only fold too much, which the pull request check into main rejects.
  const main = execFileSync('git', ['show', 'origin/main:CHANGELOG.md'], { encoding: 'utf8' })
  const { version, markdown } = prepareRelease(readFileSync('CHANGELOG.md', 'utf8'), readReleases(main).sections[0]?.version,
    readVersionConfig().initialVersion, new Date().toISOString().slice(0, 10))
  writeFileSync('CHANGELOG.md', markdown)
  console.log(`Prepared ${version}. Commit CHANGELOG.md on dev, then open or update the dev-to-main pull request.`)
}
