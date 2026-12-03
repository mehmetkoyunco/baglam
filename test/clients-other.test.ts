import { describe, it, expect } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testHost } from "./helpers.js";
import { codex } from "../src/clients/codex.js";
import { claudeCode } from "../src/clients/claude.js";
import { ALL_CLIENTS } from "../src/clients/index.js";

function codexFile(home: string, content?: string) {
  const dir = join(home, ".codex");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "config.toml");
  if (content !== undefined) writeFileSync(file, content);
  return file;
}

describe("Codex adapter", () => {
  it("codex appends a block to an existing config", () => {
    const host = testHost();
    const original = 'model = "gpt"\n\n[plugins.x]\nenabled = true\n';
    const file = codexFile(host.home, original);
    expect(codex.install(host).action).toBe("updated");
    const text = readFileSync(file, "utf8");
    expect(text.startsWith(original)).toBe(true);
    expect(text).toContain("[mcp_servers.baglam]");
    expect(text).toContain(`command = ${JSON.stringify(host.nodePath)}`);
    expect(text).toContain(`args = [${JSON.stringify(host.cliPath)}, "mcp"]`);
    expect(text).toContain('env = { BAGLAM_AGENT = "codex" }');
    expect(codex.install(host).action).toBe("unchanged");
    expect(codex.status(host)).toMatchObject({ registered: true, entry: { args: [host.cliPath, "mcp"] } });
  });

  it("replaces the block in place, CRLF preserved", () => {
    const host = testHost();
    const before = 'a = 1\r\n';
    const after = '[other]\r\nx = 2\r\n';
    const file = codexFile(host.home, `${before}# baglam:start\r\n[mcp_servers.baglam]\r\ncommand = "old"\r\n# baglam:end\r\n${after}`);
    expect(codex.install(host).action).toBe("updated");
    const text = readFileSync(file, "utf8");
    expect(text.startsWith(before + "# baglam:start\r\n")).toBe(true);
    expect(text.endsWith("# baglam:end\r\n" + after)).toBe(true);
    expect(text).not.toContain('"old"');
    expect(text.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("keeps the tool approvals Codex writes inside our block (\"always allow\")", () => {
    const host = testHost();
    const approvals =
      '\n[mcp_servers.baglam.tools.context_checkpoint]\napproval_mode = "approve"\n\n[mcp_servers.baglam.tools.context_propose]\napproval_mode = "approve"\n';
    const current =
      `# baglam:start\n[mcp_servers.baglam]\ncommand = ${JSON.stringify(host.nodePath)}\nargs = [${JSON.stringify(host.cliPath)}, "mcp"]\n` +
      `env = { BAGLAM_AGENT = "codex" }\n${approvals}# baglam:end\n`;
    const file = codexFile(host.home, current);
    // Same install: nothing to change.
    expect(codex.install(host).action).toBe("unchanged");
    // A new install path rewrites our lines but keeps the approvals.
    expect(codex.install({ ...host, cliPath: "D:/new/dist/cli.js" }).action).toBe("updated");
    const text = readFileSync(file, "utf8");
    expect(text).toContain('args = ["D:/new/dist/cli.js", "mcp"]');
    expect(text).toContain(approvals.trim());
    expect(text.trimEnd().endsWith("# baglam:end")).toBe(true);
    expect(codex.status({ ...host, cliPath: "D:/new/dist/cli.js" })).toMatchObject({ registered: true, entry: { env: { BAGLAM_AGENT: "codex" } } });
  });

  it("codex refuses an unfenced baglam table", () => {
    const host = testHost();
    const original = '[mcp_servers.baglam]\ncommand = "mine"\n';
    const file = codexFile(host.home, original);
    const change = codex.install(host);
    expect(change.action).toBe("skipped");
    expect(change.note).toMatch(/by hand/);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  it("codex uninstall removes only the block", () => {
    const host = testHost();
    const original = 'model = "gpt"\n';
    const file = codexFile(host.home, original);
    codex.install(host);
    expect(codex.uninstall(host).action).toBe("removed");
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(codex.uninstall(host).action).toBe("absent");
  });

  it("codex escapes Windows paths", () => {
    const host = { ...testHost(), nodePath: "C:\\Program Files\\nodejs\\node.exe" };
    const file = codexFile(host.home, "");
    codex.install(host);
    expect(readFileSync(file, "utf8")).toContain('command = "C:\\\\Program Files\\\\nodejs\\\\node.exe"');
    expect(codex.status(host).entry?.command).toBe("C:\\Program Files\\nodejs\\node.exe");
  });
});

describe("Codex adapter: other layouts of the same table", () => {
  for (const [name, content] of [
    ["inline table", 'mcp_servers = { baglam = { command = "x" } }\n'],
    ["dotted keys", '[mcp_servers]\nbaglam.command = "x"\n'],
    ["quoted key", '[mcp_servers."baglam"]\ncommand = "x"\n'],
  ]) {
    it(`refuses ${name}`, () => {
      const host = testHost();
      const file = codexFile(host.home, content);
      expect(codex.install(host).action).toBe("skipped");
      expect(readFileSync(file, "utf8")).toBe(content);
    });
  }
});

describe("Claude Code adapter", () => {
  it("claude first install adds the server with the agent id without removing anything", () => {
    const host = testHost({ commands: { claude: (args) => ({ code: args[1] === "get" ? 1 : 0 }) } });
    expect(claudeCode.detect(host)).toBe(true);
    expect(claudeCode.install(host).action).toBe("added");
    const cmds = host.calls.map((c) => c.slice(0, 3).join(" "));
    expect(cmds).toEqual(["claude mcp get", "claude mcp add"]);
    expect(host.calls[1]).toEqual([
      "claude", "mcp", "add", "baglam", "-s", "user", "-e", "BAGLAM_AGENT=claude-code", "--", host.nodePath, host.cliPath, "mcp",
    ]);
  });

  it("claude install is unchanged when already registered with this cli", () => {
    const host = testHost({
      commands: { claude: (args) => (args[1] === "get" ? { code: 0, stdout: `Args: ${"C:/baglam/dist/cli.js"} mcp\nBAGLAM_AGENT=claude-code` } : { code: 0 }) },
    });
    expect(claudeCode.install(host).action).toBe("unchanged");
    expect(host.calls).toHaveLength(1);
  });

  it("claude restores only the old entry when replacement fails, preserving concurrent unrelated changes", () => {
    const previous = { type: "stdio", command: "/old node", args: ["/old cli.js", "mcp"], env: { BAGLAM_AGENT: "claude-code" } };
    let cfg: string;
    const host = testHost({
      commands: {
        claude: (args) => {
          if (args[1] === "get") return { code: 0, stdout: "Args: C:/old/dist/mcp.js" };
          if (args[1] === "remove") {
            writeFileSync(cfg, JSON.stringify({ existing: "changed", mcpServers: { other: { command: "new-other" } } }));
            return { code: 0 };
          }
          return { code: 1, stderr: "boom: config locked\nmore" };
        },
      },
    });
    cfg = join(host.home, ".claude.json");
    const original = { existing: true, mcpServers: { baglam: previous, other: { command: "other" } } };
    writeFileSync(cfg, JSON.stringify(original));
    const change = claudeCode.install(host);
    expect(change.action).toBe("skipped");
    expect(change.note).toContain("boom: config locked");
    expect(change.note).toContain("Restored the previous user entry");
    expect(JSON.parse(readFileSync(cfg, "utf8"))).toEqual({
      existing: "changed", mcpServers: { other: { command: "new-other" }, baglam: previous },
    });
    expect(JSON.parse(readFileSync(`${cfg}.baglam-backup`, "utf8"))).toEqual(original);
  });

  it("claude skips a detected entry outside the user file", () => {
    const host = testHost({ commands: { claude: () => ({ code: 0, stdout: "Args: ./project-mcp.js" }) } });
    expect(claudeCode.install(host)).toMatchObject({ action: "skipped", note: expect.stringContaining("left unchanged") });
    expect(host.calls.map((c) => c[2])).toEqual(["get"]);
  });

  it("claude does not add after a failed remove or overwrite a simultaneous replacement", () => {
    let cfg: string;
    const host = testHost({
      commands: { claude: (args) => {
        if (args[1] === "get") return { code: 0, stdout: "Args: /old/cli.js" };
        writeFileSync(cfg, '{"mcpServers":{"baglam":{"command":"updated elsewhere"}}}');
        return { code: 1, stderr: "busy" };
      } },
    });
    cfg = join(host.home, ".claude.json");
    writeFileSync(cfg, '{"mcpServers":{"baglam":{"command":"old"}}}');
    expect(claudeCode.install(host)).toMatchObject({ action: "skipped", note: expect.stringContaining("left unchanged") });
    expect(host.calls.map((c) => c[2])).toEqual(["get", "remove"]);
    expect(JSON.parse(readFileSync(cfg, "utf8")).mcpServers.baglam.command).toBe("updated elsewhere");
  });

  it("claude missing is not detected", () => {
    expect(claudeCode.detect(testHost())).toBe(false);
  });

  it("claude backs up ~/.claude.json once and updates when Node path changed (e.g. nvm/Homebrew upgrade)", () => {
    const host = testHost({
      commands: {
        claude: (args) =>
          args[1] === "get"
            ? { code: 0, stdout: `Command: /old/nvm/v22/bin/node\nArgs: ${"C:/baglam/dist/cli.js"} mcp\nBAGLAM_AGENT=claude-code` }
            : { code: 0 },
      },
    });
    const cfg = join(host.home, ".claude.json");
    writeFileSync(cfg, '{"existing":true,"mcpServers":{"baglam":{"command":"/old/nvm/v22/bin/node"}}}\n');
    expect(claudeCode.install(host).action).toBe("updated");
    expect(readFileSync(`${cfg}.baglam-backup`, "utf8")).toBe('{"existing":true,"mcpServers":{"baglam":{"command":"/old/nvm/v22/bin/node"}}}\n');
    expect(host.calls.map((c) => c.slice(0, 3).join(" "))).toEqual(["claude mcp get", "claude mcp remove", "claude mcp add"]);
  });
});

describe("client registry", () => {
  it("ALL_CLIENTS ids are unique and in order", () => {
    expect(ALL_CLIENTS.map((c) => c.id)).toEqual(["claude-code", "codex", "antigravity", "gemini-cli", "cursor", "windsurf", "vscode"]);
  });
});
