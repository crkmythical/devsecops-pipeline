import { describe, test, expect } from "bun:test"
import { parse } from "yaml"
import { readFileSync, readdirSync } from "fs"
import { join } from "path"

const TEMPLATES = join(import.meta.dir, "..", "templates")
const JOBS = join(TEMPLATES, "jobs")

function readYaml(path: string) {
  return parse(readFileSync(path, "utf-8"))
}

describe("YAML Smoke: .sdl-common.yml", () => {
  const yml = readYaml(join(JOBS, ".sdl-common.yml"))
  const base = yml[".sdl-scan-base"]

  test("stage is test", () => expect(base.stage).toBe("test"))
  test("needs is empty array", () => expect(base.needs).toEqual([]))
  test("allow_failure is true", () => expect(base.allow_failure).toBe(true))
  test("has SDL_VERSION variable", () => expect(base.variables.SDL_VERSION).toBeDefined())
  test("has SDL_PROJECT variable", () => expect(base.variables.SDL_PROJECT).toBe("sdl/devsecops-pipeline"))
  test("has SDL_REPO with SDL_GITLAB_HOST", () => expect(base.variables.SDL_REPO).toContain("SDL_GITLAB_HOST"))
  test("artifacts paths includes sdl_reports/", () => expect(base.artifacts.paths).toContain("sdl_reports/"))
  test("before_script creates sdl_reports", () => expect(base.before_script.join(" ")).toContain("mkdir"))
  test("rules cover 4+ conditions", () => expect(base.rules.length).toBeGreaterThanOrEqual(4))
  test("after_script uploads to gateway", () => {
    expect(base.after_script).toBeDefined()
    const script = base.after_script.join("\n")
    expect(script).toContain("GATEWAY_URL")
    expect(script).toContain("v1/events/raw")
    expect(script).toContain("_sdl_post")
  })
})

describe("YAML Smoke: .semgrep-scan.yml", () => {
  const yml = readYaml(join(JOBS, ".semgrep-scan.yml"))
  const job = yml["semgrep-sast-scan"]

  test("extends .sdl-scan-base", () => expect(job.extends).toBe(".sdl-scan-base"))
  test("image contains semgrep", () => expect(job.image).toContain("semgrep"))
  test("timeout is 30 minutes", () => expect(job.timeout).toBe("30 minutes"))
  test("no hardcoded token", () => expect(JSON.stringify(job)).not.toContain("f564ca77"))
})

describe("YAML Smoke: .stride-scan.yml", () => {
  const yml = readYaml(join(JOBS, ".stride-scan.yml"))
  const job = yml["stride-ai-scan"]

  test("extends .sdl-scan-base", () => expect(job.extends).toBe(".sdl-scan-base"))
  test("image contains semgrep", () => expect(job.image).toContain("semgrep"))
  test("resource_group set", () => expect(job.resource_group).toContain("stride-audit"))
  test("rules only MR event", () => {
    expect(job.rules.length).toBe(1)
    expect(JSON.stringify(job.rules[0])).toContain("merge_request_event")
  })
  test("timeout is 10 minutes", () => expect(job.timeout).toBe("10 minutes"))
})

describe("YAML Smoke: .gitleaks-scan.yml", () => {
  const yml = readYaml(join(JOBS, ".gitleaks-scan.yml"))
  const job = yml["gitleaks-secret-scan"]

  test("extends .sdl-scan-base", () => expect(job.extends).toBe(".sdl-scan-base"))
  test("image contains gitleaks", () => {
    const img = typeof job.image === "string" ? job.image : job.image.name
    expect(img).toContain("gitleaks")
  })
  test("timeout is 10 minutes", () => expect(job.timeout).toBe("10 minutes"))
})

describe("YAML Smoke: .sdl-process.yml", () => {
  const yml = readYaml(join(JOBS, ".sdl-process.yml"))
  const job = yml["sdl-process"]

  test("extends .sdl-scan-base", () => expect(job.extends).toBe(".sdl-scan-base"))
  test("image is oven/bun:alpine", () => expect(job.image).toBe("oven/bun:alpine"))
  test("needs 3 scanner jobs with optional", () => {
    expect(job.needs.length).toBe(3)
    for (const n of job.needs) {
      expect(n.optional).toBe(true)
      expect(n.artifacts).toBe(true)
    }
  })
  test("timeout is 5 minutes", () => expect(job.timeout).toBe("5 minutes"))
  test("report artifact 30 days", () => expect(job.artifacts.expire_in).toBe("30 days"))
  test("after_script overridden to empty (no upload)", () => expect(job.after_script).toEqual([]))
})

describe("YAML Smoke: sdl-gitlab-ci.yml", () => {
  const yml = readYaml(join(TEMPLATES, "sdl-gitlab-ci.yml"))

  test("includes all 5 job files", () => {
    const includes = yml.include.map((i: any) => i.local)
    expect(includes).toContain("templates/jobs/.sdl-common.yml")
    expect(includes).toContain("templates/jobs/.semgrep-scan.yml")
    expect(includes).toContain("templates/jobs/.stride-scan.yml")
    expect(includes).toContain("templates/jobs/.gitleaks-scan.yml")
    expect(includes).toContain("templates/jobs/.sdl-process.yml")
  })

  test("declares stages including test", () => {
    expect(yml.stages).toContain("test")
    expect(yml.stages).toContain("build")
    expect(yml.stages).toContain("deploy")
  })
})

describe("YAML Smoke: compat files (旧路径转发)", () => {
  const compatFiles = [
    ".nuclues-application-scan-ci-semgrep-be.yml",
    ".nuclues-application-scan-ci-semgrep-stride.yml",
    "default_gitlab-ci.yml",
  ]

  for (const f of compatFiles) {
    test(`${f} exists and includes sdl-gitlab-ci.yml`, () => {
      const content = readFileSync(join(TEMPLATES, f), "utf-8")
      expect(content).toContain("templates/sdl-gitlab-ci.yml")
    })
  }
})

describe("YAML Smoke: Dockerfile", () => {
  const content = readFileSync(join(import.meta.dir, "..", "Dockerfile"), "utf-8").trim()
  const lines = content.split("\n").filter(l => l.trim())

  test("exactly 2 lines", () => expect(lines.length).toBe(2))
  test("FROM oven/bun:alpine", () => expect(lines[0]).toBe("FROM oven/bun:alpine"))
  test("RUN apk add git", () => expect(lines[1]).toContain("apk add --no-cache git"))
})

describe("Security Smoke: zero hardcoded secrets", () => {
  const SENSITIVE = ["f564ca77", "larksuite.com/base/automation"]

  test("no hardcoded secrets in .ts files", () => {
    for (const f of readdirSync(join(import.meta.dir), { recursive: true }) as string[]) {
      if (!f.endsWith(".ts") || f.includes("node_modules") || f.includes("smoke.test")) continue
      const content = readFileSync(join(import.meta.dir, f), "utf-8")
      for (const s of SENSITIVE) expect(content).not.toContain(s)
    }
  })

  test("no hardcoded secrets in .yml files", () => {
    const ymlFiles = readdirSync(JOBS).filter(f => f.endsWith(".yml"))
    ymlFiles.push(...readdirSync(TEMPLATES).filter(f => f.endsWith(".yml")))
    for (const f of ymlFiles) {
      const path = f.includes("/") ? f : (readdirSync(JOBS).includes(f) ? join(JOBS, f) : join(TEMPLATES, f))
      const content = readFileSync(path, "utf-8")
      for (const s of SENSITIVE) expect(content).not.toContain(s)
    }
  })
})
