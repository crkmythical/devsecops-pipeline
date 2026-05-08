import { describe, test, expect, beforeEach } from "bun:test"
import fc from "fast-check"
import {
  parseInputDir, extractScannerName, collectMRContext,
  buildRequestBody, generateReport, type MRContext,
} from "./sdl_scan"

// Property 1: CLI argument parsing with default
describe("Property 1: CLI argument parsing", () => {
  test("returns provided value or default", () => {
    fc.assert(fc.property(
      fc.array(fc.string({ minLength: 1, maxLength: 20 }), { maxLength: 10 }),
      fc.string({ minLength: 1, maxLength: 50 }),
      (otherArgs, dirValue) => {
        // With --input-dir
        const withFlag = [...otherArgs, "--input-dir", dirValue]
        expect(parseInputDir(withFlag)).toBe(dirValue)
        // Without --input-dir (filter it out)
        const without = otherArgs.filter(a => a !== "--input-dir")
        expect(parseInputDir(without)).toBe("sdl_reports")
      }
    ), { numRuns: 100 })
  })
})

// Property 2: Scanner name extraction and request body construction
describe("Property 2: Scanner name + body", () => {
  test("extracts name and builds correct body", () => {
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 30 }).filter(s => !s.includes("/") && !s.includes("_raw.json")),
      fc.jsonValue(),
      (scannerName, rawJson) => {
        const filename = `${scannerName}_raw.json`
        expect(extractScannerName(filename)).toBe(scannerName)

        const ctx: MRContext = { gitlabInstance: "https://gl.com", projectId: 1, projectPath: "g/p", mrIid: 0, commitSha: "abc", targetBranch: "main" }
        const body = buildRequestBody(scannerName, rawJson, ctx)
        expect(body.source).toBe(scannerName)
        expect(body.rawFindings).toEqual(rawJson)
        expect(body.mrContext).toEqual(ctx)
      }
    ), { numRuns: 100 })
  })
})

// Property 3: MRContext field mapping from CI environment variables
describe("Property 3: MRContext mapping", () => {
  beforeEach(() => {
    Object.keys(process.env).forEach(k => { if (k.startsWith("CI_") || k === "GITLAB_USER_EMAIL") delete process.env[k] })
  })

  test("maps CI env vars correctly", () => {
    fc.assert(fc.property(
      fc.record({
        serverUrl: fc.webUrl(),
        projectId: fc.integer({ min: 1, max: 99999 }),
        projectPath: fc.string({ minLength: 1, maxLength: 50 }),
        mrIid: fc.integer({ min: 0, max: 9999 }),
        commitSha: fc.stringMatching(/^[0-9a-f]{7,40}$/),
        targetBranch: fc.string({ minLength: 1, maxLength: 30 }),
      }),
      (vals) => {
        process.env.CI_SERVER_URL = vals.serverUrl
        process.env.CI_PROJECT_ID = String(vals.projectId)
        process.env.CI_PROJECT_PATH = vals.projectPath
        process.env.CI_MERGE_REQUEST_IID = String(vals.mrIid)
        process.env.CI_COMMIT_SHA = vals.commitSha
        process.env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME = vals.targetBranch

        const ctx = collectMRContext()
        expect(ctx.gitlabInstance).toBe(vals.serverUrl)
        expect(ctx.projectId).toBe(vals.projectId)
        expect(ctx.projectPath).toBe(vals.projectPath)
        expect(ctx.mrIid).toBe(vals.mrIid)
        expect(ctx.commitSha).toBe(vals.commitSha)
        expect(ctx.targetBranch).toBe(vals.targetBranch)
      }
    ), { numRuns: 100 })
  })

  test("mrIid defaults to 0 when not set", () => {
    fc.assert(fc.property(fc.constant(undefined), () => {
      delete process.env.CI_MERGE_REQUEST_IID
      const ctx = collectMRContext()
      expect(ctx.mrIid).toBe(0)
    }), { numRuns: 5 })
  })
})

// Property 4: HTML report contains project metadata and scanner counts
describe("Property 4: HTML report content", () => {
  test("contains metadata and counts", () => {
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 30 }).filter(s => !/[<>"&]/.test(s)),
      fc.stringMatching(/^[0-9a-f]{7,40}$/),
      fc.string({ minLength: 1, maxLength: 20 }),
      fc.array(fc.record({
        name: fc.string({ minLength: 1, maxLength: 20 }).filter(s => !/[<>"&]/.test(s)),
        count: fc.integer({ min: 0, max: 9999 }),
      }), { maxLength: 5 }),
      (projectPath, commitSha, targetBranch, scanners) => {
        const ctx: MRContext = { gitlabInstance: "", projectId: 1, projectPath, mrIid: 0, commitSha, targetBranch }
        const html = generateReport(scanners, ctx)
        expect(html).toContain(projectPath)
        expect(html).toContain(commitSha.slice(0, 7))
        for (const s of scanners) {
          expect(html).toContain(s.name)
          expect(html).toContain(String(s.count))
        }
      }
    ), { numRuns: 100 })
  })
})
