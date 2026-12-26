// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/preact";
import { dict, historyLabel, pickLanguage, translator, I18nProvider } from "../ui/src/i18n.js";
import { Records } from "../ui/src/screens/Records.js";
import { Settings } from "../ui/src/screens/Settings.js";
import { EntryCard } from "../ui/src/components/EntryCard.js";
import { CommandPalette } from "../ui/src/components/CommandPalette.js";
import { BriefModal } from "../ui/src/components/BriefModal.js";
import { ActivityModal } from "../ui/src/components/ActivityModal.js";
import { ShortcutsModal } from "../ui/src/components/ShortcutsModal.js";
import { Inbox } from "../ui/src/screens/Inbox.js";
import { App } from "../ui/src/app.js";
import { ApiError, type Api } from "../ui/src/api.js";
import { ToastProvider } from "../ui/src/toast.js";
import type { Entry, PendingEntry } from "../ui/src/types.js";

afterEach(cleanup);

let n = 0;
function entry(over: Partial<Entry> = {}): PendingEntry {
  n++;
  return {
    id: `c${n}`, project: "p", kind: "decision", title: `Title ${n}`, body: `Body ${n}`, rationale: null, tags: [],
    audience: ["*"], status: "proposed", sourceAgent: "claude-code", createdAt: Date.now() - 60_000, decidedAt: null,
    decidedBy: null, decisionNote: null, expiresAt: null, supersedes: null, supersededBy: null, editedAt: null,
    autoApproved: false, similarTo: [], similar: [], ...over,
  };
}

function fakeApi(items: PendingEntry[], over: Partial<Api> = {}): Api {
  const api = {
    recordAgents: vi.fn(async () => []),
    pending: vi.fn(async () => items),
    approve: vi.fn(async (id: string) => ({ ...items.find((e) => e.id === id)!, status: "approved" as const })),
    reject: vi.fn(async (id: string) => ({ ...items.find((e) => e.id === id)!, status: "rejected" as const })),
    edit: vi.fn(async (id: string) => ({ ...items.find((e) => e.id === id)!, status: "approved" as const })),
    approveAll: vi.fn(async () => ({ approved: items.length })),
    ...over,
  };
  return api as unknown as Api;
}

describe("i18n", () => {
  it("has the same keys in tr and en", () => {
    expect(Object.keys(dict.tr).sort()).toEqual(Object.keys(dict.en).sort());
    for (const v of [...Object.values(dict.tr), ...Object.values(dict.en)]) expect(v.trim()).not.toBe("");
  });

  it("translates imported history events and falls back cleanly for unknown event types", () => {
    expect(historyLabel(translator("en"), "imported")).toBe("imported");
    expect(historyLabel(translator("tr"), "imported")).toBe("içe aktardı");
    expect(historyLabel(translator("en"), "future_event")).toBe("future_event");
  });

  it("picks Turkish for tr-TR, English otherwise", () => {
    expect(pickLanguage("tr-TR")).toBe("tr");
    expect(pickLanguage("tr")).toBe("tr");
    expect(pickLanguage("en-US")).toBe("en");
    expect(pickLanguage("de-DE")).toBe("en");
    expect(pickLanguage(undefined)).toBe("en");
  });
});

describe("panel startup", () => {
  it("falls back to the English dictionary for an unsupported stored language", () => {
    expect(translator("unknown" as never)("settings.title")).toBe(translator("en")("settings.title"));
  });

  it("recovers from an invalid language and shows a new-login instruction on 401", async () => {
    localStorage.setItem("baglam.lang", "invalid");
    vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    try {
      render(<App />);
      const message = await screen.findByRole("alert");
      expect(message.textContent).toContain("baglam ui");
      expect(localStorage.getItem("baglam.lang")).toBe(pickLanguage(navigator.language));
    } finally {
      localStorage.clear();
      vi.unstubAllGlobals();
    }
  });
});

describe("EntryCard", () => {
  it("renders record text as text", () => {
    const { container } = render(
      <I18nProvider lang="en">
        <EntryCard entry={entry({ title: "<b>bold?</b>", body: "<img src=x onerror=alert(1)>" })} />
      </I18nProvider>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.textContent).toContain("<b>bold?</b>");
  });
});

describe("Records", () => {
  it("keeps the open editor and its baseline when a live update changes the page", async () => {
    const row = entry({ status: "approved" });
    const arriving = entry({ status: "approved" });
    const records = vi.fn<Api["records"]>().mockResolvedValueOnce({ items: [row], total: 1 })
      .mockResolvedValue({ items: [arriving], total: 2 });
    const api = fakeApi([row], { records });
    const view = (refresh: number) => <I18nProvider lang="en">
      <Records api={api} project="p" refresh={refresh} onChanged={() => {}} />
    </I18nProvider>;
    const panel = render(view(0));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const input = screen.getByLabelText("Content") as HTMLTextAreaElement;
    fireEvent.input(input, { target: { value: "local draft" } });
    panel.rerender(view(1));
    await screen.findByText(arriving.title);
    expect(screen.getByLabelText("Content")).toBe(input);
    expect(input.value).toBe("local draft");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.edit).toHaveBeenCalledWith(row.id, { body: "local draft" },
      { force: false, base: expect.objectContaining({ body: row.body }) }));
  });
  it("offers custom source agents even when absent from the visible page", async () => {
    const records = vi.fn<Api["records"]>().mockResolvedValue({ items: [], total: 0 });
    const recordAgents = vi.fn(async () => ["human:owner"]);
    render(<I18nProvider lang="en"><Records api={fakeApi([], { records, recordAgents })} project="p" refresh={0} onChanged={() => {}} /></I18nProvider>);
    await screen.findByRole("option", { name: "human:owner" });
    expect(recordAgents).toHaveBeenCalledWith("p");
    fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "human:owner" } });
    await waitFor(() => expect(records).toHaveBeenLastCalledWith(expect.objectContaining({ project: "p", agent: "human:owner", offset: 0 })));
  });

  it("edits tags and audience independently and retires a record with a note", async () => {
    const row = entry({ status: "approved", tags: ["a,b"], audience: ["private-agent"] });
    const retire = vi.fn(async () => row);
    const api = fakeApi([row], { records: async () => ({ items: [row], total: 1 }), retire });
    render(<I18nProvider lang="en"><Records api={api} project="p" refresh={0} onChanged={() => {}} /></I18nProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.input(screen.getByLabelText("Tags 2"), { target: { value: " ops " } });
    fireEvent.input(screen.getByLabelText(/^Target agents.* 1$/), { target: { value: "custom:owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.edit).toHaveBeenCalledWith(row.id,
      { tags: ["a,b", "ops"], audience: ["custom:owner"] }, { force: false, base: expect.objectContaining({ tags: ["a,b"] }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Retire" }));
    fireEvent.input(screen.getByLabelText("Decision note (optional)"), { target: { value: "  outdated  " } });
    fireEvent.click(screen.getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(retire).toHaveBeenCalledWith(row.id, "outdated"));
  });
  it("ignores obsolete list and history responses after a selection changes", async () => {
    const obsolete = entry();
    const rows = [entry(), entry()];
    const oldList = Promise.withResolvers<Awaited<ReturnType<Api["records"]>>>();
    const oldDetail = Promise.withResolvers<Awaited<ReturnType<Api["entry"]>>>();
    const event = (actor: string) => ({ type: "approved", actor, at: Date.now(), detail: null });
    const records = vi.fn<Api["records"]>().mockReturnValueOnce(oldList.promise)
      .mockResolvedValue({ items: rows, total: rows.length });
    const detail = vi.fn<Api["entry"]>().mockReturnValueOnce(oldDetail.promise)
      .mockResolvedValue({ entry: rows[1], history: [event("current reviewer")] });
    const api = fakeApi([], { records, entry: detail });
    const view = (project: string) => <I18nProvider lang="en">
      <Records api={api} project={project} refresh={0} onChanged={() => {}} />
    </I18nProvider>;
    const panel = render(view("old"));
    await waitFor(() => expect(records).toHaveBeenCalledTimes(1));
    panel.rerender(view("new"));
    await screen.findByText(rows[0].title);
    await act(async () => { oldList.resolve({ items: [obsolete], total: 1 }); await oldList.promise; });
    expect(screen.queryByText(obsolete.title)).toBeNull();
    const buttons = screen.getAllByRole("button", { name: /details/i });
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    await screen.findByText("current reviewer");
    await act(async () => {
      oldDetail.resolve({ entry: rows[0], history: [event("old reviewer")] });
      await oldDetail.promise;
    });
    expect(screen.queryByText("old reviewer")).toBeNull();
    expect(screen.getByText("current reviewer")).toBeTruthy();
  });
});

describe("Inbox", () => {
  it("keeps selection and a draft by ID on refresh and resolves a conflict only after review", async () => {
    const first = entry();
    const target = entry();
    const last = entry();
    const latest = { ...target, body: "remote edit", title: "remote title" };
    const pending = vi.fn<Api["pending"]>().mockResolvedValueOnce([first, target, last]).mockResolvedValue([latest, last]);
    const edit = vi.fn<Api["edit"]>()
      .mockRejectedValueOnce(new ApiError(409, "changed", { conflicts: ["body", "title"], current: latest }))
      .mockResolvedValue(latest);
    const api = fakeApi([], { pending, edit });
    const view = (refresh: number) => <I18nProvider lang="en">
      <Inbox api={api} project="p" refresh={refresh} onChanged={() => {}} />
    </I18nProvider>;
    const panel = render(view(0));
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit & approve" }))[1]);
    const input = screen.getByLabelText("Content") as HTMLTextAreaElement;
    fireEvent.input(input, { target: { value: "my draft" } });
    panel.rerender(view(1));
    await screen.findByText("remote title");
    expect(screen.getByLabelText("Content")).toBe(input);
    expect(input.value).toBe("my draft");
    expect(input.closest("article")?.getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Save & approve" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("remote edit");
    expect(input.value).toBe("my draft");
    expect(edit).toHaveBeenCalledWith(target.id, { body: "my draft" }, { approve: true, base: expect.objectContaining({ body: target.body }) });
    fireEvent.click(screen.getByRole("button", { name: "Continue with my draft" }));
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe(latest.title);
    expect(edit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Save & approve" }));
    await waitFor(() => expect(edit).toHaveBeenLastCalledWith(target.id, { body: "my draft" },
      { approve: true, base: expect.objectContaining({ body: latest.body, title: latest.title }) }));
  });
  it("approves the selected record with its own optional note", async () => {
    const rows = [entry(), entry()];
    const api = fakeApi(rows);
    render(<I18nProvider lang="en"><Inbox api={api} project="p" refresh={0} onChanged={() => {}} /></I18nProvider>);
    fireEvent.click((await screen.findAllByRole("button", { name: "Approve with note" }))[1]);
    fireEvent.input(screen.getByLabelText("Decision note (optional)"), { target: { value: " verified " } });
    fireEvent.submit(screen.getByLabelText("Decision note (optional)").closest("form")!);
    await waitFor(() => expect(api.approve).toHaveBeenCalledWith(rows[1].id, "verified"));
  });
  it("uses the current language for keyboard approvals after a language change", async () => {
    const items = [entry()];
    const api = fakeApi(items);
    const view = (lang: "en" | "tr") => <I18nProvider lang={lang}><ToastProvider>
      <Inbox api={api} refresh={0} project={undefined} onChanged={() => {}} />
    </ToastProvider></I18nProvider>;
    const panel = render(view("en"));
    await screen.findByText(items[0].title);
    panel.rerender(view("tr"));
    fireEvent.keyDown(window, { key: "a" });
    await screen.findByText(translator("tr")("toast.approved"));
  });

  it("discards rejection drafts on cancellation and card changes", async () => {
    const items = [entry(), entry()];
    const api = fakeApi(items);
    render(<I18nProvider lang="en"><Inbox api={api} refresh={0} project={undefined} onChanged={() => {}} /></I18nProvider>);
    await screen.findByText(items[0].title);
    fireEvent.keyDown(window, { key: "r" });
    const reason = () => screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.input(reason(), { target: { value: "first draft" } });
    fireEvent.keyDown(reason(), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(window, { key: "r" });
    expect(reason().value).toBe("");
    fireEvent.input(reason(), { target: { value: "belongs to first" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Reject" }).at(-1)!);
    expect(reason().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("inbox keyboard: j/k move, a approves the selected card", async () => {
    const items = [entry(), entry(), entry()];
    const api = fakeApi(items);
    render(
      <I18nProvider lang="en">
        <Inbox api={api} project={undefined} refresh={0} onChanged={() => {}} />
      </I18nProvider>,
    );
    await screen.findByText(items[0].title);
    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "k" });
    fireEvent.keyDown(window, { key: "a" });
    await waitFor(() => expect(api.approve).toHaveBeenCalledWith(items[1].id, undefined));
  });

  it("keys typed into a form field are not shortcuts", async () => {
    const items = [entry()];
    const api = fakeApi(items);
    render(
      <I18nProvider lang="en">
        <Inbox api={api} project={undefined} refresh={0} onChanged={() => {}} />
      </I18nProvider>,
    );
    await screen.findByText(items[0].title);
    fireEvent.keyDown(window, { key: "r" }); // opens the reject note
    const note = await screen.findByLabelText("Reason (optional)");
    fireEvent.keyDown(note, { key: "a" });
    expect(api.approve).not.toHaveBeenCalled();
  });

  it("edit with a secret asks for confirmation", async () => {
    const items = [entry()];
    const edit = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, "secret", { secrets: [{ type: "AWS access key", masked: "AKIA…" }] }))
      .mockResolvedValueOnce({ ...items[0], status: "approved" });
    const api = fakeApi(items, { edit } as Partial<Api>);
    render(
      <I18nProvider lang="en">
        <Inbox api={api} project={undefined} refresh={0} onChanged={() => {}} />
      </I18nProvider>,
    );
    await screen.findByText(items[0].title);
    fireEvent.click(screen.getByRole("button", { name: "Edit & approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save & approve" }));
    expect(await screen.findByText(/AWS access key \(AKIA…\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(edit).toHaveBeenLastCalledWith(items[0].id, {}, { approve: true, force: true, base: expect.any(Object) }));
  });

  it("changing the text after a secret warning brings back the normal save", async () => {
    const items = [entry()];
    const edit = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, "secret", { secrets: [{ type: "AWS access key", masked: "AKIA…" }] }))
      .mockResolvedValueOnce({ ...items[0], status: "approved" });
    render(
      <I18nProvider lang="en">
        <Inbox api={fakeApi(items, { edit } as Partial<Api>)} project={undefined} refresh={0} onChanged={() => {}} />
      </I18nProvider>,
    );
    await screen.findByText(items[0].title);
    fireEvent.click(screen.getByRole("button", { name: "Edit & approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save & approve" }));
    await screen.findByRole("button", { name: "Save anyway" });
    fireEvent.input(screen.getByLabelText("Content"), { target: { value: "clean text" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save & approve" }));
    await waitFor(() => expect(edit).toHaveBeenLastCalledWith(items[0].id, { body: "clean text" }, { approve: true, base: expect.any(Object) }));
  });

  it("a proposal decided elsewhere shows a translated message and leaves the list", async () => {
    const items = [entry(), entry()];
    const approve = vi.fn().mockRejectedValue(new ApiError(409, "entry c1 is not pending (status: rejected)"));
    render(
      <I18nProvider lang="tr">
        <ToastProvider>
          <Inbox api={fakeApi(items, { approve } as Partial<Api>)} project={undefined} refresh={0} onChanged={() => {}} />
        </ToastProvider>
      </I18nProvider>,
    );
    await screen.findByText(items[0].title);
    fireEvent.keyDown(window, { key: "a" });
    expect(await screen.findByText(/başka bir yerde karar verilmiş/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(items[0].title)).toBeNull());
    expect(screen.queryByText(/not pending/)).toBeNull();
  });

  it("approve all sends the ids that were shown", async () => {
    const items = [entry(), entry()];
    const approveAll = vi.fn(async () => ({ approved: 2, skipped: 0 }));
    vi.stubGlobal("confirm", () => true);
    render(
      <I18nProvider lang="en">
        <Inbox api={fakeApi(items, { approveAll } as Partial<Api>)} project="p" refresh={0} onChanged={() => {}} />
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Approve all (2)" }));
    await waitFor(() => expect(approveAll).toHaveBeenCalledWith(items.map((e) => e.id)));
    vi.unstubAllGlobals();
  });

  it("empty inbox teaches the first step", async () => {
    render(
      <I18nProvider lang="en">
        <Inbox api={fakeApi([])} project={undefined} refresh={0} onChanged={() => {}} />
      </I18nProvider>,
    );
    expect(await screen.findByText(/Nothing to review/)).toBeTruthy();
  });

  it("Records screen adds a new record and handles secret and similar warnings", async () => {
    const existing = entry({ id: "c100", status: "approved", title: "Use Postgres", body: "Primary DB is Postgres 16." });
    const addEntry = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, "similar", { similar: [existing] }))
      .mockResolvedValueOnce(entry({ id: "c101", status: "approved", title: "Use Postgres 17", supersedes: "c100" }));
    const api = fakeApi([], {
      records: async () => ({ items: [existing], total: 1 }),
      recordAgents: async () => ["claude-code"],
      addEntry,
    } as Partial<Api>);

    render(
      <I18nProvider lang="en">
        <ToastProvider>
          <Records api={api} project="p" refresh={0} onChanged={() => {}} />
        </ToastProvider>
      </I18nProvider>,
    );

    await screen.findByText("Use Postgres");
    fireEvent.click(screen.getByRole("button", { name: "+ Add record" }));
    fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Use Postgres 17" } });
    fireEvent.input(screen.getByLabelText("Content"), { target: { value: "Upgraded to Postgres 17." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const replaceBtn = await screen.findByRole("button", { name: "Replace c100" });
    fireEvent.click(replaceBtn);
    await waitFor(() =>
      expect(addEntry).toHaveBeenLastCalledWith(
        expect.objectContaining({ project: "p", title: "Use Postgres 17", supersedes: "c100" }),
      ),
    );
  });

  it("Records screen replaces an approved record inline", async () => {
    const existing = entry({ id: "c200", status: "approved", title: "Old rule", body: "Old body", tags: ["api"] });
    const addEntry = vi.fn(async () => entry({ id: "c201", status: "approved", title: "New rule", supersedes: "c200" }));
    const api = fakeApi([], {
      records: async () => ({ items: [existing], total: 1 }),
      recordAgents: async () => ["claude-code"],
      addEntry,
    } as Partial<Api>);

    render(
      <I18nProvider lang="en">
        <ToastProvider>
          <Records api={api} project="p" refresh={0} onChanged={() => {}} />
        </ToastProvider>
      </I18nProvider>,
    );

    await screen.findByText("Old rule");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.input(screen.getByLabelText("Title"), { target: { value: "New rule" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() =>
      expect(addEntry).toHaveBeenCalledWith(
        expect.objectContaining({ project: "p", title: "New rule", supersedes: "c200", tags: ["api"] }),
      ),
    );
  });

  it("CommandPalette searches records and triggers actions, BriefModal previews agent brief, and ShortcutsModal renders keys", async () => {
    const hit = entry({ id: "c300", status: "approved", title: "Strict TypeScript", body: "Always enable strict mode." });
    const onJumpRecord = vi.fn();
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    const brief = vi.fn(async (_project?: string, agent?: string) => ({
      project: { key: "p", name: "App", path: "/repo" },
      agent: agent ?? "*",
      text: `# Shared project context\nYou are: ${agent ?? "any-agent"}\nStrict TypeScript`,
      tokensUsed: 180,
      budgetTokens: 2000,
      activeCount: 1,
      pendingCount: 0,
      byKind: { decision: 1, convention: 0, preference: 0, fact: 0, warning: 0 },
      expiringSoon: 0,
      handoffCount: 0,
    }));
    const api = fakeApi([], {
      records: async () => ({ items: [hit], total: 1 }),
      brief,
    } as Partial<Api>);

    render(
      <I18nProvider lang="en">
        <ToastProvider>
          <CommandPalette
            api={api}
            project="p"
            projects={[{ key: "p", name: "App", path: "/repo", archived: false, approved: 1, pending: 0, lastActivity: null }]}
            theme="system"
            onClose={onClose}
            onNavigate={onNavigate}
            onSelectProject={() => {}}
            onJumpRecord={onJumpRecord}
            onNewRecord={() => {}}
            onOpenBrief={() => {}}
            onOpenShortcuts={() => {}}
            onCycleTheme={() => {}}
            onToggleLang={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const search = screen.getByPlaceholderText("Search records, jump to a screen, or run an action…");
    fireEvent.input(search, { target: { value: "Strict" } });
    fireEvent.click(await screen.findByText("Strict TypeScript"));
    expect(onJumpRecord).toHaveBeenCalledWith(expect.objectContaining({ id: "c300" }));
    cleanup();

    render(
      <I18nProvider lang="en">
        <ToastProvider>
          <BriefModal api={api} project="p" onClose={() => {}} />
        </ToastProvider>
      </I18nProvider>,
    );
    await screen.findByText(/~180 \/ 2000 tokens/);
    fireEvent.change(screen.getByLabelText("Preview as"), { target: { value: "codex" } });
    await waitFor(() => expect(brief).toHaveBeenCalledWith("p", "codex"));
    cleanup();

    render(
      <I18nProvider lang="en">
        <ShortcutsModal onClose={() => {}} />
      </I18nProvider>,
    );
    expect(screen.getByText("Keyboard shortcuts")).toBeTruthy();
    expect(screen.getByText("Open command palette")).toBeTruthy();
  });

  it("Records renders Memory Pulse, kind filter pills, and clickable tags; Settings supports theme selection", async () => {
    const rec = entry({ id: "c400", status: "approved", kind: "warning", title: "Never push force", body: "Protect main.", tags: ["git"] });
    const recordsFn = vi.fn(async () => ({ items: [rec], total: 1 }));
    const onTheme = vi.fn();
    const api = fakeApi([], {
      records: recordsFn,
      recordAgents: async () => ["claude-code"],
      brief: async () => ({
        project: { key: "p", name: "App", path: "/repo" },
        agent: "*",
        text: "# brief",
        tokensUsed: 200,
        budgetTokens: 2000,
        activeCount: 1,
        pendingCount: 2,
        byKind: { decision: 0, convention: 0, preference: 0, fact: 0, warning: 1 },
        expiringSoon: 0,
        handoffCount: 0,
      }),
      trust: async () => [],
      autonomous: async () => false,
      capture: async () => true,
    } as Partial<Api>);

    const onOpenInbox = vi.fn();
    render(
      <I18nProvider lang="en">
        <ToastProvider>
          <Records api={api} project="p" refresh={0} onChanged={() => {}} onOpenBrief={() => {}} onOpenInbox={onOpenInbox} />
        </ToastProvider>
      </I18nProvider>,
    );

    await screen.findByText("Never push force");
    await screen.findByText("10%");
    fireEvent.click(screen.getByRole("button", { name: "#git" }));
    await waitFor(() => expect(recordsFn).toHaveBeenCalledWith(expect.objectContaining({ tag: "git" })));
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(recordsFn).toHaveBeenLastCalledWith(expect.objectContaining({ tag: "", q: "" })));
    fireEvent.click(screen.getByRole("button", { name: /Review/ }));
    expect(onOpenInbox).toHaveBeenCalled();
    cleanup();

    render(
      <I18nProvider lang="en">
        <ToastProvider>
          <Settings api={api} project="p" projectName={() => "App"} tools={[]} lang="en" onLang={() => {}} theme="system" onTheme={onTheme} refresh={0} />
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(onTheme).toHaveBeenCalledWith("light");
    cleanup();

    const onJump = vi.fn();
    render(
      <I18nProvider lang="en">
        <ActivityModal
          api={fakeApi([], {
            activity: async () => [
              { seq: 2, entryId: "c1", project: "p", kind: "decision", title: "Use SQLite", status: "approved", type: "approved", actor: "owner", at: Date.now(), detail: "Verified" },
            ],
          })}
          project="p"
          projectName={() => "App"}
          onJump={onJump}
          onClose={() => {}}
        />
      </I18nProvider>,
    );
    const actItem = await screen.findByText("Use SQLite");
    fireEvent.click(actItem);
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ entryId: "c1", title: "Use SQLite" }));
    cleanup();
  });
});
