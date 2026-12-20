import { parseVersion } from './version.ts'

const groups = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security']

function isDate(value) {
  const date = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

function isNewer(left, right) {
  const index = left.findIndex((part, position) => part !== right[position])
  return index !== -1 && left[index] > right[index]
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
        else if (isNewer(parseVersion(initialVersion), version)) errors.push(`${title}: older than initialVersion`)
        if (previous && !isNewer(previous, version)) errors.push(`${title}: versions must be unique and newest first`)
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
  return errors
}
