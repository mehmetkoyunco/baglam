import { useState } from "preact/hooks";
import { KINDS, type Entry, type EntryPatch, type SecretFinding } from "../types";
import { useI18n } from "../i18n";
import { ApiError } from "../api";

function editable({ title, body, kind, rationale, tags, audience }: Entry): Required<EntryPatch> {
  return { title, body, kind, rationale: rationale ?? "", tags, audience };
}

/** Inline editor. `secrets` set means the last save was refused: show the warning and a "save anyway" button. */
export function EditForm(props: {
  entry: Entry;
  submitLabel: string;
  busy?: boolean;
  secrets?: SecretFinding[];
  onSubmit: (patch: EntryPatch, force: boolean, base: Required<EntryPatch>) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [base, setBase] = useState(() => editable(props.entry));
  const [draft, setDraft] = useState<EntryPatch>({});
  const values = { ...base, ...draft };
  const [conflict, setConflict] = useState<{ fields: (keyof EntryPatch)[]; latest: Required<EntryPatch> } | null>(null);
  const update = (change: EntryPatch) => setDraft((previous) => ({ ...previous, ...change }));
  const normalized = { ...values };
  for (const key of ["tags", "audience"] as const) {
    normalized[key] = [...new Set(values[key].map((v) => v.trim()).filter(Boolean))];
  }
  const patch = Object.fromEntries(Object.entries(normalized).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(base[key as keyof EntryPatch]))) as EntryPatch;
  // The warning applies to the text it was given for; once the text changes, saving goes through the check again.
  const [warnedText, setWarnedText] = useState<string | null>(null);
  const current = JSON.stringify(values);
  const showWarning = !!props.secrets?.length && warnedText === current;
  async function submit(force: boolean) {
    if (conflict || props.busy) return;
    setWarnedText(current);
    try {
      await props.onSubmit(patch, force, base);
    } catch (err) {
      if (!(err instanceof ApiError) || !Array.isArray(err.data.conflicts)) throw err;
      setConflict({ fields: err.data.conflicts, latest: editable(err.data.current as Entry) });
      setWarnedText(null);
    }
  }

  return (
    <form
      class="edit"
      onSubmit={(ev) => {
        ev.preventDefault();
        void submit(false);
      }}
      onClick={(ev) => ev.stopPropagation()}
    >
      <div class="row">
        <label class="field grow">
          <span>{t("field.title")}</span>
          <input value={values.title} onInput={(e) => update({ title: e.currentTarget.value })} maxLength={200} required />
        </label>
        <label class="field">
          <span>{t("field.kind")}</span>
          <select value={values.kind} onChange={(e) => update({ kind: e.currentTarget.value as Entry["kind"] })}>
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
        <textarea value={values.body} rows={4} onInput={(e) => update({ body: e.currentTarget.value })} maxLength={8000} required />
      </label>
      <label class="field">
        <span>{t("field.rationale")}</span>
        <textarea value={values.rationale} rows={2} onInput={(e) => update({ rationale: e.currentTarget.value })} maxLength={4000} />
      </label>
      {(["tags", "audience"] as const).map((field) => {
        const list = values[field];
        const rows = list.at(-1) === "" ? list : [...list, ""];
        return (
          <fieldset key={field} class="field">
            <legend>{t(`field.${field}`)}</legend>
            {rows.map((value, index) => (
              <input key={index} aria-label={`${t(`field.${field}`)} ${index + 1}`} value={value}
                onInput={(ev) => {
                  const next = [...rows];
                  next[index] = ev.currentTarget.value;
                  update({ [field]: next });
                }} />
            ))}
          </fieldset>
        );
      })}
      {showWarning && (
        <div class="warn" role="alert">
          {t("secret.warning", { list: (props.secrets ?? []).map((s) => `${s.type} (${s.masked})`).join(", ") })}
        </div>
      )}
      <div class="actions">
        {conflict ? (
          <div class="warn" role="alert">
            {t("edit.conflict")}
            <ul>{conflict.fields.map((key) => <li key={key}>{t(`field.${key}`)}: {JSON.stringify(conflict.latest[key])}</li>)}</ul>
            <button type="button" class="btn" onClick={() => {
              setBase(conflict.latest);
              setDraft(patch);
              setConflict(null);
            }}>{t("edit.continueDraft")}</button>
          </div>
        ) : showWarning ? (
          <button type="button" class="btn btn-danger" disabled={props.busy} onClick={() => submit(true)}>
            {t("action.saveAnyway")}
          </button>
        ) : (
          <button type="submit" class="btn btn-primary" disabled={props.busy}>
            {props.submitLabel}
          </button>
        )}
        <button type="button" class="btn" onClick={props.onCancel}>
          {t("action.cancel")}
        </button>
      </div>
    </form>
  );
}
