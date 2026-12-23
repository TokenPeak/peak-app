import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'

const walletActions = new Set(['sendTransaction', 'sendTransfer', 'signTransaction', 'signData', 'signMessage', 'tonProof'])
// A TON wallet ownership proof belongs only to the member login flow. It cannot move funds.
const proofFiles = new Set(['src/tonProof.ts', 'src/screens/MemberLoginScreen.tsx'])
const secretKey = /^VITE_.*(?:SECRET|PRIVATE_KEY|PASSWORD|PASSWD|TOKEN|API_?KEY|MNEMONIC|SEED|CREDENTIAL|SIGNING|ACCESS_?KEY)/i
const monitoringComponents = new Map([
  ['@vercel/analytics/react', 'Analytics'],
  ['@vercel/speed-insights/react', 'SpeedInsights'],
])
const errors = []

function checkSource(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const isApp = file === 'src/App.tsx'
  const componentNames = new Map()
  const mountedComponents = new Set()
  let hasRouteFilter = false

  function report(node, message) {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source))
    errors.push(`${file}:${line + 1}:${character + 1}: ${message}`)
  }

  // Limit monitoring to the two React components. Namespace, track and inject
  // imports would introduce a second path around the reviewed beforeSend hook.
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue
    const moduleName = statement.moduleSpecifier.text
    const bindings = statement.importClause?.namedBindings
    const imports = bindings && ts.isNamedImports(bindings) ? bindings.elements : []
    if (isApp && moduleName === './monitoring.ts') {
      hasRouteFilter = imports.some(item => !item.propertyName && item.name.text === 'routeOnly')
    }
    if (!/^@vercel\/(analytics|speed-insights)(\/|$)/.test(moduleName)) continue
    const expected = monitoringComponents.get(moduleName)
    const [item] = imports
    if (!isApp || !expected || statement.importClause?.name || imports.length !== 1 ||
        (item.propertyName ?? item.name).text !== expected) {
      report(statement, 'Only route-filtered Vercel components in App.tsx are allowed.')
      continue
    }
    componentNames.set(item.name.text, expected)
  }

  function inspect(node, inTradeSheet = false) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'TradeSheet') inTradeSheet = true
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
      const name = node.text
      if (walletActions.has(name) && !(name === 'tonProof' && proofFiles.has(file))) report(node, `Static demo cannot use ${name}.`)
      if (secretKey.test(name)) report(node, 'Secret-like VITE_ names are forbidden in browser code.')
      if (inTradeSheet && ['setTimeout', 'setInterval', 'signed', 'confirming'].includes(name)) {
        report(node, 'TradeSheet must wait for the user and cannot simulate signing.')
      }
      if (ts.isStringLiteralLike(node) && /^@vercel\/(analytics|speed-insights)(\/|$)/.test(name)
          && !ts.isImportDeclaration(node.parent)) {
        report(node, 'Do not load monitoring outside the approved static imports.')
      }
    }
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const component = componentNames.get(node.tagName.getText(source))
      if (component) {
        const props = node.attributes.properties
        const filter = props.find(prop => ts.isJsxAttribute(prop) && prop.name.text === 'beforeSend')
        const handler = filter?.initializer
        if (!handler || !ts.isJsxExpression(handler) || handler.expression?.getText(source) !== 'routeOnly'
            || props.some(ts.isJsxSpreadAttribute)) {
          report(node, `<${component}> requires beforeSend={routeOnly} without prop spreads.`)
        }
        mountedComponents.add(component)
      }
    }
    ts.forEachChild(node, child => inspect(child, inTradeSheet))
  }
  inspect(source)

  if (isApp) {
    if (!hasRouteFilter) errors.push(`${file}: import routeOnly from ./monitoring.ts.`)
    for (const component of monitoringComponents.values()) {
      if (!mountedComponents.has(component)) errors.push(`${file}: missing filtered <${component}>.`)
    }
  }
}

for (const entry of readdirSync('src', { recursive: true })) {
  if (/\.[cm]?[jt]sx?$/.test(entry) && !entry.endsWith('.d.ts')) {
    checkSource('src/' + entry.replaceAll('\\', '/'))
  }
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('Monitoring and static wallet checks passed.')
}
