import { describe, expect, test } from "bun:test";
import { onRequest } from "./codex-untrusted-input-fix.middleware.js";

describe("codex-untrusted-input-fix middleware", () => {
  test("passes through normal Responses requests untouched (returns undefined)", () => {
    const body = {
      model: "anyrouter/gemini-4-neon-cc-format",
      input: [
        { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
        { type: "function_call", name: "exec_command", call_id: "call_1", arguments: "{}" },
        { type: "function_call_output", call_id: "call_1", output: "ok" },
      ],
    };
    const result = onRequest(structuredClone(body), { protocol: "responses", options: {} });
    expect(result).toBeUndefined();
  });

  test("rewrites Codex synthetic untrusted_input in Responses input into a user message", () => {
    const body = {
      model: "anyrouter/gemini-4-neon-cc-format",
      input: [
        { type: "reasoning", id: "rs_1", encrypted_content: "signed_part" },
        { type: "message", role: "assistant", id: "msg_1", content: [{ type: "output_text", text: "Preview ready" }] },
        { type: "function_call", id: "fc_1", name: "untrusted_input", call_id: "visualization_state_abc", arguments: "{}" },
        {
          type: "function_call_output",
          id: "fco_1",
          call_id: "visualization_state_abc",
          output: [{ type: "input_text", text: "{\"variant\":\"Option 2\"}" }],
        },
        { type: "message", role: "user", content: [{ type: "input_text", text: "Apply Option 2" }] },
      ],
    };

    const result = onRequest(structuredClone(body), { protocol: "responses", options: {} });
    expect(result).toBeDefined();
    expect(result.input).toHaveLength(4);
    expect(result.input[0]).toEqual(body.input[0]);
    expect(result.input[1]).toEqual(body.input[1]);
    expect(result.input[2]).toEqual({
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "[UI / visualization state update]\n{\"variant\":\"Option 2\"}" }],
    });
    expect(result.input[3]).toEqual(body.input[4]);
  });

  test("preserves regular coding tool calls while rewriting untrusted_input", () => {
    const body = {
      model: "anyrouter/gemini-4-neon-cc-format",
      input: [
        { type: "function_call", name: "apply_patch", call_id: "call_patch", arguments: "*** Begin Patch" },
        { type: "function_call_output", call_id: "call_patch", output: "Success" },
        { type: "function_call", name: "untrusted_input", call_id: "visualization_state_xyz", arguments: "{}" },
        { type: "function_call_output", call_id: "visualization_state_xyz", output: "clicked" },
      ],
    };

    const result = onRequest(structuredClone(body), { protocol: "responses", options: {} });
    expect(result.input.map((item) => item.type)).toEqual([
      "function_call",
      "function_call_output",
      "message",
    ]);
    expect(result.input[0].name).toBe("apply_patch");
    expect(result.input[2].role).toBe("user");
  });

  test("rewrites untrusted_input in Anthropic Messages format without touching thinking signature", () => {
    const body = {
      model: "gemini-4-neon",
      messages: [
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "plan", signature: "SIG_123" },
            { type: "text", text: "Preview ready" },
            { type: "tool_use", id: "visualization_state_999", name: "untrusted_input", input: {} },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "visualization_state_999", content: "{\"variant\":\"Option 3\"}" },
            { type: "text", text: "Go with Option 3" },
          ],
        },
      ],
    };

    const result = onRequest(structuredClone(body), { protocol: "anthropic", options: {} });
    expect(result.messages[0].content).toEqual([
      { type: "thinking", thinking: "plan", signature: "SIG_123" },
      { type: "text", text: "Preview ready" },
    ]);
    expect(result.messages[1].content).toEqual([
      { type: "text", text: "[UI / visualization state update]\n{\"variant\":\"Option 3\"}" },
      { type: "text", text: "Go with Option 3" },
    ]);
  });

  test("respects enabled=false and models scoping options", () => {
    const body = {
      model: "anyrouter/gemini-4-neon-cc-format",
      input: [
        { type: "function_call", name: "untrusted_input", call_id: "visualization_state_1", arguments: "{}" },
        { type: "function_call_output", call_id: "visualization_state_1", output: "{}" },
      ],
    };

    expect(onRequest(structuredClone(body), { options: { enabled: false } })).toBeUndefined();
    expect(onRequest(structuredClone(body), { options: { models: ["claude-opus"] } })).toBeUndefined();
    expect(onRequest(structuredClone(body), { options: { models: ["gemini-4-neon-cc-format"] } })).toBeDefined();
  });
});
