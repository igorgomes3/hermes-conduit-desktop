// Lists what Hermes Desktop's plugin SDK hands a plugin: the value exports of
// apps/desktop/src/sdk/index.ts (types are left out: an uncompiled plugin
// can't import one). scripts/sync-hermes-ui.sh writes the list to
// src/vendor/hermes-ui/sdk-exports.json, and test/hermesKit.test.ts holds
// Conduit's kit against it.
//
//   node scripts/hermes-sdk-exports.mjs <hermes-agent>/apps/desktop/src
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'

/** The value exports of one module, following `export * from './x'` into files beside it. */
export function valueExports(file, read = path => readFileSync(path, 'utf8')) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
  const names = new Set()
  const exported = node => ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(each => each.kind === ts.SyntaxKind.ExportKeyword)
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) continue
      const clause = node.exportClause
      if (!clause) {
        const from = node.moduleSpecifier.text
        // Only a neighbouring file can be followed; the SDK's one `export *` is `./areas`.
        if (from.startsWith('.')) for (const name of valueExports(resolve(dirname(file), `${from}.ts`), read)) names.add(name)
      } else if (ts.isNamespaceExport(clause)) names.add(clause.name.text)
      else for (const each of clause.elements) if (!each.isTypeOnly) names.add(each.name.text)
    } else if (ts.isVariableStatement(node) && exported(node)) {
      for (const each of node.declarationList.declarations) if (ts.isIdentifier(each.name)) names.add(each.name.text)
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && exported(node) && node.name) {
      names.add(node.name.text)
    }
  }
  return [...names].sort()
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.argv[2]
  if (!root) {
    console.error('usage: hermes-sdk-exports.mjs <hermes-agent>/apps/desktop/src')
    process.exit(2)
  }
  process.stdout.write(`${JSON.stringify(valueExports(resolve(root, 'sdk/index.ts')), null, 2)}\n`)
}
