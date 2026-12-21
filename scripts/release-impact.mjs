import { checkChangelog, getEntryImpact, readEntries } from './changelog.mjs'

const impacts = ['none', 'patch', 'minor', 'major']

// Paths that cannot change the published app. Anything unknown counts as published.
// Scripts that vite.config.ts loads, directly or not, are build inputs. A test checks this list.
export function isShippedPath(path) {
  return !/^(?:[^/]+\.md|\.gitignore|\.env\.example|eslint\.config\.js|(?:\.github|\.claude|tests)\/.+|scripts\/(?!(?:version\.ts|(?:build-version|changelog|git-ledger|release|release-evidence|release-impact|site-version)\.mjs)$).+)$/.test(path)
}

function shippedFiles(tree) {
  return new Map(tree.filter(entry => entry.type !== 'tree' && isShippedPath(entry.path))
    .map(({ path, mode, type, sha }) => [path, [mode, type, sha].join(' ')]))
}

export function hasShippedChange(baseTree, tree) {
  const before = shippedFiles(baseTree)
  const after = shippedFiles(tree)
  return before.size !== after.size || [...after].some(([path, identity]) => before.get(path) !== identity)
}

function countEntries(entries) {
  const counts = new Map()
  for (const { group, text } of entries) {
    const key = group + '\n' + text
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

// Compare declared entries with the live release. Moving an entry under its version
// heading changes nothing. A missing declaration is an error, never a default patch.
export function classifyChange(baseMarkdown, markdown, initialVersion) {
  if (checkChangelog(markdown, initialVersion).length) throw new Error('Invalid changelog')
  const entries = readEntries(markdown)
  const remaining = countEntries(readEntries(baseMarkdown))
  const added = []
  // Numbered sections come last. Match them first so a repeated text stays under Unreleased.
  for (const entry of entries.reverse()) {
    const key = entry.group + '\n' + entry.text
    const count = remaining.get(key) ?? 0
    if (count) remaining.set(key, count - 1)
    else added.push(entry)
  }
  if ([...remaining.values()].some(Boolean)) throw new Error('A released changelog entry was edited or removed')
  if (added.some(entry => entry.title !== 'Unreleased')) throw new Error('New changelog entries must be unreleased')
  if (!added.length) throw new Error('Published files changed without a changelog entry')
  return impacts[Math.max(...added.map(entry => impacts.indexOf(getEntryImpact(entry))))]
}
