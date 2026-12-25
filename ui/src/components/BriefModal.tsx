import { useEffect, useState } from "preact/hooks";
import type { Api } from "../api";
import { KNOWN_AGENTS, type BriefPreview } from "../types";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

export function BriefModal(props: { api: Api; project: string | undefined; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [agent, setAgent] = useState("*");
  const [data, setData] = useState<BriefPreview | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onClose]);

  useEffect(() => {
    if (!props.project) {
      setData(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    props.api
      .brief(props.project, agent)
      .then((res) => {
        if (live) setData(res);
      })
      .catch((err: Error) => toast(t("toast.error", { msg: err.message }), "error"))
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [props.project, agent, props.api]);

  const pct = data && data.budgetTokens > 0 ? Math.min(100, Math.round((data.tokensUsed / data.budgetTokens) * 100)) : 0;
  const fillClass = pct >= 90 ? "token-fill is-danger" : pct >= 70 ? "token-fill is-warn" : "token-fill";

  const copy = () => {
    if (!data?.text) return;
    navigator.clipboard
      ?.writeText(data.text)
      .then(() => toast(t("brief.copied")))
      .catch(() => {});
  };

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label={t("brief.title")} onClick={props.onClose}>
      <div class="modal" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div>
            <h2>{t("brief.title")}</h2>
            <p class="muted small">{t("brief.subtitle")}</p>
          </div>
          <button type="button" class="btn btn-quiet" onClick={props.onClose}>
            {t("action.close")}
          </button>
        </div>
        <div class="modal-body">
          {!props.project ? (
            <p class="muted">{t("brief.pickProject")}</p>
          ) : (
            <>
              <div class="brief-meta">
                <label class="project-switch">
                  <span class="muted small">{t("brief.agent")}</span>
                  <select value={agent} onChange={(e) => setAgent(e.currentTarget.value)}>
                    <option value="*">{t("brief.anyAgent")}</option>
                    {KNOWN_AGENTS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </label>
                {data && (
                  <button type="button" class="btn btn-primary" disabled={!data.text} onClick={copy}>
                    {t("brief.copy")}
                  </button>
                )}
              </div>
              {data && (
                <div>
                  <div class="pulse-head">
                    <span>{data.project?.name}</span>
                    <span>{t("brief.tokens", { used: data.tokensUsed, budget: data.budgetTokens })}</span>
                  </div>
                  <div class="token-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <div class={fillClass} style={`width:${pct}%`} />
                  </div>
                </div>
              )}
              {loading ? <p class="muted small" style="margin-top:0.8rem">{t("loading")}</p> : <pre class="brief-pre">{data?.text ?? ""}</pre>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
