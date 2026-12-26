import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Api } from "../api";
import type { Entry, ProjectRow } from "../types";
import { useI18n } from "../i18n";

export type Screen = "inbox" | "records" | "projects" | "settings";
export type Theme = "system" | "dark" | "light";

interface CommandItem {
  id: string;
  group: "records" | "actions" | "navigate" | "projects";
  label: string;
  sub?: string;
  kind?: Entry["kind"];
  shortcut?: string;
  run: () => void;
}

export function CommandPalette(props: {
  api: Api;
  project: string | undefined;
  projects: ProjectRow[];
  theme: Theme;
  onClose: () => void;
  onNavigate: (s: Screen) => void;
  onSelectProject: (key: string | undefined) => void;
  onJumpRecord: (entry: Entry) => void;
  onNewRecord: () => void;
  onOpenBrief: () => void;
  onOpenActivity?: () => void;
  onOpenShortcuts: () => void;
  onCycleTheme: () => void;
  onToggleLang: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Entry[]>([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      props.api
        .records({ project: props.project, q: trimmed, limit: 8, offset: 0 })
        .then((r) => {
          if (live) setHits(r.items);
        })
        .catch(() => {});
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, props.project, props.api]);

  const nextTheme: Theme = props.theme === "system" ? "dark" : props.theme === "dark" ? "light" : "system";

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (text: string) => !q || text.toLowerCase().includes(q);
    const out: CommandItem[] = [];

    for (const e of hits) {
      out.push({
        id: `rec:${e.id}`,
        group: "records",
        label: e.title,
        sub: e.body.slice(0, 64),
        kind: e.kind,
        run: () => {
          props.onJumpRecord(e);
          props.onClose();
        },
      });
    }

    const actions: CommandItem[] = [
      ...(props.project || props.projects.length > 0
        ? [
            {
              id: "act:new",
              group: "actions" as const,
              label: t("cmd.newRecord"),
              shortcut: "N",
              run: () => {
                props.onNewRecord();
                props.onClose();
              },
            },
          ]
        : []),
      {
        id: "act:brief",
        group: "actions",
        label: t("cmd.openBrief"),
        run: () => {
          props.onClose();
          props.onOpenBrief();
        },
      },
      ...(props.onOpenActivity
        ? [
            {
              id: "act:activity",
              group: "actions" as const,
              label: t("cmd.openActivity"),
              run: () => {
                props.onClose();
                props.onOpenActivity?.();
              },
            },
          ]
        : []),
      {
        id: "act:theme",
        group: "actions",
        label: t("cmd.cycleTheme", { next: t(`settings.theme.${nextTheme}`) }),
        run: () => {
          props.onCycleTheme();
          props.onClose();
        },
      },
      {
        id: "act:lang",
        group: "actions",
        label: t("cmd.switchLang"),
        run: () => {
          props.onToggleLang();
          props.onClose();
        },
      },
      {
        id: "act:shortcuts",
        group: "actions",
        label: t("cmd.shortcuts"),
        shortcut: "?",
        run: () => {
          props.onClose();
          props.onOpenShortcuts();
        },
      },
    ];
    for (const a of actions) if (matches(a.label)) out.push(a);

    const nav: CommandItem[] = [
      { id: "nav:inbox", group: "navigate", label: t("nav.inbox"), shortcut: "G I", run: () => { props.onNavigate("inbox"); props.onClose(); } },
      { id: "nav:records", group: "navigate", label: t("nav.records"), shortcut: "G R", run: () => { props.onNavigate("records"); props.onClose(); } },
      { id: "nav:projects", group: "navigate", label: t("nav.projects"), shortcut: "G P", run: () => { props.onNavigate("projects"); props.onClose(); } },
      { id: "nav:settings", group: "navigate", label: t("nav.settings"), shortcut: "G S", run: () => { props.onNavigate("settings"); props.onClose(); } },
    ];
    for (const n of nav) if (matches(n.label)) out.push(n);

    if (props.projects.length > 0) {
      const allItem: CommandItem = {
        id: "proj:all",
        group: "projects",
        label: t("project.all"),
        run: () => {
          props.onSelectProject(undefined);
          props.onClose();
        },
      };
      if (matches(allItem.label)) out.push(allItem);
      for (const p of props.projects) {
        if (matches(p.name)) {
          out.push({
            id: `proj:${p.key}`,
            group: "projects",
            label: p.name,
            sub: t("projects.counts", { active: p.approved, pending: p.pending }),
            run: () => {
              props.onSelectProject(p.key);
              props.onClose();
            },
          });
        }
      }
    }

    return out;
  }, [query, hits, props, t, nextTheme]);

  useEffect(() => {
    setActive(0);
  }, [query, hits.length]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter" && items[active]) {
      e.preventDefault();
      items[active].run();
    }
  };

  let lastGroup: CommandItem["group"] | null = null;

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label={t("cmd.trigger")} onClick={props.onClose}>
      <div class="palette" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div class="palette-search-row">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" class="muted">
            <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path d="M20 20l-3.8-3.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <input
            ref={inputRef}
            class="palette-input"
            type="search"
            placeholder={t("cmd.placeholder")}
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <kbd>Esc</kbd>
        </div>
        <div class="palette-list" role="listbox">
          {items.length === 0 ? (
            <div class="palette-empty">{t("cmd.empty")}</div>
          ) : (
            items.map((item, idx) => {
              const showHead = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <div key={item.id}>
                  {showHead && <div class="palette-group">{t(`cmd.${item.group}`)}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={idx === active}
                    class={`palette-item${idx === active ? " active" : ""}`}
                    onMouseEnter={() => setActive(idx)}
                    onClick={item.run}
                  >
                    {item.kind && <span class={`chip chip-${item.kind}`}>{t(`kind.${item.kind}`)}</span>}
                    <span>{item.label}</span>
                    {item.sub && <span class="palette-item-sub">{item.sub}</span>}
                    {item.shortcut && <kbd style="margin-left:auto">{item.shortcut}</kbd>}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div class="palette-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> <kbd>↵</kbd> {t("cmd.hintSelect")}
          </span>
          <span>
            <kbd>Esc</kbd> {t("cmd.hintClose")}
          </span>
        </div>
      </div>
    </div>
  );
}
