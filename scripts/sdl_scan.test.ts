import { describe, test, expect, beforeEach } from "bun:test"
import {
  parseInputDir, parseReportOnly, extractScannerName, collectMRContext,
  buildRequestBody, generateReport, generateScannerReport,
  countFindings, extractFindings, type MRContext,
} from "./sdl_scan"

describe("parseInputDir", () => {
  test("returns value after --input-dir", () => {
    expect(parseInputDir(["--input-dir", "my_reports"])).toBe("my_reports")
  })
  test("returns default when --input-dir absent", () => {
    expect(parseInputDir(["--other", "val"])).toBe("sdl_reports")
  })
  test("returns default for empty argv", () => {
    expect(parseInputDir([])).toBe("sdl_reports")
  })
  test("handles --input-dir at end without value", () => {
    expect(parseInputDir(["--input-dir"])).toBe("sdl_reports")
  })
})

describe("extractScannerName", () => {
  test("extracts semgrep from semgrep_raw.json", () => {
    expect(extractScannerName("semgrep_raw.json")).toBe("semgrep")
  })
  test("extracts stride from sdl_reports/stride_raw.json", () => {
    expect(extractScannerName("sdl_reports/stride_raw.json")).toBe("stride")
  })
  test("extracts gitleaks from gitleaks_raw.json", () => {
    expect(extractScannerName("gitleaks_raw.json")).toBe("gitleaks")
  })
})

describe("collectMRContext", () => {
  const origEnv = { ...process.env }
  beforeEach(() => {
    Object.keys(process.env).forEach(k => { if (k.startsWith("CI_") || k === "GITLAB_USER_EMAIL") delete process.env[k] })
  })

  test("reads CI env vars", () => {
    process.env.CI_SERVER_URL = "https://gitlab.example.com"
    process.env.CI_PROJECT_ID = "42"
    process.env.CI_PROJECT_PATH = "group/project"
    process.env.CI_MERGE_REQUEST_IID = "7"
    process.env.CI_COMMIT_SHA = "abc123"
    process.env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME = "main"
    const ctx = collectMRContext()
    expect(ctx.gitlabInstance).toBe("https://gitlab.example.com")
    expect(ctx.projectId).toBe(42)
    expect(ctx.projectPath).toBe("group/project")
    expect(ctx.mrIid).toBe(7)
    expect(ctx.commitSha).toBe("abc123")
    expect(ctx.targetBranch).toBe("main")
  })

  test("defaults mrIid to 0 when not set", () => {
    const ctx = collectMRContext()
    expect(ctx.mrIid).toBe(0)
  })

  test("falls back targetBranch to CI_DEFAULT_BRANCH", () => {
    process.env.CI_DEFAULT_BRANCH = "develop"
    const ctx = collectMRContext()
    expect(ctx.targetBranch).toBe("develop")
  })
})

describe("buildRequestBody", () => {
  test("constructs correct structure", () => {
    const ctx: MRContext = { gitlabInstance: "https://gl.com", projectId: 1, projectPath: "g/p", mrIid: 0, commitSha: "abc", targetBranch: "main" }
    const body = buildRequestBody("semgrep", { results: [1, 2] }, ctx)
    expect(body.source).toBe("semgrep")
    expect(body.rawFindings).toEqual({ results: [1, 2] })
    expect(body.mrContext).toEqual(ctx)
  })
})

describe("generateReport", () => {
  test("contains project metadata", () => {
    const ctx: MRContext = { gitlabInstance: "", projectId: 1, projectPath: "group/proj", mrIid: 5, commitSha: "abc1234567", targetBranch: "main" }
    const html = generateReport([{ name: "semgrep", count: 3 }], ctx)
    expect(html).toContain("group/proj")
    expect(html).toContain("abc1234")
    expect(html).toContain("main")
    expect(html).toContain("semgrep")
    expect(html).toContain("3")
  })

  test("handles empty scanner results", () => {
    const ctx: MRContext = { gitlabInstance: "", projectId: 0, projectPath: "", mrIid: 0, commitSha: "", targetBranch: "" }
    const html = generateReport([], ctx)
    expect(html).toContain("No scanner results found")
  })
})

describe("parseReportOnly", () => {
  test("returns true when --report-only present", () => {
    expect(parseReportOnly(["--report-only", "--input-dir", "x"])).toBe(true)
  })
  test("returns false when --report-only absent", () => {
    expect(parseReportOnly(["--input-dir", "x"])).toBe(false)
  })
  test("returns false for empty argv", () => {
    expect(parseReportOnly([])).toBe(false)
  })
})

describe("extractFindings", () => {
  test("extracts from results array (semgrep)", () => {
    expect(extractFindings({ results: [{ a: 1 }, { a: 2 }] })).toHaveLength(2)
  })
  test("extracts from vulnerabilities array (stride)", () => {
    expect(extractFindings({ vulnerabilities: [{ a: 1 }] })).toHaveLength(1)
  })
  test("extracts from top-level array (gitleaks)", () => {
    expect(extractFindings([{ a: 1 }, { a: 2 }, { a: 3 }])).toHaveLength(3)
  })
  test("extracts from findings array", () => {
    expect(extractFindings({ findings: [{ a: 1 }] })).toHaveLength(1)
  })
  test("returns empty for null/undefined", () => {
    expect(extractFindings(null)).toHaveLength(0)
    expect(extractFindings(undefined)).toHaveLength(0)
  })
  test("returns empty for empty object", () => {
    expect(extractFindings({})).toHaveLength(0)
  })
})

describe("generateScannerReport", () => {
  const ctx: MRContext = { gitlabInstance: "", projectId: 1, projectPath: "g/p", mrIid: 5, commitSha: "abc1234", targetBranch: "main" }

  test("contains scanner name and project info", () => {
    const html = generateScannerReport("semgrep", [], ctx)
    expect(html).toContain("semgrep")
    expect(html).toContain("g/p")
    expect(html).toContain("abc1234")
  })

  test("renders findings with severity and title", () => {
    const findings = [
      { severity: "High", title: "SQL Injection", file_path: "src/a.ts", line_start: 10, description: "bad query" },
    ]
    const html = generateScannerReport("semgrep", findings, ctx)
    expect(html).toContain("SQL Injection")
    expect(html).toContain("src/a.ts")
    expect(html).toContain("🟠")
    expect(html).toContain("bad query")
  })

  test("handles semgrep nested format", () => {
    const findings = [
      { check_id: "rule.xss", path: "src/b.ts", start: { line: 20 }, extra: { severity: "ERROR", message: "xss found", lines: "innerHTML = x" } },
    ]
    const html = generateScannerReport("semgrep", findings, ctx)
    expect(html).toContain("rule.xss")
    expect(html).toContain("src/b.ts")
    expect(html).toContain("innerHTML = x")
  })

  test("handles gitleaks format", () => {
    const findings = [
      { RuleID: "generic-api-key", File: ".env", StartLine: 3, Description: "API key found", Match: "API_KEY=sk-12345" },
    ]
    const html = generateScannerReport("gitleaks", findings, ctx)
    expect(html).toContain("generic-api-key")
    expect(html).toContain(".env")
  })

  test("shows no findings message when empty", () => {
    const html = generateScannerReport("semgrep", [], ctx)
    expect(html).toContain("No findings")
  })

  test("contains disclaimer about raw results", () => {
    const html = generateScannerReport("semgrep", [], ctx)
    expect(html).toContain("原始扫描结果")
    expect(html).toContain("MR 评论为准")
  })

  test("truncates long snippets", () => {
    const longSnippet = "x".repeat(500)
    const findings = [{ severity: "Medium", title: "test", file_path: "a.ts", snippet: longSnippet }]
    const html = generateScannerReport("test", findings, ctx)
    expect(html.length).toBeLessThan(longSnippet.length + 2000)
  })
})


// ── Empty result detection ──────────────────────────────────────────

describe('Empty result detection', () => {
  test('generateReport with empty scannerResults produces valid HTML', () => {
    const ctx: MRContext = {
      gitlabInstance: 'https://gitlab.com',
      projectId: 1,
      projectPath: 'test/repo',
      mrIid: 0,
      commitSha: 'abc1234',
      targetBranch: 'main',
    }
    const html = generateReport([], ctx)
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('No scanner results found')
    expect(html).toContain('test/repo')
  })
})
