/**
 * GitLab CI YAML lint — validates all job template files.
 *
 * Checks that every `script`, `before_script`, `after_script` item
 * is a string (not an object/mapping). This catches the common
 * "config should be a string or nested array of strings" error
 * caused by unquoted colons in YAML list items.
 *
 * Run: bun test scripts/lint-ci-yaml.test.ts
 */

import { describe, test, expect } from 'bun:test'
import { parse } from 'yaml'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

const JOBS_DIR = 'templates/jobs'
const ENTRY_FILE = 'templates/sdl-gitlab-ci.yml'

function assertScriptItems(jobName: string, key: string, items: unknown[]): void {
  items.forEach((item, i) => {
    if (Array.isArray(item)) {
      // Nested array is allowed (up to 10 levels) — recurse
      assertScriptItems(jobName, `${key}[${i}]`, item)
    } else if (typeof item !== 'string') {
      throw new Error(
        `${jobName}.${key}[${i}] is ${typeof item} instead of string. ` +
        `Value: ${JSON.stringify(item).slice(0, 200)}. ` +
        `Likely cause: unquoted colon in YAML list item.`
      )
    }
  })
}

describe('GitLab CI YAML lint', () => {
  const jobFiles = readdirSync(JOBS_DIR).filter(f => f.endsWith('.yml'))

  for (const file of jobFiles) {
    test(`${file} — script items are all strings`, () => {
      const content = readFileSync(join(JOBS_DIR, file), 'utf8')
      const doc = parse(content)
      if (!doc || typeof doc !== 'object') return

      for (const [jobName, job] of Object.entries(doc)) {
        if (!job || typeof job !== 'object') continue
        const jobObj = job as Record<string, unknown>

        for (const key of ['script', 'before_script', 'after_script']) {
          const items = jobObj[key]
          if (!items) continue
          if (!Array.isArray(items)) {
            // Single string is valid
            expect(typeof items).withContext(`${jobName}.${key} is not string or array`).toBe('string')
            continue
          }
          assertScriptItems(jobName, key, items)
        }
      }
    })
  }

  test('entry template parses without error', () => {
    const content = readFileSync(ENTRY_FILE, 'utf8')
    expect(() => parse(content)).not.toThrow()
  })
})
