import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { backupOnce, writeFileAtomic, type HostEnv } from "../host.js";
import type { Change, ClientAdapter, ClientStatus, WriteOptions } from "./types.js";

const ID = "claude-code";
const NAME = "baglam";

/** Use Claude Code's CLI for normal writes. A failed replacement rolls back only the removed user entry. */
const configFile = (h: HostEnv) => join(h.home, ".claude.json");

function get(h: HostEnv) {
  return h.run("claude", ["mcp", "get", NAME]);
}

const samePath = (a: string, b: string) => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();

function matches(h: HostEnv, stdout: string): boolean {
  const cmd = /Command:\s*(.*)/.exec(stdout)?.[1]?.trim();
  if (cmd && !samePath(cmd, h.nodePath)) return false;
  return stdout.includes(h.cliPath) && stdout.includes(`BAGLAM_AGENT=${ID}`);
}

const firstLine = (s: string) => s.split(/\r?\n/).find((l) => l.trim())?.trim() ?? "unknown error";

type ConfigObject = Record<string, unknown>;

function object(value: unknown): ConfigObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as ConfigObject : undefined;
}

function userConfig(file: string): { text: string; data: ConfigObject; servers: ConfigObject } {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { text: "", data: {}, servers: {} };
  if (!stat.isFile()) throw new Error("Claude Code user config is not a regular file; it was left unchanged.");
  const text = readFileSync(file, "utf8");
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { throw new Error("Claude Code user config is not valid JSON; it was left unchanged."); }
  const data = object(parsed);
  if (!data) throw new Error("Claude Code user config is not a JSON object; it was left unchanged.");
  const servers = data.mcpServers === undefined ? {} : object(data.mcpServers);
  if (!servers) throw new Error("Claude Code MCP servers are not a JSON object; they were left unchanged.");
  return { text, data, servers };
}

/** Do not put a prior server's arguments or environment on a shell command line. */
function restoreUserServer(file: string, previous: unknown): string {
  try {
    const latest = userConfig(file);
    if (Object.hasOwn(latest.servers, NAME)) {
      return JSON.stringify(latest.servers[NAME]) === JSON.stringify(previous)
        ? " The previous user entry is still registered."
        : " A different user entry is present; it was left unchanged.";
    }
    const data = { ...latest.data, mcpServers: { ...latest.servers, [NAME]: previous } };
    if (userConfig(file).text !== latest.text) return " The user config changed again; it was left unchanged.";
    writeFileAtomic(file, JSON.stringify(data, null, 2) + "\n", 0o600);
    return " Restored the previous user entry.";
  } catch {
    return " Could not restore the previous user entry automatically; review the config backup before retrying.";
  }
}

export const claudeCode: ClientAdapter = {
  id: ID,
  label: "Claude Code",

  detect: (h) => h.hasCommand("claude"),

  install(h: HostEnv, opts: WriteOptions = {}): Change {
    const file = configFile(h);
    const current = get(h);
    if (current.code === 0 && matches(h, current.stdout)) return { client: ID, file, action: "unchanged" };
    const before = userConfig(file);
    const hadUserEntry = Object.hasOwn(before.servers, NAME);
    if (current.code === 0 && !hadUserEntry) {
      return { client: ID, file, action: "skipped", note: "The existing Bağlam server could not be matched to the user config; it was left unchanged." };
    }
    const action = hadUserEntry ? "updated" : "added";
    if (opts.dryRun) return { client: ID, file, action };
    backupOnce(file);
    if (userConfig(file).text !== before.text) {
      return { client: ID, file, action: "skipped", note: "The user config changed during setup; retry without overwriting it." };
    }
    const failed = (step: string, error: string): Change => ({
      client: ID,
      file,
      action: "skipped",
      note: `claude mcp ${step} failed: ${firstLine(error)}.` +
        (hadUserEntry ? restoreUserServer(file, before.servers[NAME]) : ""),
    });
    if (hadUserEntry) {
      const remove = h.run("claude", ["mcp", "remove", NAME, "-s", "user"]);
      if (remove.code !== 0) return failed("remove", remove.stderr || remove.stdout);
    }
    const add = h.run("claude", [
      "mcp", "add", NAME, "-s", "user", "-e", `BAGLAM_AGENT=${ID}`, "--", h.nodePath, h.cliPath, "mcp",
    ]);
    if (add.code !== 0) return failed("add", add.stderr || add.stdout);
    return { client: ID, file, action };
  },

  uninstall(h: HostEnv, opts: WriteOptions = {}): Change {
    const file = configFile(h);
    if (get(h).code !== 0) return { client: ID, file, action: "absent" };
    if (!opts.dryRun) {
      const r = h.run("claude", ["mcp", "remove", NAME, "-s", "user"]);
      if (r.code !== 0) return { client: ID, file, action: "skipped", note: `claude mcp remove failed: ${firstLine(r.stderr)}` };
    }
    return { client: ID, file, action: "removed" };
  },

  status(h: HostEnv): ClientStatus {
    const installed = h.hasCommand("claude");
    if (!installed) return { installed, registered: false };
    const r = get(h);
    if (r.code !== 0) return { installed, registered: false };
    const args = /Args:\s*(.*)/.exec(r.stdout)?.[1]?.trim().split(/\s+/) ?? [];
    const command = /Command:\s*(.*)/.exec(r.stdout)?.[1]?.trim() ?? "";
    const agent = /BAGLAM_AGENT=(\S+)/.exec(r.stdout)?.[1];
    return {
      installed,
      registered: true,
      entry: { command, args: matches(h, r.stdout) ? [h.cliPath, "mcp"] : args, env: agent ? { BAGLAM_AGENT: agent } : undefined },
    };
  },
};
