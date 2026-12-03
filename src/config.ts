import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canonical project key: absolute, forward slashes, lower-case on Windows, no trailing slash. */
export function normalizeProject(path: string): string {
  let p = resolve(path).normalize("NFC").replace(/\\/g, "/");
  if (process.platform === "win32") p = p.toLowerCase();
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/** Resolve a usable .git directory or a worktree/submodule .git indirection. No subprocess. */
export function gitMetadataDir(dir: string): string | undefined {
  const marker = join(dir, ".git");
  try {
    const info = statSync(marker);
    let gitDir = marker;
    if (!info.isDirectory()) {
      if (!info.isFile() || info.size > 4096) return undefined;
      const file = /^gitdir:[ \t]*(.+)$/m.exec(readFileSync(marker, "utf8"));
      if (!file) return undefined;
      gitDir = resolve(dir, file[1].trim());
    }
    // Some sandboxes and incomplete checkouts expose an empty .git directory.
    // It is not a repository boundary and must not merge unrelated projects under its parent.
    const head = statSync(join(gitDir, "HEAD"));
    return head.isFile() && head.size > 0 ? gitDir : undefined;
  } catch {
    return undefined;
  }
}

export function findGitWorktree(start: string): { root: string; gitDir: string } | undefined {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const gitDir = gitMetadataDir(dir);
    if (gitDir) return { root: dir, gitDir };
    if (dirname(dir) === dir) return undefined;
  }
}

export function resolveDbPath(): string {
  return process.env.BAGLAM_DB?.trim() || join(homedir(), ".baglam", "baglam.db");
}

export function resolveAgentOverride(): string | undefined {
  return process.env.BAGLAM_AGENT?.trim() || undefined;
}
