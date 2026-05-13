#!/usr/bin/env bun
/**
 * SDL Scan Pipeline — 收集 scanner artifact，上报 gateway，生成报告
 * normalize/过滤/误报/白名单全部由 gateway 处理
 * 零依赖：fetch / Bun.file / Bun.Glob / Bun.env / Bun.spawn 全是 Bun 原生
 */

export interface MRContext {
  gitlabInstance: string
  projectId: number
  projectPath: string
  mrIid: number
  commitSha: string
  targetBranch: string
  committer?: string
}

export function parseInputDir(argv: string[]): string {
  const idx = argv.indexOf("--input-dir")
  return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : "sdl_reports"
}

export function parseReportOnly(argv: string[]): boolean {
  return argv.includes("--report-only")
}

export function extractScannerName(filename: string): string {
  return filename.replace(/^.*\//, "").replace(/_raw\.json$/, "")
}

export function collectMRContext(): MRContext {
  const env = Bun.env
  let committer = env.GITLAB_USER_EMAIL ?? ""
  try {
    const r = Bun.spawnSync(["git", "log", "-1", "--pretty=format:%ce"])
    const out = r.stdout.toString().trim()
    if (out) committer = out
  } catch { /* fallback to env */ }

  return {
    gitlabInstance: env.CI_SERVER_URL ?? "",
    projectId: parseInt(env.CI_PROJECT_ID ?? "0", 10) || 0,
    projectPath: env.CI_PROJECT_PATH ?? "",
    mrIid: parseInt(env.CI_MERGE_REQUEST_IID ?? "0", 10) || 0,
    commitSha: env.CI_COMMIT_SHA ?? "",
    targetBranch: env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME ?? env.CI_DEFAULT_BRANCH ?? "main",
    committer,
  }
}

export function buildRequestBody(scanner: string, raw: unknown, ctx: MRContext) {
  return { source: scanner, rawFindings: raw, mrContext: ctx }
}

export async function uploadToGateway(
  gatewayUrl: string, token: string, scanner: string, raw: unknown, ctx: MRContext
): Promise<number> {
  const body = buildRequestBody(scanner, raw, ctx)
  const resp = await fetch(`${gatewayUrl.replace(/\/$/, "")}/v1/events/raw`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!resp.ok) {
    const text = await resp.text().catch(() => "")
    throw new Error(`Gateway returned ${resp.status}: ${text.slice(0, 200)}`)
  }
  const data = await resp.json().catch(() => ({})) as Record<string, unknown>
  const count = typeof data.data === "object" && data.data !== null ? (data.data as Record<string, unknown>).findings ?? 0 : 0
  console.log(`[SDL] Uploaded ${scanner} → gateway (${resp.status}, ${count} findings)`)
  return count as number
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export function generateReport(scannerResults: { name: string; count: number }[], ctx: MRContext): string {
  const rows = scannerResults.map(s => `<tr><td>${esc(s.name)}</td><td>${s.count}</td></tr>`).join("\n")
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>SDL Scan Report</title>
<style>body{font-family:sans-serif;padding:20px;background:#f5f5f5}
.c{max-width:800px;margin:auto;background:#fff;padding:20px;border-radius:8px}
table{width:100%;border-collapse:collapse;margin-top:15px}
th,td{padding:8px 12px;border-bottom:1px solid #ddd;text-align:left}
th{background:#f0f0f0}</style></head>
<body><div class="c">
<h1>SDL Scan Report</h1>
<table><tr><th>Field</th><th>Value</th></tr>
<tr><td>Project</td><td>${esc(ctx.projectPath || "N/A")}</td></tr>
<tr><td>Commit</td><td>${esc((ctx.commitSha || "N/A").slice(0, 7))}</td></tr>
<tr><td>Branch</td><td>${esc(ctx.targetBranch || "N/A")}</td></tr>
<tr><td>MR</td><td>${ctx.mrIid || "N/A"}</td></tr></table>
<h2>Scanner Results</h2>
<table><tr><th>Scanner</th><th>Findings</th></tr>
${rows || "<tr><td colspan=2>No scanner results found</td></tr>"}
</table></div></body></html>`
}

export function countFindings(raw: unknown): number {
  if (Array.isArray(raw)) return raw.length
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.results)) return obj.results.length
    if (Array.isArray(obj.findings)) return obj.findings.length
    if (Array.isArray(obj.vulnerabilities)) return obj.vulnerabilities.length
  }
  return 0
}

export function extractFindings(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[]
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.results)) return obj.results as Record<string, unknown>[]
    if (Array.isArray(obj.findings)) return obj.findings as Record<string, unknown>[]
    if (Array.isArray(obj.vulnerabilities)) return obj.vulnerabilities as Record<string, unknown>[]
  }
  return []
}

export function generateScannerReport(scanner: string, findings: Record<string, unknown>[], ctx: MRContext): string {
  const sevIcon = (s: string) => {
    switch ((s || '').toUpperCase()) {
      case 'CRITICAL': case 'ERROR': return '🔴'
      case 'HIGH': return '🟠'
      case 'MEDIUM': case 'WARNING': return '🟡'
      default: return '🔵'
    }
  }
  const rows = findings.map((f, i) => {
    const sev = String(f.severity ?? f.Severity ?? f.extra?.severity ?? 'Medium')
    const title = String(f.title ?? f.check_id ?? f.RuleID ?? f.name ?? f.summary ?? `Finding ${i + 1}`)
    const file = String(f.file_path ?? f.path ?? f.File ?? f.component ?? 'N/A')
    const line = f.line_start ?? f.start_line ?? f.StartLine ?? (f.start as Record<string, unknown>)?.line ?? ''
    const desc = String(f.description ?? f.message ?? f.Description ?? f.extra?.message ?? '')
    const snippet = String(f.snippet ?? f.vulnerable_snippet ?? f.extra?.lines ?? f.Match ?? '').slice(0, 300)
    return `<tr>
      <td>${sevIcon(sev)} ${esc(sev)}</td>
      <td>${esc(title)}</td>
      <td>${esc(file)}${line ? ':' + line : ''}</td>
      <td>${esc(desc).slice(0, 200)}</td>
      <td><code>${esc(snippet.replace(/[\r\n]+/g, ' '))}</code></td>
    </tr>`
  }).join("\n")

  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>${esc(scanner)} — SDL Scan Report</title>
<style>body{font-family:sans-serif;padding:20px;background:#f5f5f5}
.c{max-width:1100px;margin:auto;background:#fff;padding:20px;border-radius:8px}
table{width:100%;border-collapse:collapse;margin-top:15px}
th,td{padding:8px 12px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}
th{background:#f0f0f0}code{font-size:12px;word-break:break-all}
.note{color:#888;font-size:13px;margin-top:10px}</style></head>
<body><div class="c">
<h1>${esc(scanner)} Scan Report</h1>
<table><tr><th>Field</th><th>Value</th></tr>
<tr><td>Project</td><td>${esc(ctx.projectPath || "N/A")}</td></tr>
<tr><td>Commit</td><td>${esc((ctx.commitSha || "N/A").slice(0, 7))}</td></tr>
<tr><td>Branch</td><td>${esc(ctx.targetBranch || "N/A")}</td></tr>
<tr><td>Findings</td><td>${findings.length}</td></tr></table>
<h2>Findings</h2>
<table><tr><th>Severity</th><th>Title</th><th>Location</th><th>Description</th><th>Snippet</th></tr>
${rows || "<tr><td colspan=5>No findings</td></tr>"}
</table>
<p class="note">⚠️ 此为原始扫描结果（未去重/未加白），最终结果以 MR 评论为准</p>
</div></body></html>`
}

async function checkGatewayHealth(gatewayUrl: string): Promise<boolean> {
  try {
    const resp = await fetch(`${gatewayUrl.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(5000) })
    if (resp.ok) {
      console.log(`[SDL] Gateway reachable: ${gatewayUrl}`)
      return true
    }
    console.error(`[SDL] Gateway returned ${resp.status} — uploads will likely fail`)
    return false
  } catch (e: any) {
    console.error(`[SDL] Gateway unreachable: ${gatewayUrl} — ${e.message}`)
    console.error(`[SDL] Check GATEWAY_URL and network connectivity from Runner`)
    return false
  }
}

async function main() {
  const inputDir = parseInputDir(process.argv)
  const reportOnly = parseReportOnly(process.argv)
  const ctx = collectMRContext()
  const gatewayUrl = Bun.env.GATEWAY_URL
  const token = Bun.env.SCANNER_TOKEN

  // Upload mode: check gateway and upload (skip in --report-only mode)
  let gatewayOk = false
  if (!reportOnly && gatewayUrl && token) {
    gatewayOk = await checkGatewayHealth(gatewayUrl)
  } else if (!reportOnly) {
    console.warn("[SDL] GATEWAY_URL or SCANNER_TOKEN not set, skipping upload")
  }

  const scannerResults: { name: string; count: number }[] = []
  const uploads: Promise<void>[] = []

  // Collect all raw JSON files first to detect empty results
  const rawFiles: string[] = []
  for await (const file of new Bun.Glob(`${inputDir}/*_raw.json`).scan()) {
    rawFiles.push(file)
  }

  if (rawFiles.length === 0) {
    console.error("[SDL WARNING] No scanner results found in sdl_reports/. Check scanner job logs for failures (image pull, network, timeout).")
    const html = generateReport([], ctx)
    await Bun.write(`${inputDir}/report.html`, html)
    console.log(`[SDL] Report: ${inputDir}/report.html (0 scanners — empty)`)
    return
  }

  for (const file of rawFiles) {
    const scanner = extractScannerName(file)
    try {
      const raw = await Bun.file(file).json()
      const findings = extractFindings(raw)
      const localCount = findings.length

      // Generate per-scanner report
      const scannerHtml = generateScannerReport(scanner, findings, ctx)
      await Bun.write(`${inputDir}/${scanner}_report.html`, scannerHtml)

      if (!reportOnly && gatewayOk && gatewayUrl && token) {
        uploads.push(
          uploadToGateway(gatewayUrl, token, scanner, raw, ctx)
            .then(count => { scannerResults.push({ name: scanner, count }) })
            .catch(e => {
              console.error(`[SDL] Upload failed for ${scanner}:`, e.message)
              scannerResults.push({ name: scanner, count: localCount })
            })
        )
      } else {
        scannerResults.push({ name: scanner, count: localCount })
      }
    } catch (e: unknown) {
      console.error(`[SDL] Error processing ${file}:`, e instanceof Error ? e.message : String(e))
    }
  }

  await Promise.allSettled(uploads)

  // Generate summary report
  const html = generateReport(scannerResults, ctx)
  await Bun.write(`${inputDir}/report.html`, html)
  console.log(`[SDL] Report: ${inputDir}/report.html (${scannerResults.length} scanners)`)
  if (reportOnly) console.log(`[SDL] Report-only mode: upload skipped`)
}

if (import.meta.main) main()
