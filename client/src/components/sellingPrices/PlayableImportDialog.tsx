import { useEffect, useRef, useState } from "react";
import { sellingPrices } from "../../services/api";
import type { AuthSession } from "../../services/authSession";
import type { PlayableImportMode, PlayableListEntry, PlayablePreview, PlayableSummary } from "../../utils/sellingPrices";
import { sellingButtonClass } from "./SellingPriceRuleEditor";
import { useSellingDialog } from "./useSellingDialog";

const modes = {
  add: "Add to existing",
  replace: "Replace all",
  remove: "Remove from existing",
};
const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const totals = (cards: PlayableListEntry[]) =>
  `${count(cards.length, "Playable")} · ${count(cards.reduce((n, card) => n + card.printings, 0), "printing")}`;

function changes(mode: PlayableImportMode, preview: PlayablePreview) {
  const add = mode === "remove" ? [] : preview.matches.filter(card => !card.starred);
  const remove = mode === "remove" ? preview.matches.filter(card => card.starred) : preview.removed;
  const summary = [
    add.length && `Add ${totals(add)}`,
    remove.length && `Remove ${totals(remove)}`,
  ].filter(Boolean).join("\n");
  return { add, remove, summary };
}

function Review({ mode, preview, summary, correct }: {
  mode: PlayableImportMode; preview: PlayablePreview; summary: string; correct: (line: number, replacement: string) => void;
}) {
  const { issues, matches, duplicates, removed } = preview;
  return <div className="space-y-4">
    <div aria-live="polite">
      <h3 className="font-semibold text-amber-200">{modes[mode]}</h3>
      <p className="mt-1 whitespace-pre-line">{summary || (issues.length ? "Check the lines below." : "No changes needed.")}</p>
      <p className="mt-1 text-xs text-gray-400">{matches.length} matched{duplicates > 0 && ` · ${count(duplicates, "duplicate")} ignored`}</p>
    </div>
    {issues.length > 0 && <section className="rounded-lg border border-amber-700/60 bg-amber-950/20 p-3">
      <h3 className="font-medium text-amber-200">Review {count(issues.length, "line")}</h3>
      <p className="text-xs text-gray-300">Choose a suggestion, skip the line or edit your list before saving.</p>
      {issues.slice(0, 20).map(issue => <div key={issue.line} className="mt-3 border-t border-amber-800/40 pt-2">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 break-words"><span className="text-gray-400">Line {issue.line} · {issue.reason === "ambiguous" ? "Multiple versions" : "No match"}</span><br />{issue.input}</p>
          <button className={sellingButtonClass} aria-label={`Skip line ${issue.line}`} onClick={() => correct(issue.line, "")}>Skip</button>
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">{issue.suggestions.map(title =>
          <button key={title} type="button" className="rounded border border-amber-700/60 px-2 py-1.5 text-left text-xs text-amber-200 hover:bg-amber-900/40"
            onClick={() => correct(issue.line, title)}>{title}</button>)}</div>
      </div>)}
      {issues.length > 20 && <p className="mt-2 text-xs">Showing the first 20 lines that need review.</p>}
    </section>}
    {removed.length > 0 && <details className="text-red-300">
      <summary className="cursor-pointer">{count(removed.length, "Playable")} to remove</summary>
      <ul className="mt-1 space-y-1 text-gray-300">{removed.map(card => <li key={card.title}>{card.title} · {count(card.printings, "printing")}</li>)}</ul>
    </details>}
    {matches.length > 0 && <ul aria-label="Matched cards" className="divide-y divide-gray-800 rounded-lg bg-gray-950 px-3">
      {matches.map(({ title, starred, printings }) => <li key={title} className="flex items-center justify-between gap-2 py-2">
        <div><p>{title}</p><p className="text-xs text-gray-400">{count(printings, "printing")}</p></div>
        {mode === "remove"
          ? <span className={starred ? "text-red-300" : "text-gray-400"}>{starred ? "Remove" : "Not starred"}</span>
          : <span className={starred ? "text-gray-400" : "text-amber-300"}>{starred ? "Already starred" : "★ New"}</span>}
      </li>)}
    </ul>}
  </div>;
}

export function PlayableImportDialog({ session, onSaved, onClose }: {
  session: AuthSession; onSaved: (saved: PlayableSummary, message: string) => void; onClose: () => void;
}) {
  const dialog = useSellingDialog();
  const content = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [mode, setMode] = useState<PlayableImportMode>("add");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<PlayablePreview | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [preview, confirm]);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current || !session.isCurrent()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      await operation(controller.signal);
    } catch (err) {
      if (controller.signal.aborted) return;
      setConfirm(false);
      setPreview(null);
      setError(err instanceof Error ? err.message : "Could not import the list.");
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  function upload(file: File) {
    void run(async () => {
      if (!/\.txt$/i.test(file.name) || file.size > 256 * 1024) throw new Error("Choose a .txt file up to 256 KB.");
      const input = await file.text();
      if (!input.trim()) throw new Error("The file is empty.");
      setText(input);
    });
  }

  function review(input: string) {
    setText(input);
    if (!input.trim()) { setPreview(null); return; }
    void run(async signal => setPreview(await sellingPrices.previewPlayables(input, mode, session, signal)));
  }

  function correct(line: number, title: string) {
    const lines = text.split(/\r\n?|\n/);
    lines[line - 1] = title;
    review(lines.join("\n"));
  }

  const diff = preview && changes(mode, preview);
  function apply() {
    if (!preview || preview.issues.length || !diff?.summary) return;
    if (mode === "replace" && !confirm) { setConfirm(true); return; }
    const draft = { text, mode, revision: preview.revision, confirmReplace: confirm };
    void run(async signal => {
      const saved = await sellingPrices.importPlayables(draft, session, signal);
      const message = mode === "replace" ? `Replaced Playables with ${totals(preview.matches)}.`
        : mode === "add" ? `Added ${totals(diff.add)}.` : `Removed ${totals(diff.remove)}.`;
      onSaved(saved, message);
    });
  }

  const action = !diff ? "Preview list" : mode === "replace" ? (confirm ? "Confirm replacement" : "Replace all")
    : mode === "add" ? `Add ${count(diff.add.length, "Playable")}` : `Remove ${count(diff.remove.length, "Playable")}`;
  const destructive = preview && (mode === "remove" || confirm);
  return <dialog ref={dialog} aria-labelledby="import-title" aria-modal="true"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto w-[min(36rem,95vw)] max-w-none rounded-2xl border border-gray-700 bg-gray-900 p-0 text-sm text-gray-100 shadow-2xl backdrop:bg-black/75">
    <div className="flex max-h-[90dvh] flex-col">
      <header className="flex items-center justify-between border-b border-gray-700 px-4 py-3 sm:px-6">
        <h2 id="import-title" className="text-lg font-semibold">Import Playables</h2>
        <button type="button" disabled={busy} aria-label="Close dialog" onClick={onClose} className={sellingButtonClass}>✕</button>
      </header>
      <div ref={content} className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-6">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {confirm && preview && diff ? <div className="space-y-3">
            <h3 className="text-base font-semibold text-amber-200">Replace all Playables?</h3>
            <p>Your new list will have {count(preview.matches.length, "Playable")}. This removes {count(diff.remove.length, "current star")} across all filters.</p>
            <p className="text-gray-400">Your inventory and selling rules stay unchanged.</p>
          </div> : preview && diff ? <Review mode={mode} preview={preview} summary={diff.summary} correct={correct} /> : <>
            <p className="text-gray-300">Paste a decklist or load a text file. Changes apply to all reprints and variations. Quantities and duplicates are ignored.</p>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="playable-list" className="font-medium">Decklist</label>
                <label className={sellingButtonClass + " cursor-pointer focus-within:ring-2 focus-within:ring-amber-400"}>
                  Upload .txt<input className="sr-only" type="file" accept=".txt,text/plain" onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) upload(file);
                  }} />
                </label>
              </div>
              <textarea id="playable-list" rows={7} spellCheck={false} autoFocus value={text}
                onChange={event => { setText(event.target.value); setError(""); }}
                placeholder={"4 Elsa - Snow Queen\n4x Let It Go\nA Whole New World"}
                className="block w-full rounded-lg border border-gray-700 bg-gray-950 p-3 font-mono text-sm placeholder:text-gray-400 focus:border-amber-400" />
              <p className="mt-1 text-xs text-gray-400">One card per line · Up to 5,000 lines · 256 KB max</p>
            </div>
            <label className="block font-medium">Import mode
              <select value={mode} onChange={event => setMode(event.target.value as PlayableImportMode)}
                className="mt-2 block w-full rounded-lg border border-gray-700 bg-gray-950 p-2">
                {Object.entries(modes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <p className={mode === "replace" ? "text-amber-200" : "text-gray-400"}>
              {mode === "add" ? "Keep existing stars and add new cards." : mode === "remove" ? "Unstar only the cards on this list." : "Cards outside this list will lose their stars after confirmation."}
            </p>
          </>}
        </fieldset>
        {error && <p role="alert" className="mt-3 text-red-300">{error}</p>}
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t border-gray-700 p-4 sm:px-6">
        <button type="button" className={sellingButtonClass} disabled={busy} onClick={() => {
          if (confirm) setConfirm(false);
          else if (preview) setPreview(null);
          else onClose();
        }}>{confirm ? "Back" : preview ? "Edit list" : "Cancel"}</button>
        <button type="button" disabled={busy || (preview ? !!preview.issues.length || !diff?.summary : !text.trim())}
          className={`rounded px-3 py-2 font-semibold disabled:opacity-50 ${destructive ? "bg-red-700 text-white hover:bg-red-600" : "bg-amber-400 text-gray-950 hover:bg-amber-300"}`}
          onClick={() => preview ? apply() : review(text)}>{busy ? "Working…" : action}</button>
      </footer>
    </div>
  </dialog>;
}
