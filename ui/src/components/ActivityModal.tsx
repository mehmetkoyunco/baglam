import { useEffect, useState } from "preact/hooks";
import type { Api } from "../api";
import type { ActivityEvent } from "../types";
import { historyLabel, relativeTime, useI18n } from "../i18n";
import { SkeletonList } from "./SkeletonList";

export function ActivityModal(props: {
  api: Api;
  project: string | undefined;
  projectName: (key: string) => string;
  onJump: (ev: ActivityEvent) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setEvents(null);
    setError(null);
    props.api
      .activity(props.project, 60)
      .then((list) => live && setEvents(list))
      .catch((err: Error) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [props.api, props.project]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") props.onClose();
    };
    if (typeof window === "undefined") return;
    window.addEventListener("keydown", onKey);
    return () => {
      if (typeof window !== "undefined") window.removeEventListener("keydown", onKey);
    };
  }, [props.onClose]);

  return (
    <div class="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="modal" role="dialog" aria-modal="true" aria-label={t("activity.title")}>
        <header class="modal-head">
          <div>
            <h2>{t("activity.title")}</h2>
            <p class="muted small">{props.project ? props.projectName(props.project) : t("project.all")}</p>
          </div>
          <button type="button" class="icon-btn" aria-label={t("action.close")} onClick={props.onClose}>
            ✕
          </button>
        </header>
        <div class="modal-body">
          {error ? (
            <p class="danger-text">{error}</p>
          ) : events === null ? (
            <SkeletonList count={4} label={t("loading")} />
          ) : events.length === 0 ? (
            <p class="muted">{t("activity.empty")}</p>
          ) : (
            <ul class="activity-list">
              {events.map((ev) => (
                <li key={ev.seq} class="activity-item">
                  <button
                    type="button"
                    class="activity-btn"
                    onClick={() => {
                      props.onJump(ev);
                      props.onClose();
                    }}
                  >
                    <span class="activity-row">
                      <span class={`badge badge-${ev.kind}`}>{t(`kind.${ev.kind}`)}</span>
                      <span class="activity-title">{ev.title}</span>
                      <span class="muted small">{relativeTime(t, ev.at)}</span>
                    </span>
                    <span class="activity-sub muted small">
                      <span>{historyLabel(t, ev.type)}</span>
                      <span>· {ev.actor}</span>
                      {!props.project && <span>· {props.projectName(ev.project)}</span>}
                      {ev.detail && <span>— {ev.detail}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
