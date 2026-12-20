import { readFileSync } from 'node:fs'

type VersionConfig = { initialVersion: string | null; localVersion: string }
export type BuildVersion = {
  version: string
  channel: 'local' | 'preview' | 'dev' | 'production'
  commit: string | null
  binding?: string
}

export function parseVersion(value: unknown) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
    throw new Error('Expected a configured major.minor.patch version')
  }
  const parts = value.split('.').map(Number)
  if (!parts.every(Number.isSafeInteger)) throw new Error('Version component out of range')
  return parts
}

export function isNewerVersion(left: number[], right: number[]) {
  const index = left.findIndex((part, position) => part !== right[position])
  return index !== -1 && left[index] > right[index]
}

export function bumpVersion([major, minor, patch]: number[], impact: string) {
  const next = { major: [major + 1, 0, 0], minor: [major, minor + 1, 0], patch: [major, minor, patch + 1] }[impact]
  if (!next) throw new Error('Unknown release impact')
  return parseVersion(next.join('.'))
}

export function requireCommit(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-f0-9]{40}$/.test(value)) throw new Error('Expected a full Git SHA')
}

export function readVersionConfig(): VersionConfig {
  const config = JSON.parse(readFileSync('release.config.json', 'utf8'))
  parseVersion(config.localVersion)
  if (config.initialVersion !== null) parseVersion(config.initialVersion)
  return config
}

export function formatVersionLabel({ channel, version }: BuildVersion) {
  const suffix = { production: '', dev: '（测试）', preview: '（预览）', local: '（本地）' }
  return 'v' + version + suffix[channel]
}
