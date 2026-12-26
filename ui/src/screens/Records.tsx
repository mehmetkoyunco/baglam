import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Api, RecordQuery } from "../api";
import { ApiError } from "../api";
import { KINDS, KNOWN_AGENTS, type BriefPreview, type Entry, type HistoryEvent, type NewEntryInput, type ProjectRow, type SecretFinding } from "../types";
import { historyLabel, relativeTime, useI18n } from "../i18n";
import { useToast } from "../toast";
import { EntryCard } from "../components/EntryCard";
import { EditForm } from "../components/EditForm";
import { AddForm } from "../components/AddForm";
import { FlowMark } from "../components/FlowMark";
import { SkeletonList } from "../components/SkeletonList";

const PAGE = 30;
const STATUS_FILTERS = ["active", "proposed", "rejected", "superseded", "retired"] as const;

export function Records(props: {
  api: Api;
  project: string | undefined;
  projects?: ProjectRow[];
  refresh: number;
  onChanged: () => void;
  initialQuery?: string;
  onConsumedQuery?: () => void;
  openAddSignal?: number;
  onConsumedAdd?: () => void;
  onOpenBrief?: () => void;
  onOpenInbox?: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState(props.initialQuery ?? "");
  const [kind, setKind] = useState<RecordQuery["kind"]>("");
  const [status, setStatus] = useState<RecordQuery["status"]>("active");
  const [agent, setAgent] = useState("");
  const [tag, setTag] = useState("");
  const [agents, setAgents] = useState<string[]>([]);
  const [pulse, setPulse] = useState<BriefPreview | null>(null);
  const [retiring, setRetiring] = useState<{ entry: Entry; note: string } | null>(null);
  const [items, setItems] = useState<Entry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; events: HistoryEvent[] } | null>(null);
  const latest = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<{ entry: Entry; secrets?: SecretFinding[] } | null>(null);
  const [adding, setAdding] = useState<{ secrets?: SecretFinding[]; similar?: Entry[] } | null>(null);
  const [replacing, setReplacing] = useState<{ entry: Entry; secrets?: SecretFinding[]; similar?: Entry[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const availableProjects = props.projects ?? [];
  const canAdd = !!(props.project || availableProjects.length > 0);

  useEffect(() => {
    if (props.initialQuery !== undefined) {
      setQ(props.initialQuery);
      props.onConsumedQuery?.();
    }
  }, [props.initialQuery]);

  useEffect(() => {
    if (props.openAddSignal && canAdd) {
      setEditing(null);
      setRetiring(null);
      setReplacing(null);
      setAdding({});
      props.onConsumedAdd?.();
    }
  }, [props.openAddSignal, canAdd]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "/" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const el = ev.target;
      if (el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      ev.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let live = true;
    const fn = props.api.brief;
    if (!fn) return;
    fn(props.project)
      .then((res) => {
        if (live) setPulse(res);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [props.project, props.refresh, props.api]);

  useLayoutEffect(() => {
    setAgent("");
    setTag("");
    setAgents([]);
    setRetiring(null);
    setAdding(null);
    setReplacing(null);
  }, [props.project]);

  useLayoutEffect(() => {
    let current = true;
    props.api.recordAgents(props.project).then((list) => {
      if (current) setAgents(list);
    }).catch((err: Error) => {
      if (current) toast(t("toast.error", { msg: err.message }), "error");
    });
    return () => { current = false; };
  }, [props.project, props.refresh]);

  const load = (offset = 0) => {
    const request = ++latest.current;
    return props.api
      .records({ project: props.project, q, kind, status, agent, tag, limit: PAGE, offset })
      .then((r) => {
        if (request !== latest.current) return;
        setItems((prev) => (offset ? [...(prev ?? []), ...r.items] : r.items));
        setTotal(r.total);
      })
      .catch((err: Error) => {
        if (request === latest.current) toast(t("toast.error", { msg: err.message }), "error");
      });
  };

  useLayoutEffect(() => {
    setItems(null);
    setEditing(null);
    setRetiring(null);
    setReplacing(null);
    setOpen(null);
  }, [props.project, q, kind, status, agent, tag]);

  useLayoutEffect(() => {
    const timer = setTimeout(() => load(0), q ? 200 : 0);
    return () => { clearTimeout(timer); latest.current++; };
  }, [props.project, props.refresh, q, kind, status, agent, tag]);

  useLayoutEffect(() => {
    let current = true;
    setHistory(null);
    if (!open) return;
    props.api.entry(open).then((d) => {
      if (current) setHistory({ id: open, events: d.history });
    }).catch(() => {});
    return () => { current = false; };
  }, [open, props.project, props.refresh]);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      toast(done);
      setEditing(null);
      setRetiring(null);
      props.onChanged();

    } catch (err) {
      if (err instanceof ApiError && err.data.conflicts) throw err;
      if (err instanceof ApiError && err.status === 409 && Array.isArray(err.data.secrets) && editing) {
        setEditing((active) => active?.entry.id === editing.entry.id ? { ...active, secrets: err.data.secrets as SecretFinding[] } : active);
      } else toast(t("toast.error", { msg: (err as Error).message }), "error");
    } finally {
      setBusy(false);
    }
  }

  async function submitNew(input: NewEntryInput, mode: "add" | "replace") {
    setBusy(true);
    try {
      await props.api.addEntry(input);
      toast(input.supersedes ? t("toast.replaced") : t("toast.added"));
      setAdding(null);
      setReplacing(null);
      props.onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const secrets = Array.isArray(err.data.secrets) ? (err.data.secrets as SecretFinding[]) : undefined;
        const similar = Array.isArray(err.data.similar) ? (err.data.similar as Entry[]) : undefined;
        if (secrets || similar) {
          if (mode === "add") setAdding({ secrets, similar });
          else setReplacing((active) => (active ? { ...active, secrets, similar } : active));
          return;
        }
      }
      toast(t("toast.error", { msg: (err as Error).message }), "error");
    } finally {
      setBusy(false);
    }
  }

  function copyId(id: string) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(id)
        .then(() => toast(t("toast.copiedId")))
        .catch(() => {});
    }
  }

  function copyMarkdown(e: Entry) {
    const lines = [`### [${e.kind}] ${e.title}`, "", e.body];
    if (e.rationale) lines.push("", `> Why: ${e.rationale}`);
    if (e.tags.length) lines.push("", e.tags.map((tag) => `#${tag}`).join(" "));
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(lines.join("\n"))
        .then(() => toast(t("toast.copiedMd")))
        .catch(() => {});
    }
  }

  // A refresh fetches page one. Keep an open form mounted even if its row moved to a later page.
  const pinned = editing?.entry ?? retiring?.entry ?? replacing?.entry;
  const visible = items && pinned && !items.some((e) => e.id === pinned.id) ? [...items, pinned] : items;
  return (
    <section>
      <div class="screen-head">
        <div>
          <h1>{t("records.title")}</h1>
          <p class="muted">{t("records.subtitle")}</p>
        </div>
        {canAdd ? (
          <button
            class="btn btn-primary"
            disabled={busy}
            onClick={() => {
              setEditing(null);
              setRetiring(null);
              setReplacing(null);
              setAdding((cur) => (cur ? null : {}));
            }}
          >
            {adding ? t("action.cancel") : t("action.addRecord")}
          </button>
        ) : (
          <span class="muted small">{t("records.needProject")}</span>
        )}
      </div>
      {adding && (
        <AddForm
          project={props.project}
          projects={availableProjects}
          busy={busy}
          secrets={adding.secrets}
          similar={adding.similar}
          onSubmit={(input) => submitNew(input, "add")}
          onCancel={() => setAdding(null)}
        />
      )}
      {pulse && (
        <>
          <div class="pulse-grid" aria-label={t("pulse.active")}>
            <div class="pulse-card">
              <div class="pulse-head">
                <span>{t("pulse.active")}</span>
              </div>
              <div class="pulse-val">{pulse.activeCount}</div>
              <div class="pulse-sub">
                {pulse.expiringSoon > 0
                  ? t("pulse.expiring", { n: pulse.expiringSoon })
                  : pulse.handoffCount > 0
                    ? t("pulse.handoffs", { n: pulse.handoffCount })
                    : t("pulse.allClear")}
              </div>
            </div>
            <div class="pulse-card">
              <div class="pulse-head">
                <span>{t("pulse.pending")}</span>
                {pulse.pendingCount > 0 && props.onOpenInbox && (
                  <button type="button" class="id-btn" onClick={props.onOpenInbox}>
                    {t("pulse.reviewInbox")} →
                  </button>
                )}
              </div>
              <div class="pulse-val">{pulse.pendingCount}</div>
              <div class="pulse-sub">
                {pulse.handoffCount > 0 ? t("pulse.handoffs", { n: pulse.handoffCount }) : t("pulse.allClear")}
              </div>
            </div>
            <div class="pulse-card">
              <div class="pulse-head">
                <span>{t("pulse.budget")}</span>
                {props.project && props.onOpenBrief && (
                  <button type="button" class="id-btn" onClick={props.onOpenBrief}>
                    {t("brief.button")} →
                  </button>
                )}
              </div>
              {props.project ? (
                <>
                  <div class="pulse-val">{Math.min(100, Math.round((pulse.tokensUsed / Math.max(1, pulse.budgetTokens)) * 100))}%</div>
                  <div class="pulse-sub">{t("brief.tokens", { used: pulse.tokensUsed, budget: pulse.budgetTokens })}</div>
                  <div class="token-bar">
                    <div
                      class={
                        pulse.tokensUsed / Math.max(1, pulse.budgetTokens) >= 0.9
                          ? "token-fill is-danger"
                          : pulse.tokensUsed / Math.max(1, pulse.budgetTokens) >= 0.7
                            ? "token-fill is-warn"
                            : "token-fill"
                      }
                      style={`width:${Math.min(100, Math.round((pulse.tokensUsed / Math.max(1, pulse.budgetTokens)) * 100))}%`}
                    />
                  </div>
                </>
              ) : (
                <div class="pulse-sub">{t("pulse.pickProject")}</div>
              )}
            </div>
          </div>
          {(pulse.activeCount > 0 || tag) && (
            <div class="kind-pills">
              {KINDS.filter((k) => pulse.byKind[k] > 0).map((k) => (
                <button
                  key={k}
                  type="button"
                  class={`kind-pill${kind === k ? " on" : ""}`}
                  onClick={() => setKind((cur) => (cur === k ? "" : k))}
                >
                  <span class={`kind-dot kind-dot-${k}`} aria-hidden="true" />
                  <span>{t(`kind.${k}`)}</span>
                  <span class="muted">{pulse.byKind[k]}</span>
                </button>
              ))}
              {tag && (
                <button type="button" class="kind-pill on" onClick={() => setTag("")}>
                  <span>#{tag}</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>
          )}
        </>
      )}
      <div class="filters">
        <input
          ref={searchRef}
          class="search"
          type="search"
          placeholder={t("field.search")}
          aria-label={t("field.search")}
          value={q}
          onInput={(e) => setQ(e.currentTarget.value)}
        />
        <select aria-label={t("field.status")} value={status} onChange={(e) => setStatus(e.currentTarget.value as RecordQuery["status"])}>
          <option value="">{t("field.anyStatus")}</option>
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </select>
        <select aria-label={t("field.kind")} value={kind} onChange={(e) => setKind(e.currentTarget.value as RecordQuery["kind"])}>
          <option value="">{t("field.anyKind")}</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`kind.${k}`)}
            </option>
          ))}
        </select>
        <select aria-label={t("field.agent")} value={agent} onChange={(e) => setAgent(e.currentTarget.value)}>
          <option value="">{t("field.anyAgent")}</option>
          {[...new Set([...KNOWN_AGENTS, ...agents, ...(agent ? [agent] : [])])].map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        {(q || kind || agent || tag || status !== "active") && (
          <button
            type="button"
            class="btn"
            onClick={() => {
              setQ("");
              setKind("");
              setAgent("");
              setTag("");
              setStatus("active");
            }}
          >
            {t("action.resetFilters")}
          </button>
        )}
      </div>

      {visible === null ? (
        <SkeletonList label={t("loading")} />
      ) : visible.length === 0 ? (
        <div class="empty small-empty">
          <FlowMark />
          <p class="muted">{t("records.empty")}</p>
        </div>
      ) : (
        <>
          <p class="muted small">{t("records.count", { n: total })}</p>
          <div class="list">
            {visible.map((e) => (
              <EntryCard key={e.id} entry={e} onTagClick={(clicked) => setTag((cur) => (cur === clicked ? "" : clicked))}>
                {editing?.entry.id === e.id ? (
                  <EditForm
                    entry={e}
                    busy={busy}
                    secrets={editing.secrets}
                    submitLabel={t("action.save")}
                    onSubmit={(patch, force, base) => run(() => props.api.edit(e.id, patch, { force, base }), t("toast.saved"))}
                    onCancel={() => setEditing(null)}
                  />
                ) : retiring?.entry.id === e.id ? (
                  <form class="reject" onSubmit={(ev) => {
                    ev.preventDefault();
                    run(() => props.api.retire(e.id, retiring.note.trim() || undefined), t("toast.retired"));
                  }}>
                    <label class="field">{t("field.note")}
                      <input autoFocus value={retiring.note} maxLength={1000}
                        onInput={(ev) => setRetiring({ entry: e, note: ev.currentTarget.value })} />
                    </label>
                    <div class="actions">
                      <button class="btn btn-danger" disabled={busy}>{t("action.retire")}</button>
                      <button class="btn" type="button" onClick={() => setRetiring(null)}>{t("action.cancel")}</button>
                    </div>
                  </form>
                ) : replacing?.entry.id === e.id ? (
                  <AddForm
                    project={e.project}
                    projects={availableProjects}
                    replaces={e}
                    busy={busy}
                    secrets={replacing.secrets}
                    similar={replacing.similar}
                    onSubmit={(input) => submitNew(input, "replace")}
                    onCancel={() => setReplacing(null)}
                  />
                ) : (
                  <div class="actions">
                    <button class="btn btn-quiet" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
                      {open === e.id ? t("action.hide") : t("action.details")}
                    </button>
                    <button class="btn btn-quiet" type="button" onClick={() => copyMarkdown(e)}>
                      {t("action.copyMd")}
                    </button>
                    {(e.status === "approved" || e.status === "proposed") && (
                      <button class="btn btn-quiet" disabled={busy} onClick={() => { setRetiring(null); setReplacing(null); setEditing({ entry: e }); }}>
                        {t("action.edit")}
                      </button>
                    )}
                    {e.status === "approved" && (
                      <button class="btn btn-quiet" disabled={busy} onClick={() => { setEditing(null); setRetiring(null); setAdding(null); setReplacing({ entry: e }); }}>
                        {t("action.replace")}
                      </button>
                    )}
                    {e.status === "approved" && (
                      <button class="btn btn-quiet" disabled={busy} onClick={() => { setEditing(null); setReplacing(null); setRetiring({ entry: e, note: "" }); }}>
                        {t("action.retire")}
                      </button>
                    )}
                    <button type="button" class="id id-btn" title={t("action.copyId")} onClick={() => copyId(e.id)}>
                      {e.id}
                    </button>
                  </div>
                )}
                {open === e.id && (
                  <ol class="history" aria-label={t("records.history")}>
                    {(history?.id === open ? history?.events ?? [] : []).map((h, i) => (
                      <li key={i}>
                        <span class="history-actor">{h.actor}</span> {historyLabel(t, h.type)}
                        {h.detail ? <span class="muted"> · {h.detail}</span> : null}
                        <span class="muted"> · {relativeTime(t, h.at)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </EntryCard>
            ))}
          </div>
          {items && items.length < total && (
            <button class="btn more" onClick={() => load(items.length)}>
              {t("action.loadMore")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
