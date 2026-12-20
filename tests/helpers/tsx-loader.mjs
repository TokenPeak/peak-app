import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { createElement, Fragment } from 'react'
import ts from 'typescript'

/** Load the real components in Node. Tests may replace globalThis.testElement to observe created elements. */
export function loadComponents() {
  globalThis.testFragment = Fragment
  globalThis.testElement = createElement
  const hooks = registerHooks({
    load(url, context, next) {
      if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' }
      if (/\.(svg|png)$/.test(url)) {
        return { shortCircuit: true, format: 'module', source: 'export default ' + JSON.stringify(url.split('/').pop()) }
      }
      if (!url.endsWith('.tsx')) return next(url, context)
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        fileName: url,
        compilerOptions: {
          module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React,
          jsxFactory: 'globalThis.testElement', jsxFragmentFactory: 'globalThis.testFragment',
        },
      })
      return { shortCircuit: true, format: 'module', source: 'import.meta.env = { PROD: false }\n' + outputText }
    },
  })
  return () => {
    hooks.deregister()
    delete globalThis.testElement
    delete globalThis.testFragment
  }
}
