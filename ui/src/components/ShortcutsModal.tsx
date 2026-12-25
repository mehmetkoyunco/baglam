import { useEffect } from "preact/hooks";
import { useI18n } from "../i18n";

export function ShortcutsModal(props: { onClose: () => void }) {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onClose]);

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label={t("shortcuts.title")} onClick={props.onClose}>
      <div class="modal" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <h2>{t("shortcuts.title")}</h2>
          <button type="button" class="btn btn-quiet" onClick={props.onClose}>
            {t("action.close")}
          </button>
        </div>
        <div class="modal-body">
          <div class="shortcuts-grid">
            <div>
              <p class="progress-head">{t("shortcuts.nav")}</p>
              <div class="shortcut-row">
                <span>{t("shortcuts.palette")}</span>
                <span><kbd>⌘</kbd> <kbd>K</kbd></span>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.newRecord")}</span>
                <kbd>N</kbd>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.focusSearch")}</span>
                <kbd>/</kbd>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.goInbox")}</span>
                <span><kbd>G</kbd> <kbd>I</kbd></span>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.goRecords")}</span>
                <span><kbd>G</kbd> <kbd>R</kbd></span>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.goProjects")}</span>
                <span><kbd>G</kbd> <kbd>P</kbd></span>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.goSettings")}</span>
                <span><kbd>G</kbd> <kbd>S</kbd></span>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.help")}</span>
                <kbd>?</kbd>
              </div>
            </div>
            <div>
              <p class="progress-head">{t("shortcuts.inbox")}</p>
              <div class="shortcut-row">
                <span>{t("shortcuts.move")}</span>
                <span><kbd>J</kbd> / <kbd>K</kbd></span>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.approve")}</span>
                <kbd>A</kbd>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.edit")}</span>
                <kbd>E</kbd>
              </div>
              <div class="shortcut-row">
                <span>{t("shortcuts.reject")}</span>
                <kbd>R</kbd>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
