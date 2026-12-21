import { bumpVersion, isNewerVersion, parseVersion } from './version.ts'

const impactOrder = ['none', 'patch', 'minor', 'major']
const markerImpact = { Breaking: 'major', Feature: 'minor', Fix: 'patch', Internal: 'none' }
// "Changed" does not say whether a change is compatible, so it has no level of its own.
const groupImpact = {
  Added: 'minor', Changed: null, Deprecated: 'minor', Removed: 'major', Fixed: 'patch', Security: 'patch',
}
const groups = Object.keys(groupImpact)
const exactMarker = /^\*\*(Breaking|Feature|Fix|Internal):\*\* (?=\S)/

// Returns the declared level or throws. An unclear declaration never gets a default.
export function getEntryImpact({ group, text }) {
  const marker = exactMarker.exec(text)?.[1]
  const content = text.replace(exactMarker, '')
  if (/^\W*(?:breaking(?: change)?|feature|fix|internal)\W*:/i.test(content) ||
      /\*\*\W*(?:breaking(?: change)?|feature|fix|internal)\W*\*\*/i.test(content)) {
    throw new Error('malformed or repeated impact marker')
  }
  const impact = groupImpact[group]
  if (impact === undefined) throw new Error('unknown group')
  if (!marker) {
    if (impact === null) throw new Error('needs an impact marker')
    return impact
  }
  if (impact !== null && marker !== 'Breaking' && markerImpact[marker] !== impact) {
    throw new Error('impact marker contradicts ' + group)
  }
  return markerImpact[marker]
}

// Top-level list items with their continuation lines, in file order.
export function readEntries(markdown) {
  return markdown.split(/^## /m).slice(1).flatMap(section => {
    const title = section.split('\n', 1)[0]
    return section.split(/^### /m).slice(1).flatMap(block => {
      const group = block.split('\n', 1)[0]
      return block.split(/^- /m).slice(1).map(text => ({ title, group, text: text.trim().replace(/\s+/g, ' ') }))
    })
  })
}

// Released sections newest first, and the entries still under Unreleased.
export function readReleases(markdown) {
  const entries = readEntries(markdown)
  const sections = [...markdown.matchAll(/^## (\d+\.\d+\.\d+) - /gm)].map(([, version]) =>
    ({ version, entries: entries.filter(entry => entry.title.startsWith(version + ' - ')) }))
  return { sections, unreleased: entries.filter(entry => entry.title === 'Unreleased') }
}

export function getHighestImpact(entries) {
  return impactOrder[Math.max(0, ...entries.map(entry => impactOrder.indexOf(getEntryImpact(entry))))]
}

// The first release is initialVersion as is. Each later one raises the previous by its highest impact.
export function getExpectedVersion(previous, impact, initialVersion) {
  if (impact === 'none') throw new Error('Internal-only or empty changes cannot make a release')
  if (!previous) {
    if (initialVersion === null) throw new Error('No release exists until initialVersion is set')
    return initialVersion
  }
  return bumpVersion(parseVersion(previous), impact).join('.')
}

function isDate(value) {
  const date = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

// The changelog records releases. It never allocates a version or proves a deployment.
export function checkChangelog(markdown, initialVersion) {
  const errors = []
  const [, ...sections] = markdown.split(/^## /m)
  if (!sections[0]?.startsWith('Unreleased\n')) errors.push('the first section must be "## Unreleased"')
  let previous
  for (const [index, section] of sections.entries()) {
    const title = section.split('\n', 1)[0]
    const [intro, ...entries] = section.split(/^### /m)
    if (index > 0) {
      const match = /^(\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})$/.exec(title)
      let version
      try {
        version = parseVersion(match?.[1])
      } catch {
        // Reported below together with a malformed date.
      }
      if (!version || !isDate(match[2])) errors.push(`expected "## x.y.z - YYYY-MM-DD", found "${title}"`)
      else {
        if (initialVersion === null) errors.push(`${title}: no release exists until initialVersion is set`)
        else if (isNewerVersion(parseVersion(initialVersion), version)) errors.push(`${title}: older than initialVersion`)
        if (previous && !isNewerVersion(previous, version)) errors.push(`${title}: versions must be unique and newest first`)
        previous = version
      }
      if (!entries.length) errors.push(`${title}: no entries`)
    }
    if (intro.slice(title.length).trim()) errors.push(`${title}: put entries under a group heading`)
    const names = entries.map(entry => entry.split('\n', 1)[0])
    for (const [position, name] of names.entries()) {
      if (!groups.includes(name)) errors.push(`${title}: unknown group "${name}"`)
      if (names.indexOf(name) !== position) errors.push(`${title}: repeated group "${name}"`)
      if (!/^- \S/m.test(entries[position])) errors.push(`${title}: empty group "${name}"`)
    }
  }
  const unreleased = new Map()
  for (const entry of readEntries(markdown)) {
    const { title, text } = entry
    try {
      const impact = getEntryImpact(entry)
      if (title !== 'Unreleased') continue
      const content = text.replace(exactMarker, '')
      if ((unreleased.get(content) ?? impact) !== impact) throw new Error('listed at two impact levels')
      unreleased.set(content, impact)
    } catch (error) {
      errors.push(`${title}: ${error.message}: "${text}"`)
    }
  }
  return errors
}
