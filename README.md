# Security Scan Pipeline

SDL 应用安全扫描 GitLab CI 共享模板。业务仓库一行 `include` 接入。

## 接入

```yaml
include:
  - project: "devsecops1410819/devsecops-pipeline"
    ref: main
    file: "templates/sdl-gitlab-ci.yml"
```

零配置，研发无感。所有 scanner 自动并行执行，结果上报 devsecops-gateway。无需修改业务仓库的 `stages` — 模板自动补齐 `test` stage。

## 架构

```
Scanner Jobs (并行)          Process Job
semgrep → semgrep_raw.json  ─┐
stride  → stride_raw.json   ─┤→ sdl_scan.ts → POST /v1/events/raw → gateway
gitleaks→ gitleaks_raw.json ─┘
```

Pipeline 只输出 raw JSON，gateway 统一做 normalize/去重/白名单/MR评论/工单。

## 目录

```
scripts/sdl_scan.ts          # ~90 行 TypeScript (Bun)
templates/sdl-gitlab-ci.yml  # 唯一入口模板
templates/jobs/*.yml         # 5 个 job 定义
Dockerfile                   # 2 行 (bun+git)
```

## 新增扫描器

1. 新建 `templates/jobs/.xxx-scan.yml`（~10 行）
2. Gateway 加 `normalizeXxx` 函数
3. `sdl-gitlab-ci.yml` 加一行 include
4. `.sdl-process.yml` needs 加一行

`sdl_scan.ts` 自动发现 `*_raw.json`，无需改代码。

## 环境变量

| 变量 | 说明 |
|------|------|
| `SDL_GITLAB_HOST` | Runner 内网访问 GitLab 的 host（默认 `CI_SERVER_HOST`，内网不通时覆盖） |
| `GATEWAY_URL` | devsecops-gateway 地址（sdl_scan.ts 上报前会 health check 预检） |
| `SCANNER_TOKEN` | Gateway 鉴权 token |
| `SEMGREP_APP_TOKEN` | Semgrep 平台 token |
| `STRIDE_SCANNER_URL` | STRIDE API 地址 |
| `STRIDE_TRIGGER_TOKEN` | STRIDE 鉴权 token |

所有变量通过 Instance-level CI Variables（Protected + Masked）配置。

## 兼容性

已接入旧模板的业务仓库（`.nuclues-application-scan-ci-semgrep-be.yml` 等）无需改动，旧路径自动转发到新统一模板。新接入仓库请使用 `templates/sdl-gitlab-ci.yml`。

## sdl-process 镜像

`sdl-process` job 默认使用公共镜像 `oven/bun:alpine`，每次运行时 `apk add git`。

如需加速（省去每次安装），可预构建私有镜像推到 ECR：

```bash
# 构建
docker build -t sdl-process:latest -f Dockerfile .

# 打 tag（替换为你的 ECR 地址）
docker tag sdl-process:latest <account>.dkr.ecr.<region>.amazonaws.com/sdl-process:latest

# 推送
aws ecr get-login-password --region <region> | docker login --username AWS --password-stdin <account>.dkr.ecr.<region>.amazonaws.com
docker push <account>.dkr.ecr.<region>.amazonaws.com/sdl-process:latest
```

然后修改 `.sdl-process.yml` 的 `image` 为 ECR 地址，去掉 `before_script` 中的 `apk add` 行即可。
