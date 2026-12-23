const DEFAULT_HEADER = "[UI / visualization state update]";
const DEFAULT_TOOL_NAMES = ["untrusted_input"];

function resolveOptions(ctx) {
  const raw = ctx && typeof ctx === "object" && ctx.options && typeof ctx.options === "object"
    ? ctx.options
    : {};
  const enabled = raw.enabled !== false;
  const header = typeof raw.header === "string" && raw.header.trim().length > 0
    ? raw.header
    : DEFAULT_HEADER;
  const toolNames = Array.isArray(raw.toolNames) && raw.toolNames.length > 0
    ? new Set(raw.toolNames.filter((name) => typeof name === "string" && name.length > 0))
    : new Set(DEFAULT_TOOL_NAMES);
  const models = Array.isArray(raw.models)
    ? raw.models.filter((item) => typeof item === "string" && item.trim().length > 0)
    : [];
  return { enabled, header, toolNames, models };
}

function matchesModel(model, patterns) {
  if (!patterns || patterns.length === 0) return true;
  if (typeof model !== "string" || model.length === 0) return false;
  const lower = model.toLowerCase();
  for (const pattern of patterns) {
    if (lower.includes(pattern.toLowerCase())) return true;
  }
  return false;
}

function normalizeResponsesOutput(output, header) {
  if (typeof output === "string") {
    return [{ type: "input_text", text: `${header}\n${output}` }];
  }
  if (Array.isArray(output)) {
    const parts = [];
    let prefixed = false;
    for (const part of output) {
      if (part && typeof part === "object") {
        if ((part.type === "input_text" || part.type === "text") && typeof part.text === "string") {
          const text = prefixed ? part.text : `${header}\n${part.text}`;
          prefixed = true;
          parts.push({ type: "input_text", text });
        } else if (part.type === "input_image") {
          parts.push(part);
        } else {
          const serialized = JSON.stringify(part);
          const text = prefixed ? serialized : `${header}\n${serialized}`;
          prefixed = true;
          parts.push({ type: "input_text", text });
        }
      } else if (part != null) {
        const str = String(part);
        const text = prefixed ? str : `${header}\n${str}`;
        prefixed = true;
        parts.push({ type: "input_text", text });
      }
    }
    return parts.length > 0 ? parts : [{ type: "input_text", text: header }];
  }
  if (output != null) {
    return [{ type: "input_text", text: `${header}\n${JSON.stringify(output)}` }];
  }
  return [{ type: "input_text", text: header }];
}

function normalizeAnthropicToolResult(content, header) {
  if (typeof content === "string") {
    return [{ type: "text", text: `${header}\n${content}` }];
  }
  if (Array.isArray(content)) {
    const blocks = [];
    let prefixed = false;
    for (const blk of content) {
      if (blk && typeof blk === "object") {
        if (blk.type === "text" && typeof blk.text === "string") {
          const text = prefixed ? blk.text : `${header}\n${blk.text}`;
          prefixed = true;
          blocks.push({ type: "text", text });
        } else if (blk.type === "image") {
          blocks.push(blk);
        } else {
          const serialized = JSON.stringify(blk);
          const text = prefixed ? serialized : `${header}\n${serialized}`;
          prefixed = true;
          blocks.push({ type: "text", text });
        }
      } else if (blk != null) {
        const str = String(blk);
        const text = prefixed ? str : `${header}\n${str}`;
        prefixed = true;
        blocks.push({ type: "text", text });
      }
    }
    return blocks.length > 0 ? blocks : [{ type: "text", text: header }];
  }
  if (content != null) {
    return [{ type: "text", text: `${header}\n${JSON.stringify(content)}` }];
  }
  return [{ type: "text", text: header }];
}

function rewriteResponsesInput(body, options) {
  const input = body.input;
  if (!Array.isArray(input)) return false;

  const untrustedCallIds = new Set();
  for (const item of input) {
    if (
      item &&
      typeof item === "object" &&
      item.type === "function_call" &&
      typeof item.name === "string" &&
      options.toolNames.has(item.name) &&
      typeof item.call_id === "string"
    ) {
      untrustedCallIds.add(item.call_id);
    }
  }
  if (untrustedCallIds.size === 0) return false;

  const nextInput = [];
  for (const item of input) {
    if (
      item &&
      typeof item === "object" &&
      item.type === "function_call" &&
      typeof item.name === "string" &&
      options.toolNames.has(item.name) &&
      typeof item.call_id === "string" &&
      untrustedCallIds.has(item.call_id)
    ) {
      continue;
    }
    if (
      item &&
      typeof item === "object" &&
      item.type === "function_call_output" &&
      typeof item.call_id === "string" &&
      untrustedCallIds.has(item.call_id)
    ) {
      nextInput.push({
        type: "message",
        role: "user",
        content: normalizeResponsesOutput(item.output, options.header),
      });
      continue;
    }
    nextInput.push(item);
  }

  body.input = nextInput;
  return true;
}

function rewriteAnthropicMessages(body, options) {
  const messages = body.messages;
  if (!Array.isArray(messages)) return false;

  const untrustedToolIds = new Set();
  for (const msg of messages) {
    if (!msg || msg.role !== "assistant" || !Array.isArray(msg.content)) continue;
    for (const blk of msg.content) {
      if (
        blk &&
        typeof blk === "object" &&
        blk.type === "tool_use" &&
        typeof blk.name === "string" &&
        options.toolNames.has(blk.name) &&
        typeof blk.id === "string"
      ) {
        untrustedToolIds.add(blk.id);
      }
    }
  }
  if (untrustedToolIds.size === 0) return false;

  const nextMessages = [];
  for (const msg of messages) {
    if (!msg || !Array.isArray(msg.content)) {
      nextMessages.push(msg);
      continue;
    }
    if (msg.role === "assistant") {
      const filtered = msg.content.filter(
        (blk) =>
          !(
            blk &&
            typeof blk === "object" &&
            blk.type === "tool_use" &&
            typeof blk.name === "string" &&
            options.toolNames.has(blk.name) &&
            typeof blk.id === "string" &&
            untrustedToolIds.has(blk.id)
          )
      );
      if (filtered.length > 0) {
        nextMessages.push({ ...msg, content: filtered });
      }
    } else if (msg.role === "user") {
      const nextContent = [];
      for (const blk of msg.content) {
        if (
          blk &&
          typeof blk === "object" &&
          blk.type === "tool_result" &&
          typeof blk.tool_use_id === "string" &&
          untrustedToolIds.has(blk.tool_use_id)
        ) {
          nextContent.push(...normalizeAnthropicToolResult(blk.content, options.header));
        } else {
          nextContent.push(blk);
        }
      }
      nextMessages.push({ ...msg, content: nextContent });
    } else {
      nextMessages.push(msg);
    }
  }

  body.messages = nextMessages;
  return true;
}

export function onRequest(body, ctx) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return;

  const options = resolveOptions(ctx);
  if (!options.enabled) return;
  if (!matchesModel(body.model, options.models)) return;

  let changed = false;
  if (rewriteResponsesInput(body, options)) changed = true;
  if (rewriteAnthropicMessages(body, options)) changed = true;

  if (!changed) return;
  return body;
}
