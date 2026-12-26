import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Api } from "../api";
import type { Entry } from "../types";
import { useI18n } from "../i18n";
import { useToast } from "../toast";
import { EntryCard } from "./EntryCard";

/** Records autonomous mode shared before the owner looked: keep them or undo. Renders nothing when empty. */
export function ReviewList(props: ReviewListProps) {
  // A project change must remove the old action buttons in that render, not after fetching.
  const scope = props.project === undefined ? "all" : `project:${props.project}`;
  return <ProjectReviewList key={scope} {...props} />;
}

interface ReviewListProps {
  api: Api;
  project: string | undefined;
  refresh: number;
  onChanged: () => void;
}

function ProjectReviewList(props: ReviewListProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const requestVersion = useRef(0);
  const actionPending = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const version = ++requestVersion.current;
    const accept = (list: Entry[]) => {
      if (active && mounted.current && version === requestVersion.current) setItems(list);
    };
    props.api
      .review(props.project)
      .then(accept)
      .catch(() => accept([]));
    return () => { active = false; };
  }, [props.api, props.project, props.refresh]);

  const run = async (fn: () => Promise<unknown>, done: (r: unknown) => string, ids: string[]) => {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    try {
      const r = await fn();
      if (mounted.current) {
        // A read started before this write may still return a snapshot containing the old rows.
        requestVersion.current++;
        toast(done(r));
        setItems((list) => list.filter((e) => !ids.includes(e.id)));
      }
      props.onChanged();
    } catch (err) {
      if (mounted.current) toast(t("toast.error", { msg: (err as Error).message }), "error");
    } finally {
      actionPending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  if (!items.length) return null;
  return (
    <section class="review">
      <div class="screen-head">
        <div>
          <h2>{t("review.title")}</h2>
          <p class="muted small">{t("review.subtitle")}</p>
        </div>
        {items.length > 1 && (
          <button
            class="btn"
            disabled={busy}
            onClick={() => run(() => props.api.keep(items.map((e) => e.id)), () => t("review.kept"), items.map((e) => e.id))}
          >
            {t("review.keepAll", { n: items.length })}
          </button>
        )}
      </div>
      <div class="list">
        {items.map((e) => (
          <EntryCard key={e.id} entry={e}>
            <div class="actions">
              <button class="btn btn-primary" disabled={busy} onClick={() => run(() => props.api.keep([e.id]), () => t("review.kept"), [e.id])}>
                {t("review.keep")}
              </button>
              <button
                class="btn btn-quiet danger-text"
                disabled={busy}
                onClick={() =>
                  run(
                    () => props.api.undo(e.id),
                    (r) => {
                      const res = r as { restored?: unknown; note?: string };
                      if (res?.restored) return t("review.restored");
                      if (res?.note) return t("review.notRestored", { note: res.note });
                      return t("review.undone");
                    },
                    [e.id],
                  )
                }
              >
                {t("review.undo")}
              </button>
            </div>
          </EntryCard>
        ))}
      </div>
    </section>
  );
}
