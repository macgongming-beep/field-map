import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

// Local integration only: preserve the previously deployed demo's unrelated features.
const baseline = resolve(process.env.DEMO_SOURCE)
assert.ok(existsSync(join(baseline, '.vercel/project.json')))
assert.equal(JSON.parse(readFileSync(join(baseline, '.vercel/project.json'), 'utf8')).projectId, 'prj_txJm1ruq4OiRnZi3cjz9IXLkGKPG')
const root = process.cwd()
const target = mkdtempSync(join(tmpdir(), 'committed-refresh-demo.'))
for (const name of ['src', 'scripts', 'public', 'docs', 'supabase', 'index.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'vitest.config.ts', 'eslint.config.js', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', '.env.production.local']) {
  cpSync(join(baseline, name), join(target, name), { recursive: true })
}
mkdirSync(join(target, '.vercel'))
cpSync(join(baseline, '.vercel/project.json'), join(target, '.vercel/project.json'))
symlinkSync(join(root, 'node_modules'), join(target, 'node_modules'))
const patch = execFileSync('git', ['diff', process.env.DEMO_BASE_REF ?? '7f70850', '--', 'src', 'scripts/verifySharedReadFreshnessDemo.mjs'])
execFileSync('git', ['apply', '--whitespace=nowarn', '-'], { cwd: target, input: patch })
for (const name of ['src/hooks/storeMutations/refreshCommittedWrite.ts', 'src/hooks/storeMutations/refreshCommittedWrite.test.ts', 'src/components/DesktopMap.save.test.tsx']) {
  cpSync(join(root, name), join(target, name))
}
const output = 'backups/committed-refresh-20261130'
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'source-path.txt'), target)
console.log(target)
