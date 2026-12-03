import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ContextStore } from "../src/store.js";
import { createServer } from "../src/server.js";
import { runCli } from "../src/cli.js";
import { testHost } from "./helpers.js";

const text = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "baglam-nudge-"));
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
  let now = 1_700_000_000_000;
  const clock = { set: (t: number) => (now = t), get: () => now };
  const store = new ContextStore(":memory:", () => now);
  const connect = async (agent: string) => {
    const server = createServer(store, { cwd: dir, agent, now: () => now });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: agent, version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  };
  return { dir, store, clock, connect };
}

describe("checkpoint nudges", () => {
  it("every checkpoint reply asks for the next one; a finished task does not", async () => {
    const { connect } = await setup();
    const c = await connect("claude-code");
    const r = text(await c.callTool({ name: "context_checkpoint", arguments: { goal: "Calculator", next: ["add"] } }));
    expect(r).toMatch(/Checkpoint again right after your next step/);
    const done = text(await c.callTool({ name: "context_checkpoint", arguments: { status: "done" } }));
    expect(done).not.toMatch(/Checkpoint again/);
  });

  it("reminds the agent whose own checkpoint went stale, on any other tool call", async () => {
    const { connect, clock } = await setup();
    const c = await connect("claude-code");
    await c.callTool({ name: "context_checkpoint", arguments: { goal: "Calculator", next: ["add"] } });
    clock.set(clock.get() + 4 * 60_000);
    expect(text(await c.callTool({ name: "context_search", arguments: { query: "x" } }))).not.toMatch(/Reminder/);
    clock.set(clock.get() + 2 * 60_000);
    const later = text(await c.callTool({ name: "context_search", arguments: { query: "x" } }));
    expect(later).toMatch(/Reminder: your last checkpoint on "Calculator" was 6 min ago/);
    expect(later).toMatch(/context_checkpoint/);
    // Another agent reading the same project is not nagged about someone else's task.
    const other = await connect("codex");
    expect(text(await other.callTool({ name: "context_search", arguments: { query: "x" } }))).not.toMatch(/Reminder/);
  });

  it("no reminder once the task is done", async () => {
    const { connect, clock } = await setup();
    const c = await connect("claude-code");
    await c.callTool({ name: "context_checkpoint", arguments: { goal: "Calculator", status: "done" } });
    clock.set(clock.get() + 30 * 60_000);
    expect(text(await c.callTool({ name: "context_search", arguments: { query: "x" } }))).not.toMatch(/Reminder/);
  });
});

describe("the next request after a finished task", () => {
  it("the done reply tells the agent to checkpoint a new goal before any further work", async () => {
    const { connect } = await setup();
    const c = await connect("claude-code");
    await c.callTool({ name: "context_checkpoint", arguments: { goal: "Todo app" } });
    const done = text(await c.callTool({ name: "context_checkpoint", arguments: { status: "done" } }));
    expect(done).toMatch(/If the user asks for anything more.*context_checkpoint.*new goal.*before/s);
  });

  it("agent instructions say follow-up requests in the same conversation are new tasks", async () => {
    const { instructionBlock } = await import("../src/instructions.js");
    expect(instructionBlock()).toMatch(/follow-up request in the same conversation/);
  });
});

describe("reminders only for this connection's own task", () => {
  it("a fresh session meeting an older session's stale task is not nagged", async () => {
    const { connect, clock } = await setup();
    const crashed = await connect("claude-code");
    await crashed.callTool({ name: "context_checkpoint", arguments: { goal: "Old task" } });
    clock.set(clock.get() + 60 * 60_000);
    const fresh = await connect("claude-code"); // same client name, new session
    expect(text(await fresh.callTool({ name: "context_search", arguments: { query: "x" } }))).not.toMatch(/Reminder/);
    expect(text(await crashed.callTool({ name: "context_search", arguments: { query: "x" } }))).toMatch(/Reminder/);
  });

  it("a blocked task is not nagged and its reply does not ask for more", async () => {
    const { connect, clock } = await setup();
    const c = await connect("claude-code");
    const r = text(await c.callTool({ name: "context_checkpoint", arguments: { goal: "Waiting", status: "blocked", blockers: "needs the user's API choice" } }));
    expect(r).not.toMatch(/Checkpoint again/);
    clock.set(clock.get() + 30 * 60_000);
    expect(text(await c.callTool({ name: "context_search", arguments: { query: "x" } }))).not.toMatch(/Reminder/);
  });
});

describe("init git hint", () => {
  it("does not blame the folder when a .git folder exists (git missing or refusing)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "baglam-fakegit-"));
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
    const out: string[] = [];
    await runCli(["init", "--project", dir], { store: new ContextStore(":memory:"), project: "x", user: "u", print: (s) => out.push(s), host: testHost() });
    expect(out.join("\n")).not.toMatch(/not a git repository/);
  });

  it("suggests git init when the folder is not a git repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "baglam-nogit-"));
    const out: string[] = [];
    const code = await runCli(["init", "--project", dir], { store: new ContextStore(":memory:"), project: "x", user: "u", print: (s) => out.push(s), host: testHost() });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/not a git repository/);
    expect(out.join("\n")).toMatch(/git init/);
  });

  it("says nothing about git inside a repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "baglam-git-"));
    const { execFileSync } = await import("node:child_process");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const out: string[] = [];
    await runCli(["init", "--project", dir], { store: new ContextStore(":memory:"), project: "x", user: "u", print: (s) => out.push(s), host: testHost() });
    expect(out.join("\n")).not.toMatch(/not a git repository/);
  });
});

describe("reminders and automatic saving", () => {
  it("automatic saves do not silence the reminder about the agent's own checkpoint", async () => {
    const { dir, store, clock, connect } = await setup();
    const c = await connect("claude-code");
    const r = text(await c.callTool({ name: "context_checkpoint", arguments: { goal: "Calc" } }));
    expect(r).toMatch(/Saved progress/);
    const h = store.listHandoffs()[0];
    clock.set(clock.get() + 5 * 60_000);
    store.autoCapture({ project: h.project, branch: h.branch, dir, agent: "claude-code", event: { kind: "edit", files: [join(dir, "a.ts")] } });
    clock.set(clock.get() + 60_000);
    expect(text(await c.callTool({ name: "context_search", arguments: { query: "x" } }))).toMatch(/Reminder: your last checkpoint on "Calc" was 6 min ago/);
  });

  it("a request after 12 idle hours starts a new task: edits do not silence the reminder and it says no checkpoint yet", async () => {
    const { dir, store, clock, connect } = await setup();
    const c = await connect("claude-code");
    await c.callTool({ name: "context_checkpoint", arguments: { goal: "Calc" } });
    const h = store.listHandoffs()[0];
    const auto = (event: Parameters<typeof store.autoCapture>[0]["event"]) =>
      store.autoCapture({ project: h.project, branch: h.branch, dir, agent: "claude-code", event });
    // Overnight, same session: the user's next request starts a new task (only the hook saved it).
    clock.set(clock.get() + 13 * 3_600_000);
    auto({ kind: "prompt", text: "Add dark mode" });
    expect(store.listHandoffs()[0].goal).toBe("Add dark mode");
    // The agent keeps editing every minute, never checkpointing.
    for (let i = 0; i < 6; i++) {
      clock.set(clock.get() + 60_000);
      auto({ kind: "edit", files: [join(dir, `f${i}.ts`)] });
    }
    const r = text(await c.callTool({ name: "context_search", arguments: { query: "x" } }));
    expect(r).toMatch(/Reminder: you have not checkpointed "Add dark mode" yet \(started 6 min ago\)/);
    expect(r).toMatch(/context_checkpoint/);
  });
});
