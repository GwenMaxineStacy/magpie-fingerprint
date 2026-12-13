# Magpie 0.1.6343 可行性与实机安装验证报告

> 验证日期：2026-12-13
> 本机环境：Windows / Magpie `0.1.6343` / 内置 `magpie-bun` `1.4.5` / `lmfpd-sdk` `0.2.2`

## 1. 核心验证结论

| 验证项 | 实测结果 | 说明 |
|---|---|---|
| 无 `hooks`/`auth` 时仅凭 `main` + `magpie.page.service` 拉起宿主 | **通过** | `magpie plugin add d:\Code\magpie-fingerprint` 后，Magpie 自动识别为 `page` + `local service` 插件并调用 `default.server(_input, options)` |
| 实机热安装对正在运行 Agent 的影响 | **零中断** | 安装前后 `magpie.exe` PID 保持 `18504` 未重启，`127.0.0.1:3425` 网关持续 `LISTENING`；`magpie-bun` 热重载后独立监听 `127.0.0.1:3481` |
| `magpie plugin add` 校验阶段行为 | **已观察** | CLI 安装校验时会临时拉起一次短生命周期宿主并分配临时端口（本次实测 `2158`）验证插件导出，随后桌面端常驻 `magpie-bun` 接管并在配置的 `3481` 端口监听 |
| 沙盒通信与回环服务安全基线 | **通过** | `GET /workbench` 返回 `200`（`Cache-Control: no-store`，注入随机 `fp-token`）；无 Token 访问 `/api/health` 返回 `403`；携带 `Origin: null` + 有效 `x-fp-token` 返回 `200` |
| 本机代理环境注意点 | **已适配** | Magpie 启动 `magpie-bun` 时会注入系统代理环境变量（本机为 `HTTP_PROXY=http://127.0.0.1:7897`）；浏览器/测试脚本访问 `127.0.0.1` 回环接口需配置 `NO_PROXY=127.0.0.1,localhost` |
| Dubias 参考库在线下载与缓存 | **通过** | `loadDetector()` 首次拉取缓存成功（`builtAt=2026-12-11T19:13:40.366Z`） |

## 2. 自动化测试与实机检查摘要

- `magpie-bun test test/`：**15 pass / 0 fail（68 assertions）**
  - 四态 + 库外模型判定、模型名归一化、`not_model` 区分
  - Windows CurrentUser DPAPI 经 stdin 往返加解密（命令行不暴露明文）
  - `stripSecrets` 深度脱敏与 `results.jsonl` 自动轮转
  - `Host` / `Origin` / `x-fp-token` 防护（拦截 DNS Rebinding 与 CSRF，无通配符 CORS）
  - 认证 SSE 推送、切页快照恢复、取消中止、后台调度默认关闭与 `lastRunAt` 到期判断
  - `lmfpd-sdk@0.2.2` 全 4 种协议（`responses` / `chat_completions` / `messages` / `gemini`）`buildRequest` 校验
- 实机端口与接口核验：
  - `127.0.0.1:3425`：`LISTENING`（`magpie.exe` PID `18504`）
  - `127.0.0.1:3481`：`LISTENING`（`magpie-bun.exe` PID `34548`）
  - `GET http://127.0.0.1:3481/api/health`（无 Token）→ `403`
  - `GET http://127.0.0.1:3481/api/health`（有效 `x-fp-token` + `Origin: null`）→ `200`
