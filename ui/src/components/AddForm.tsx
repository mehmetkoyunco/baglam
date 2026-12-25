import { useState } from "preact/hooks";
import { KINDS, type Entry, type Kind, type NewEntryInput, type ProjectRow, type SecretFinding } from "../types";
import { useI18n } from "../i18n";

/** Form to add a directly approved record or replace (supersede) an existing approved record. */
export function AddForm(props: {
  project?: string;
  projects: ProjectRow[];
  replaces?: Entry;
  busy?: boolean;
  secrets?: SecretFinding[];
  similar?: Entry[];
  onSubmit: (input: NewEntryInput) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const base = props.replaces;
  const [project, setProject] = useState(base?.project ?? props.project ?? props.projects[0]?.key ?? "");
  const [kind, setKind] = useState<Kind>(base?.kind ?? "decision");
  const [title, setTitle] = useState(base?.title ?? "");
  const [body, setBody] = useState(base?.body ?? "");
  const [rationale, setRationale] = useState(base?.rationale ?? "");
  const [tags, setTags] = useState<string[]>(base?.tags ?? []);
  const [audience, setAudience] = useState<string[]>(base?.audience ?? ["*"]);
  const [ttlDays, setTtlDays] = useState("");
  const [warnedSnapshot, setWarnedSnapshot] = useState<string | null>(null);

  const cleanList = (list: string[]) => [...new Set(list.map((v) => v.trim()).filter(Boolean))];
  const snapshot = JSON.stringify({ project, kind, title, body, rationale, tags, audience, ttlDays });
  const showSecrets = !!props.secrets?.length && warnedSnapshot === snapshot;
  const showSimilar = !!props.similar?.length && !showSecrets && warnedSnapshot === snapshot;

  const buildInput = (opts: { force?: boolean; supersedes?: string } = {}): NewEntryInput => {
    const cleanTags = cleanList(tags);
    const cleanAudience = cleanList(audience);
    const ttl = ttlDays.trim() ? Number(ttlDays.trim()) : undefined;
    return {
      project,
      kind,
      title: title.trim(),
      body: body.trim(),
      ...(rationale.trim() ? { rationale: rationale.trim() } : {}),
      ...(cleanTags.length ? { tags: cleanTags } : {}),
      ...(cleanAudience.length ? { audience: cleanAudience } : {}),
      ...(ttl !== undefined ? { ttlDays: ttl } : {}),
      ...(opts.supersedes ? { supersedes: opts.supersedes } : base ? { supersedes: base.id } : {}),
      ...(opts.force ? { force: true } : {}),
    };
  };

  const submit = (opts: { force?: boolean; supersedes?: string } = {}) => {
    if (props.busy || !project) return;
    setWarnedSnapshot(snapshot);
    void props.onSubmit(buildInput(opts));
  };

  return (
    <form
      class={base ? "edit" : "card add-card"}
      onSubmit={(ev) => {
        ev.preventDefault();
        submit();
      }}
      onClick={(ev) => ev.stopPropagation()}
    >
      <div class="card-head">
        <h3 class="card-title">{base ? t("records.replaceTitle", { title: base.title }) : t("records.addTitle")}</h3>
        {base && <code class="id">{base.id}</code>}
      </div>

      {!base && !props.project && (
        <label class="field">
          <span>{t("project.label")}</span>
          <select value={project} onChange={(e) => setProject(e.currentTarget.value)} required>
            {props.projects.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div class="row">
        <label class="field grow">
          <span>{t("field.title")}</span>
          <input value={title} onInput={(e) => setTitle(e.currentTarget.value)} maxLength={200} autoFocus required />
        </label>
        <label class="field">
          <span>{t("field.kind")}</span>
          <select value={kind} onChange={(e) => setKind(e.currentTarget.value as Kind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label class="field">
        <span>{t("field.body")}</span>
        <textarea value={body} rows={4} onInput={(e) => setBody(e.currentTarget.value)} maxLength={8000} required />
      </label>

      <label class="field">
        <span>{t("field.rationale")}</span>
        <textarea value={rationale} rows={2} onInput={(e) => setRationale(e.currentTarget.value)} maxLength={4000} />
      </label>

      <div class="row wrap">
        <fieldset class="field grow">
          <legend>{t("field.tags")}</legend>
          {(tags.at(-1) === "" ? tags : [...tags, ""]).map((value, index, rows) => (
            <input
              key={index}
              aria-label={`${t("field.tags")} ${index + 1}`}
              value={value}
              onInput={(ev) => {
                const next = [...rows];
                next[index] = ev.currentTarget.value;
                setTags(next);
              }}
            />
          ))}
        </fieldset>
        <fieldset class="field grow">
          <legend>{t("field.audience")}</legend>
          {(audience.at(-1) === "" ? audience : [...audience, ""]).map((value, index, rows) => (
            <input
              key={index}
              aria-label={`${t("field.audience")} ${index + 1}`}
              value={value}
              onInput={(ev) => {
                const next = [...rows];
                next[index] = ev.currentTarget.value;
                setAudience(next);
              }}
            />
          ))}
        </fieldset>
        <label class="field ttl-field">
          <span>{t("field.ttlDays")}</span>
          <input
            type="number"
            min={1}
            max={3650}
            step={1}
            value={ttlDays}
            onInput={(e) => setTtlDays(e.currentTarget.value)}
          />
        </label>
      </div>

      {showSecrets && (
        <div class="warn" role="alert">
          {t("secret.warning", { list: (props.secrets ?? []).map((s) => `${s.type} (${s.masked})`).join(", ") })}
        </div>
      )}

      {showSimilar && (
        <div class="similar" role="alert">
          <div class="similar-head">{t("records.similarWarning")}</div>
          {(props.similar ?? []).map((s) => (
            <div key={s.id} class="similar-item">
              <span class={`chip chip-${s.kind}`}>{t(`kind.${s.kind}`)}</span>
              <strong>{s.title}</strong>
              <span class="similar-body">{s.body}</span>
              <button
                type="button"
                class="btn btn-quiet"
                disabled={props.busy}
                onClick={() => submit({ supersedes: s.id })}
              >
                {t("action.replaceWith", { id: s.id })}
              </button>
            </div>
          ))}
        </div>
      )}

      <div class="actions">
        {showSecrets ? (
          <button type="button" class="btn btn-danger" disabled={props.busy} onClick={() => submit({ force: true })}>
            {t("action.saveAnyway")}
          </button>
        ) : showSimilar ? (
          <button type="button" class="btn btn-primary" disabled={props.busy} onClick={() => submit({ force: true })}>
            {t("action.saveAnyway")}
          </button>
        ) : (
          <button type="submit" class="btn btn-primary" disabled={props.busy || !project}>
            {base ? t("action.replace") : t("action.save")}
          </button>
        )}
        <button type="button" class="btn" onClick={props.onCancel}>
          {t("action.cancel")}
        </button>
      </div>
    </form>
  );
}
