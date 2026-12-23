# magpie-codex-untrusted-input-fix

[English README](./README.md)

一个面向 [Magpie](https://usemagpie.ai) 网关的中间件插件：在协议转换之前，将 Codex 桌面端自动注入的虚拟 `untrusted_input` 工具调用（如交互式 HTML 预览卡片的 `visualization_state_*`）改写为普通 `user` 上下文消息。

## 解决什么问题

当你通过 Magpie 在 Codex 桌面端使用走 Anthropic `/v1/messages` 协议桥接的 Gemini 模型（例如 `gemini-4-neon-cc-format`）时：

1. 一旦某轮回复生成了可视化 HTML 预览卡片，你点击卡片交互后再发消息，Codex 会在历史记录里注入一条虚拟工具调用：`function_call(name="untrusted_input", call_id="visualization_state_...")` 及其 `function_call_output`。
2. 在 `/v1/responses` 转 Anthropic `/v1/messages` 时，因为 Anthropic 协议不允许连续两条 `assistant` 消息，该虚拟 `tool_use` 会被合并进上一轮带有 Gemini `thinking.signature` 的 `assistant` 消息中。
3. 上游 `anthropic-genai-bridge` 还原签名时检测到该消息内混入了原始签名 Part 布局之外的内容，直接抛出 HTTP 500：
   `ValueError: Signed GenAI history contains content outside its Part layout`
   （部分桥接服务还会把整份包含 HTML 代码的请求体打印在 500 报错信息中）。

## 工作原理

- 基于 Magpie 官方 `magpie.middleware` 规范开发，单文件零依赖，直接在网关层同步运行。
- 不含 `untrusted_input` 的普通请求直接返回 `undefined`，**零开销直通**。
- 检测到 `untrusted_input` 时，剥离虚拟工具调用，并将预览交互状态完整转换为 `[UI / visualization state update]` 开头的普通 `user` 消息传给模型。
- **不影响任何真正的编程工具**（`apply_patch`、`exec_command`、`view_image`、MCP 等原封不动）。
- 同时保留交互式 HTML 预览功能，并可直接救活已经卡死报 500 的旧对话。

## 安装

```sh
magpie plugin add github:326263466/magpie-codex-untrusted-input-fix
```

或者在 Magpie 的 **插件 → 发现（GitHub）** 页面中搜索 **Codex Untrusted Input Fix** 安装。

## 配置项（Options）

```json
{
  "enabled": true,
  "header": "[UI / visualization state update]",
  "toolNames": ["untrusted_input"],
  "models": []
}
```

- `enabled`：是否启用改写（默认 `true`）。
- `header`：改写后的 `user` 上下文消息前缀。
- `toolNames`：需要拦截改写的虚拟工具名列表（默认 `["untrusted_input"]`）。
- `models`：可选的模型名过滤（不区分大小写的子串匹配）；留空 `[]` 表示对所有模型生效。

## 协议

MIT
