/**
 * Local Cursor SDK one-shot for AI source match.
 * Requires: npm i @cursor/sdk (in scripts/ or project), env CURSOR_API_KEY
 *
 * Usage: node scripts/ai-match-sdk.mjs --cwd <repo> --prompt-file <file>
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

function arg(name, fallback = '') {
  const i = process.argv.indexOf(name)
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]
  return fallback
}

const cwd = path.resolve(arg('--cwd', process.cwd()))
const promptFile = arg('--prompt-file')
if (!promptFile) {
  console.error('Missing --prompt-file')
  process.exit(1)
}
if (!process.env.CURSOR_API_KEY) {
  console.error('CURSOR_API_KEY not set')
  process.exit(4)
}

const prompt = readFileSync(promptFile, 'utf8')
const require = createRequire(path.join(cwd, 'package.json'))

let Agent
try {
  ;({ Agent } = await import('@cursor/sdk'))
} catch {
  try {
    ;({ Agent } = require('@cursor/sdk'))
  } catch (e) {
    console.error('Install @cursor/sdk first: npm i @cursor/sdk')
    console.error(String(e))
    process.exit(3)
  }
}

try {
  const result = await Agent.prompt(prompt, {
    apiKey: process.env.CURSOR_API_KEY,
    local: { cwd }
  })
  console.log('SDK_OK', result?.status || 'done')
  if (result?.result) {
    console.log(String(result.result).slice(0, 500))
  }
  process.exit(0)
} catch (e) {
  console.error('SDK_FAIL', e?.message || e)
  process.exit(1)
}
