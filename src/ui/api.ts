import { KINDS, type Entry, type EntryPatch, type Kind, type Status } from "../store.js";
import { scanEntryFields } from "../guards.js";
import { detectClients } from "../setup.js";
import { HOOK_INSTALLERS } from "../clients/hooks.js";
import type { HookClient } from "../hooks/normalize.js";
import { HttpError, route, type Route } from "./http.js";
import { existsSync } from "node:fs";
import { gitSnapshot } from "../git.js";
import { briefBudgetFromEnv, formatBrief, resumePrompt, sharedResumeRecords } from "../format.js";
import { exportJson, exportMarkdown, importJson } from "../portable.js";
import { VERSION } from "../version.js";
import type { PanelContext } from "./server.js";

type Body = Record<string, unknown>;

const STATUSES: (Status | "active")[] = ["active", "proposed", "approved", "rejected", "superseded", "retired"];

function obj(body: unknown): Body {
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : {};
}

function str(v: unknown, field: string, opts: { optional?: boolean } = {}): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return undefined;
    throw new HttpError(400, `${field} is required`);
  }
  if (typeof v !== "string") throw new HttpError(400, `${field} must be text`);
  return v;
}

function strList(v: unknown, field: string): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new HttpError(400, `${field} must be a list of text`);
  return v as string[];
}

function kindOf(v: unknown): Kind | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (!KINDS.includes(v as Kind)) throw new HttpError(400, `kind must be one of: ${KINDS.join(", ")}`);
  return v as Kind;
}

function intParam(q: URLSearchParams, name: string, fallback: number, max: number): number {
  const raw = q.get(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `${name} must be a whole number`);
  return Math.min(n, max);
}

function patchOf(v: unknown): EntryPatch {
  const p = obj(v);
  return {
    title: str(p.title, "title", { optional: true }),
    body: str(p.body, "body", { optional: true }),
    rationale: p.rationale === undefined ? undefined : (str(p.rationale, "rationale", { optional: true }) ?? ""),
    tags: strList(p.tags, "tags"),
    audience: strList(p.audience, "audience"),
    kind: kindOf(p.kind),
  };
}

/** The panel's JSON API. Every route runs behind the session cookie and Host/Origin checks. */
export function panelApi(ctx: PanelContext): Route[] {
  const { store, user, host } = ctx;
  const withSimilar = (e: Entry) => ({
    ...e,
    similar: e.similarTo.map((id) => store.get(id)).filter((x): x is Entry => !!x),
  });

  // Detecting tools and probing CLI configs (like `claude mcp get`) spawns subprocesses (~1-2 s);
  // cache that static setup probe briefly so approve/reject/SSE refreshes stay instant (<5 ms),
  // while hookSeen() is always read live from SQLite.
  const TOOLS_CACHE_MS = 30_000;
  let toolsCache: {
    at: number;
    items: { id: string; label: string; registered: boolean; hooks: { installed: boolean; problem?: string } | null }[];
  } | null = null;
  const probeTools = (fresh: boolean) => {
    const now = Date.now();
    if (!fresh && toolsCache && now - toolsCache.at < TOOLS_CACHE_MS) return toolsCache.items;
    const items = detectClients(host).map((c) => {
      const hooks = HOOK_INSTALLERS[c.id as HookClient];
      const hs = hooks?.status(host);
      return {
        id: c.id,
        label: c.label,
        registered: c.status(host).registered,
        hooks: hs ? { installed: hs.installed, ...(hs.problem ? { problem: hs.problem } : {}) } : null,
      };
    });
    toolsCache = { at: now, items };
    return items;
  };

  return [
    route("GET", "/api/overview", ({ query }) => {
      const projects = store.listProjects();
      const seen = store.hookSeen();
      return {
        user,
        version: VERSION,
        projects,
        pendingTotal: projects.reduce((n, p) => n + p.pending, 0),
        tools: probeTools(query.get("fresh") === "1").map((t) => ({
          id: t.id,
          label: t.label,
          registered: t.registered,
          autoSave: t.hooks ? { ...t.hooks, lastSeen: seen[t.id]?.at ?? null } : null,
        })),
      };
    }),

    route("GET", "/api/projects", ({ query }) => ({
      items: store.listProjects({ includeArchived: query.get("archived") === "1" }).map((p) => ({
        ...p,
        autonomous: store.isAutonomous(p.key),
        task: store.listHandoffs(p.key).find((h) => h.status !== "done") ?? null,
      })),
    })),

    route("GET", "/api/pending", ({ query }) => ({
      items: store.pending(query.get("project") || undefined).map(withSimilar),
    })),

    route("POST", "/api/entries", ({ body }) => {
      const b = obj(body);
      const project = str(b.project, "project")!;
      const kind = kindOf(b.kind);
      if (!kind) throw new HttpError(400, `kind must be one of: ${KINDS.join(", ")}`);
      const title = str(b.title, "title")!;
      const content = str(b.body, "body")!;
      const rationale = str(b.rationale, "rationale", { optional: true });
      const tags = strList(b.tags, "tags");
      const audience = strList(b.audience, "audience");
      const supersedes = str(b.supersedes, "supersedes", { optional: true });
      let ttlDays: number | undefined;
      if (b.ttlDays !== undefined && b.ttlDays !== null && b.ttlDays !== "") {
        const n = Number(b.ttlDays);
        if (!Number.isInteger(n) || n < 1 || n > 3650) {
          throw new HttpError(400, "ttlDays must be a whole number between 1 and 3650");
        }
        ttlDays = n;
      }
      const force = b.force === true;
      const secrets = scanEntryFields({ title, body: content, rationale, tags, audience });
      if (secrets.length && !force) {
        throw new HttpError(409, "This looks like it contains a secret. Confirm to save it anyway.", { secrets });
      }
      if (!force && !supersedes) {
        const similar = store.findSimilar(project, { title, body: content }, { kind, limit: 3 });
        if (similar.length) {
          throw new HttpError(409, "This looks similar to an existing record. Confirm to keep both, or replace the existing one.", { similar });
        }
      }
      return store.addApproved({ project, kind, title, body: content, rationale, tags, audience, ttlDays, supersedes }, user);
    }),

    route("POST", "/api/entries/:id/approve", ({ params, body }) =>
      store.approve(params.id, user, str(obj(body).note, "note", { optional: true })),
    ),

    route("POST", "/api/entries/:id/reject", ({ params, body }) =>
      store.reject(params.id, user, str(obj(body).note, "note", { optional: true })),
    ),

    route("POST", "/api/entries/:id/edit", ({ params, body }) => {
      const b = obj(body);
      const patch = patchOf(b.patch);
      const base = patchOf(b.base);
      // Check the reviewed values and scan the merged content under the same write lock as the edit.
      const check = (current: Entry) => {
        const fields = Object.keys(patch) as (keyof EntryPatch)[];
        const checked = fields.filter((key) => b.approve === true || b.force === true || patch[key] !== undefined);
        // Older panels have no baseline. Their first edit is safe only while the record is unedited.
        if (b.base !== undefined || current.editedAt !== null) {
          if (checked.some((key) => base[key] === undefined)) {
            throw new HttpError(428, "Reopen the editor to load the current record.");
          }
          const conflicts = checked.filter((key) => JSON.stringify(base[key]) !== JSON.stringify(current[key] ?? ""));
          if (conflicts.length) throw new HttpError(409, "Record changed while editing.", { conflicts, current });
        }
        const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
        const secrets = scanEntryFields({ ...current, ...changes });
        if (secrets.length && b.force !== true) {
          throw new HttpError(409, "This looks like it contains a secret. Confirm to save it anyway.", { secrets });
        }
      };
      return b.approve === true
        ? store.editAndApprove(params.id, patch, user, check)
        : store.edit(params.id, patch, user, check);
    }),

    route("POST", "/api/entries/:id/retire", ({ params, body }) =>
      store.retire(params.id, user, str(obj(body).note, "note", { optional: true })),
    ),

    // Approves exactly the proposals the owner was shown; anything that arrived since stays pending.
    route("POST", "/api/approve-all", ({ body }) => {
      const ids = strList(obj(body).ids, "ids");
      if (!ids?.length) throw new HttpError(400, "ids is required: the proposals that were shown");
      const r = store.approveMany(ids, user);
      return { approved: r.approved.length, skipped: r.skipped.length };
    }),

    route("GET", "/api/entries/:id", ({ params }) => {
      const entry = store.get(params.id);
      if (!entry) throw new HttpError(404, `unknown entry ${params.id}`);
      return { entry: withSimilar(entry), history: store.history(params.id) };
    }),

    route("GET", "/api/record-agents", ({ query }) => store.recordAgents(query.get("project") || undefined)),

    route("GET", "/api/records", ({ query }) => {
      const status = query.get("status") || undefined;
      if (status && !STATUSES.includes(status as Status)) throw new HttpError(400, `status must be one of: ${STATUSES.join(", ")}`);
      return store.query({
        project: query.get("project") || undefined,
        status: status as Status | "active" | undefined,
        kind: kindOf(query.get("kind")),
        agent: query.get("agent") || undefined,
        tag: query.get("tag") || undefined,
        text: query.get("q") || undefined,
        limit: intParam(query, "limit", 50, 200),
        offset: intParam(query, "offset", 0, 1_000_000),
      });
    }),

    route("POST", "/api/projects/:id/rename", ({ params, body }) => {
      store.renameProject(params.id, str(obj(body).name, "name")!);
      return { ok: true };
    }),

    route("POST", "/api/projects/:id/archive", ({ params }) => {
      store.archiveProject(params.id, user);
      return { ok: true };
    }),

    route("POST", "/api/projects/:id/restore", ({ params }) => {
      store.restoreProject(params.id, user);
      return { ok: true };
    }),

    route("DELETE", "/api/projects/:key", ({ params, body }) => {
      const project = store.listProjects({ includeArchived: true }).find((p) => p.key === params.key);
      if (!project) throw new HttpError(404, `unknown project ${params.key}`);
      if (obj(body).confirm !== project.name) {
        throw new HttpError(400, `type the project name "${project.name}" to confirm permanent deletion`);
      }
      return { deleted: store.deleteProject(params.key, user) };
    }),

    // ---- Handoffs (work in progress) ----

    route("GET", "/api/handoffs", ({ query }) => ({
      items: store.listHandoffs(query.get("project") || undefined).filter((h) => h.status !== "done"),
    })),

    route("GET", "/api/handoffs/:project/:branch", async ({ params }) => {
      const handoff = store.getHandoff(params.project, params.branch);
      if (!handoff) throw new HttpError(404, `no task in progress on ${params.branch}`);
      const git = handoff.dir && existsSync(handoff.dir) ? await gitSnapshot(handoff.dir, handoff.updatedAt) : null;
      return { handoff, history: store.handoffHistory(params.project, params.branch, 30), git };
    }),

    route("GET", "/api/handoffs/:project/:branch/prompt", async ({ params }) => {
      const handoff = store.getHandoff(params.project, params.branch);
      if (!handoff) throw new HttpError(404, `no task in progress on ${params.branch}`);
      const git = handoff.dir && existsSync(handoff.dir) ? await gitSnapshot(handoff.dir, handoff.updatedAt) : null;
      const projectName = store.listProjects({ includeArchived: true }).find((p) => p.key === params.project)?.name ?? params.project;
      const records = sharedResumeRecords(store, params.project);
      return { text: resumePrompt({ projectName, dir: handoff.dir, handoff, git, records }) };
    }),

    route("POST", "/api/handoffs/:project/:branch/clear", ({ params }) => {
      if (!store.clearHandoff(params.project, params.branch, user)) throw new HttpError(404, `no task in progress on ${params.branch}`);
      return { ok: true };
    }),

    // ---- Autonomous mode: share now, review afterwards ----

    route("GET", "/api/projects/:key/autonomous", ({ params }) => ({ on: store.isAutonomous(params.key) })),

    route("POST", "/api/projects/:key/autonomous", ({ params, body }) => {
      const on = obj(body).on;
      if (typeof on !== "boolean") throw new HttpError(400, "on must be true or false");
      store.setAutonomous(params.key, on, user);
      return { on };
    }),

    // ---- Automatic saving from tool hooks ----

    route("GET", "/api/projects/:key/capture", ({ params }) => ({ on: store.isAutoCapture(params.key) })),

    route("POST", "/api/projects/:key/capture", ({ params, body }) => {
      const on = obj(body).on;
      if (typeof on !== "boolean") throw new HttpError(400, "on must be true or false");
      store.setAutoCapture(params.key, on, user);
      return { on };
    }),

    route("GET", "/api/review",({ query }) => ({ items: store.unreviewed(query.get("project") || undefined) })),

    route("POST", "/api/review/keep", ({ body }) => {
      const ids = strList(obj(body).ids, "ids");
      if (!ids?.length) throw new HttpError(400, "ids is required");
      return { kept: store.keep(ids, user) };
    }),

    route("POST", "/api/entries/:id/undo", ({ params }) => store.undoAuto(params.id, user)),

    route("GET", "/api/trust", ({ query }) => ({ items: store.listTrustRules(query.get("project") || undefined) })),

    route("POST", "/api/trust", ({ body }) => {
      const b = obj(body);
      const projectId = b.projectId === null ? null : str(b.projectId, "projectId")!;
      return store.addTrustRule({ projectId, agent: str(b.agent, "agent", { optional: true }), kind: kindOf(b.kind) });
    }),

    route("DELETE", "/api/trust/:id", ({ params }) => {
      if (!store.removeTrustRule(params.id)) throw new HttpError(404, `no trust rule ${params.id}`);
      return { ok: true };
    }),

    // ---- Export & import ----

    route("GET", "/api/export", ({ query }) => {
      const format = query.get("format") || "json";
      if (format !== "json" && format !== "md") throw new HttpError(400, "format must be json or md");
      const project = query.get("project") || undefined;
      if (format === "md") {
        if (!project) throw new HttpError(400, "choose a project to export Markdown");
        const projectName = store.listProjects({ includeArchived: true }).find((p) => p.key === project)?.name ?? "project";
        const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "context";
        return { format: "md", filename: `${slug}-CONTEXT.md`, content: exportMarkdown(store, project) };
      }
      const data = exportJson(store, { project });
      const date = new Date().toISOString().slice(0, 10);
      const suffix = project
        ? (store.listProjects({ includeArchived: true }).find((p) => p.key === project)?.name ?? "project")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "project"
        : "all";
      return { format: "json", filename: `baglam-${suffix}-${date}.json`, content: JSON.stringify(data, null, 2) };
    }),

    route("POST", "/api/import", ({ body }) => {
      const b = obj(body);
      if (b.data === undefined) throw new HttpError(400, "data is required");
      return importJson(store, b.data, { force: b.force === true, by: user, source: "panel" });
    }, { maxBody: 10_000_000 }),

    // ---- Live agent brief preview, activity timeline & memory pulse stats ----

    route("GET", "/api/activity", ({ query }) => {
      return store.recentActivity({
        project: query.get("project") || undefined,
        limit: intParam(query, "limit", 50, 200),
      });
    }),

    route("GET", "/api/brief", async ({ query }) => {
      const projectKey = query.get("project") || undefined;
      const agent = query.get("agent")?.trim() || "*";
      const budgetTokens = briefBudgetFromEnv();
      const now = Date.now();
      const weekMs = 7 * 24 * 3_600_000;
      const byKind: Record<Kind, number> = { decision: 0, convention: 0, preference: 0, fact: 0, warning: 0 };

      if (!projectKey) {
        const allProjects = store.listProjects();
        const active = store.query({ status: "active", limit: 2000, offset: 0 });
        let expiringSoon = 0;
        for (const e of active.items) {
          byKind[e.kind]++;
          if (e.expiresAt && e.expiresAt - now <= weekMs && e.expiresAt > now) expiringSoon++;
        }
        const handoffCount = store.listHandoffs().filter((h) => h.status !== "done").length;
        return {
          project: null,
          agent,
          text: null,
          tokensUsed: 0,
          budgetTokens,
          activeCount: active.total,
          pendingCount: allProjects.reduce((n, p) => n + p.pending, 0),
          byKind,
          expiringSoon,
          handoffCount,
        };
      }

      const row = store.listProjects({ includeArchived: true }).find((p) => p.key === projectKey);
      if (!row) throw new HttpError(404, `unknown project ${projectKey}`);

      const visible = store.visible(projectKey, agent, { limit: 200 });
      const activeAll = store.query({ project: projectKey, status: "active", limit: 2000, offset: 0 });
      let expiringSoon = 0;
      for (const e of activeAll.items) {
        byKind[e.kind]++;
        if (e.expiresAt && e.expiresAt - now <= weekMs && e.expiresAt > now) expiringSoon++;
      }

      const handoffs = store.listHandoffs(projectKey).filter((h) => h.status !== "done");
      const live = handoffs[0];
      const git = live?.dir && existsSync(live.dir) ? await gitSnapshot(live.dir, live.updatedAt) : null;
      const text = formatBrief({
        project: { key: row.key, name: row.name, dir: row.path ?? "", initialized: true, anchor: "marker" },
        agent: agent === "*" ? "any-agent" : agent,
        entries: visible,
        pendingCount: row.pending,
        budgetTokens,
        total: activeAll.total,
        ...(live ? { handoff: { live, git, otherBranches: handoffs.slice(1) } } : {}),
      });

      return {
        project: { key: row.key, name: row.name, path: row.path },
        agent,
        text,
        tokensUsed: Math.ceil(text.length / 4),
        budgetTokens,
        activeCount: activeAll.total,
        pendingCount: row.pending,
        byKind,
        expiringSoon,
        handoffCount: handoffs.length,
      };
    }),
  ];
}
