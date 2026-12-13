<p align="center">
  <img src="page/icon.png" width="96" height="96" alt="magpie-fingerprint">
</p>

# magpie-fingerprint

Magpie 模型指纹检测页面插件，基于开源 [`lmfpd-sdk`](https://github.com/Ikaleio/dubias)（MIT）。在 Magpie 窗口内提供一个独立工作台页面，**直接点选你已接入 Magpie 的提供商与模型**（也支持外部自定义接口）发起多语种数字指纹检测，不拦截任何 Agent 日常请求。

> **免责声明**：检测结果是基于 Dubias 参考库的封闭集合统计排序，不是模型身份的确定性证明。

## 核心功能

- **Magpie 原生双栏模型选择器**：顶部搜索框 + 左侧提供商图标竖栏（全部 / 星标收藏 / 路由组 / 各提供商）+ 右侧分组模型列表（带 `经 magpie` 标签与星标收藏），直接复用你已登录/已配置的 Magpie 提供商，无需粘贴 API Key。
- **一键快捷检测**：操作栏自带「标准 3 轮 / 快速 1 轮」和「低思考 / 默认思考」分段切换，按模型声明的 `native_endpoints` 与 `reasoning_levels` 自动适配最优协议与推理强度。
- **5 语种透明挑战**：每次检测随机抽取中 / 英 / 日 / 韩 / 法 5 语种数字挑战，实时展示 3 样本进度、首字节耗时（TTFB）、上游 `response_model`，完成后可展开查看挑战题原文与模型输出的数字序列。
- **双保险参考库**：优先联网检查 Dubias 最新参考库；断网或拉取失败时自动回退本地缓存或自定义离线目录（`unified_bank.json` + `shared_detector.bin`），不阻断检测。
- **四态比对 + 桌面告警**：精准区分「一致 / 同家族疑似降级 / 跨家族疑似替换 / 库外模型 / 证据不足 / 非模型输出」，检出异常时显示未读红点角标并触发 Windows 原生桌面通知（Toast，可静音）。
- **后台定时体检与历史对比**：默认关闭，按需开启 6h / 12h / 24h 串行体检，历史记录持久化并自动对比上次结果，支持脱敏 JSON 导出。

## 权限、数据与安全

- **读取权限**：仅声明 `magpie.permissions: ["providers:list"]` 用于显示提供商友好名称，并读取本机 `http://127.0.0.1:3425/v1/models`。
- **回环服务安全**：本地工作台仅监听 `127.0.0.1:3481`（可在插件选项中改端口），强制校验 `Host`、`Origin`（无通配符 CORS）与每次启动随机生成的 `x-fp-token`。
- **数据存储**：`~/.config/magpie/fingerprint/`（`targets.json`、`state.json`、`results.jsonl`）。手动检测的外部 API Key 仅在内存使用不落盘；外部体检目标支持环境变量引用（推荐）或 Windows CurrentUser DPAPI 加密存储。
- **边界限制**：不注册任何网关 middleware/hooks，不影响正在使用的 Agent；回环工作台仅支持桌面端 / 本机浏览器访问。

## 安装

```sh
# 从 GitHub 安装
magpie plugin add github:MyRemme/magpie-fingerprint

# 或从本地目录安装
magpie plugin add ./magpie-fingerprint
```

安装后在 Magpie 左侧栏打开 **Plugins → 模型指纹检测** 即可使用。

## 测试

```sh
bun install
bun test test/
```

---

*English summary*: A standalone Magpie plugin page for LLM model fingerprint detection powered by [`lmfpd-sdk`](https://github.com/Ikaleio/dubias). Pick any connected Magpie provider & model directly (or test external APIs), view 5-language challenge progress in real time, detect same-family downgrades or cross-family substitutions with Windows Toast alerts, and run optional background health checks without intercepting agent traffic.
