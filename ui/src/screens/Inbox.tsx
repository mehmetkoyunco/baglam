import { useEffect, useRef, useState } from "preact/hooks";
import type { Api } from "../api";
import { ApiError } from "../api";
import type { PendingEntry, SecretFinding } from "../types";
import { useI18n } from "../i18n";
import { useToast } from "../toast";
import { EntryCard } from "../components/EntryCard";
import { EditForm } from "../components/EditForm";
import { FlowMark } from "../components/FlowMark";
import { SkeletonList } from "../components/SkeletonList";

type Mode = { kind: "idle" } | { kind: "edit"; id: string; secrets?: SecretFinding[] } | { kind: "approve" | "reject"; id: string; note: string };

const typingIn = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export function Inbox(props: { api: Api; project: string | undefined; refresh: number; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<PendingEntry[] | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    let live = true;
    props.api
      .pending(props.project)
      .then((list) => {
        if (!live) return;
        setItems(list);
        setSelectedId((id) => list.some((e) => e.id === id) ? id : list[0]?.id);
      })
      .catch((err: Error) => toast(t("toast.error", { msg: err.message }), "error"));
    return () => {
      live = false;
    };
  }, [props.project, props.refresh]);

  const selected = Math.max(0, items?.findIndex((e) => e.id === selectedId) ?? 0);
  const current = items?.[selected];

  useEffect(() => {
    if ("id" in mode && current?.id !== mode.id) setMode({ kind: "idle" });
  }, [current?.id, mode]);

  async function act(fn: () => Promise<unknown>, done: string, id = current?.id) {
    const dismissDecided = () => {
      setMode((active) => "id" in active && active.id === id ? { kind: "idle" } : active);
      setItems((list) => list?.filter((e) => e.id !== id) ?? null);
      props.onChanged();
    };
    setBusy(true);
    try {
      await fn();
      toast(done);
      dismissDecided();
    } catch (err) {
      if (err instanceof ApiError && err.data.conflicts) throw err;
      if (id && err instanceof ApiError && err.status === 409 && Array.isArray(err.data.secrets)) {
        setMode((active) => active.kind === "edit" && active.id === id ? { ...active, secrets: err.data.secrets as SecretFinding[] } : active);
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        // The CLI, another panel or an agent's trust rule got there first.
        toast(t("toast.decidedElsewhere"));
        dismissDecided();
      } else {
        toast(t("toast.error", { msg: (err as Error).message }), "error");
      }
    } finally {
      setBusy(false);
    }
  }

  // Keys can arrive faster than re-renders, so the handler reads live state from a ref
  // (a stale closure would approve the wrong card).
  const live = useRef({ items, mode, busy, act, t });
  live.current = { items, mode, busy, act, t };
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const s = live.current;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || s.busy) return;
      if (s.mode.kind !== "idle") {
        if (ev.key === "Escape") setMode({ kind: "idle" });
        return;
      }
      if (typingIn(ev.target)) return;
      const list = s.items;
      if (!list?.length) return;
      const move = (to: number) => {
        selectedRef.current = Math.max(0, Math.min(to, list.length - 1));
        setSelectedId(list[selectedRef.current].id);
      };
      if (ev.key === "j" || ev.key === "ArrowDown") move(selectedRef.current + 1);
      else if (ev.key === "k" || ev.key === "ArrowUp") move(selectedRef.current - 1);
      else if (ev.key === "a") {
        const target = list[selectedRef.current];
        if (target) s.act(() => props.api.approve(target.id, undefined), s.t("toast.approved"), target.id);
      } else if (ev.key === "e") setMode({ kind: "edit", id: list[selectedRef.current].id });
      else if (ev.key === "r") setMode({ kind: "reject", id: list[selectedRef.current].id, note: "" });
      else return;
      ev.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.api]);

  useEffect(() => {
    cardRefs.current[selected]?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selected]);

  if (items === null) return <SkeletonList label={t("loading")} />;

  return (
    <section>
      <div class="screen-head">
        <div>
          <h1>{t("inbox.title")}</h1>
          <p class="muted">{t("inbox.subtitle")}</p>
        </div>
        {items.length > 1 &&
          (props.project ? (
            <button
              class="btn"
              disabled={busy}
              onClick={() => {
                if (!confirm(t("inbox.approveAllConfirm", { n: items.length }))) return;
                setBusy(true);
                props.api
                  .approveAll(items.map((e) => e.id))
                  .then((r) => {
                    toast(r.skipped ? t("toast.approvedSome", { n: r.approved, skipped: r.skipped }) : t("toast.approvedAll", { n: r.approved }));
                    setItems([]);
                    props.onChanged();
                  })
                  .catch((err: Error) => toast(t("toast.error", { msg: err.message }), "error"))
                  .finally(() => setBusy(false));
              }}
            >
              {t("inbox.approveAll", { n: items.length })}
            </button>
          ) : (
            <span class="muted small">{t("inbox.pickProject")}</span>
          ))}
      </div>

      {items.length === 0 ? (
        <div class="empty">
          <FlowMark />
          <h2>{t("inbox.empty.title")}</h2>
          <p class="muted">{t("inbox.empty.body")}</p>
        </div>
      ) : (
        <>
          <div class="keys-bar" aria-label={t("keys.hint")}>
            <span><kbd>J</kbd>/<kbd>K</kbd> {t("keys.move")}</span>
            <span><kbd>A</kbd> {t("keys.approve")}</span>
            <span><kbd>E</kbd> {t("keys.edit")}</span>
            <span><kbd>R</kbd> {t("keys.reject")}</span>
          </div>
          <div class="list">
            {items.map((e, i) => (
              <div key={e.id} ref={(el) => {
                  cardRefs.current[i] = el;
                }}>
                <EntryCard
                  entry={e}
                  selected={i === selected}
                  onSelect={() => {
                    if (i !== selected) {
                      setSelectedId(e.id);
                      setMode({ kind: "idle" });
                    }
                  }}
                >
                  {i === selected && mode.kind === "edit" && mode.id === e.id ? (
                    <EditForm
                      entry={e}
                      busy={busy}
                      secrets={mode.secrets}
                      submitLabel={t("action.saveApprove")}
                      onSubmit={(patch, force, base) => act(() => props.api.edit(e.id, patch, { approve: true, base, ...(force && { force }) }), t("toast.approved"), e.id)}
                      onCancel={() => setMode({ kind: "idle" })}
                    />
                  ) : i === selected && "note" in mode && mode.id === e.id ? (
                    <form
                      class="reject"
                      onClick={(ev) => ev.stopPropagation()}
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        act(() => props.api[mode.kind](e.id, mode.note.trim() || undefined),
                          t(mode.kind === "approve" ? "toast.approved" : "toast.rejected"), e.id);
                      }}
                    >
                      <label class="field">
                        <span>{t(mode.kind === "approve" ? "field.note" : "field.reason")}</span>
                        <input value={mode.note} maxLength={1000} autoFocus onInput={(ev) => setMode({ ...mode, note: ev.currentTarget.value })} />
                      </label>
                      <div class="actions">
                        <button type="submit" class={mode.kind === "approve" ? "btn btn-primary" : "btn btn-danger"} disabled={busy}>
                          {t(`action.${mode.kind}`)}
                        </button>
                        <button type="button" class="btn" onClick={() => setMode({ kind: "idle" })}>
                          {t("action.cancel")}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div class="actions" onClick={(ev) => ev.stopPropagation()}>
                      <button
                        class="btn btn-primary"
                        disabled={busy}
                        onClick={() => {
                          setSelectedId(e.id);
                          act(() => props.api.approve(e.id, undefined), t("toast.approved"), e.id);
                        }}
                      >
                        {t("action.approve")}
                      </button>
                      <button class="btn btn-quiet" disabled={busy} onClick={() => {
                        setSelectedId(e.id);
                        setMode({ kind: "approve", id: e.id, note: "" });
                      }}>{t("action.approveWithNote")}</button>
                      <button
                        class="btn"
                        onClick={() => {
                          setSelectedId(e.id);
                          setMode({ kind: "edit", id: e.id });
                        }}
                      >
                        {t("action.editApprove")}
                      </button>
                      <button
                        class="btn btn-quiet"
                        onClick={() => {
                          setSelectedId(e.id);
                          setMode({ kind: "reject", id: e.id, note: "" });
                        }}
                      >
                        {t("action.reject")}
                      </button>
                    </div>
                  )}
                </EntryCard>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
