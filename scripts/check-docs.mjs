import { existsSync, readFileSync } from 'node:fs'
import { checkChangelog } from './changelog.mjs'
import { checkPullRequest, readPullRequest } from './changelog-pr.mjs'
import { readVersionConfig } from './version.ts'
import { orderIds, pageNames, roundPhases, tabNames } from '../src/routes.ts'

const errors = []
const documents = new Map()
for (const file of ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'DESIGN.md', 'CLAUDE.md', 'CHANGELOG.md']) {
  documents.set(file, readFileSync(file, 'utf8').replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, ''))
}

function checkInventory(label, expected, documented) {
  for (const entry of expected) {
    if (!documented.includes(entry)) errors.push(`${label}: missing ${entry}`)
  }
  for (const entry of documented) {
    if (!expected.includes(entry)) errors.push(`${label}: unknown ${entry}`)
  }
}

function headingIds(markdown) {
  return [...markdown.matchAll(/^#{1,6} (.+)$/gm)].map(([, title]) =>
    title.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'))
}

// Only check repository-local Markdown links. No network access is required.
for (const [file, markdown] of documents) {
  for (const [, link] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:[a-z]+:|\/\/)/i.test(link)) continue
    const [path, anchor] = link.split('#')
    const target = path || file
    if (!existsSync(target)) errors.push(`${file}: missing link target ${target}`)
    else if (anchor && documents.has(target) && !headingIds(documents.get(target)).includes(anchor)) {
      errors.push(`${file}: missing heading ${link}`)
    }
  }
}

const scripts = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).scripts)
for (const file of ['README.md', 'AGENTS.md']) {
  const commands = [...documents.get(file).matchAll(/^\| `npm (?:run )?([\w:-]+)` \|/gm)]
  checkInventory(`${file} scripts`, scripts, commands.map(([, command]) => command))
}

const readme = documents.get('README.md')
const design = documents.get('DESIGN.md')
const variables = [...readFileSync('.env.example', 'utf8').matchAll(/^(VITE_\w+)=/gm)]
const documentedVariables = [...readme.matchAll(/^\| `(VITE_\w+)` \|/gm)]
checkInventory('README.md variables', variables.map(match => match[1]), documentedVariables.map(match => match[1]))

// README groups parameterized hashes by kind. DESIGN lists the individual screen examples.
const routes = [
  ...tabNames,
  ...pageNames,
  ...roundPhases.map(phase => 'round/' + phase),
  ...orderIds.map(id => 'order/' + id),
]
const readmeRoutes = []
for (const [, cell, description] of readme.matchAll(/^\| (`#\/[^|]+) \| ([^|]+) \|/gm)) {
  for (const [, route] of cell.matchAll(/`#\/([^`]+)`/g)) {
    if (route === 'order/<id>' || route === 'round/<phase>') {
      const kind = route.split('/')[0]
      for (const [, value] of description.matchAll(/`([\w-]+)`/g)) readmeRoutes.push(kind + '/' + value)
    } else {
      readmeRoutes.push(route)
    }
  }
}
const designRoutes = [...design.matchAll(/^ *\|.*?\| (`#\/[^|]+)\|$/gm)]
  .flatMap(([, cell]) => [...cell.matchAll(/`#\/([^`]+)`/g)].map(match => match[1]))
checkInventory('README.md routes', routes, readmeRoutes)
checkInventory('DESIGN.md routes', routes, designRoutes)

const { initialVersion } = readVersionConfig()
const changelogErrors = new Set(checkChangelog(documents.get('CHANGELOG.md'), initialVersion))
// Only a GitHub pull request run has a target branch to compare with. Other runs need no Git checkout.
if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
  const pullRequest = readPullRequest(process.env.GITHUB_SHA)
  const target = process.env.GITHUB_BASE_REF
  for (const error of checkPullRequest({ ...pullRequest, initialVersion, target })) changelogErrors.add(error)
  console.log(`Compared CHANGELOG.md with the target branch (${pullRequest.paths.length} changed files).`)
}
for (const error of changelogErrors) errors.push('CHANGELOG.md: ' + error)

if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log(`Documentation checks passed (${scripts.length} commands, ${routes.length} routes).`)
}
