import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { profile } from "../services/api";
import type { AuthSession } from "../services/authSession";

type Envelope = Awaited<ReturnType<typeof profile.privateReport>>;

function bytes(value: string) {
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

export async function unlockReport(envelope: Envelope, keyText: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", bytes(keyText.trim()), "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(envelope.iv) }, key, bytes(envelope.ciphertext),
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(plain);
}

export default function PrivateReportPage() {
  const { session } = useAuth();
  return session ? <Viewer key={session.id} session={session} /> : null;
}

function Viewer({ session }: { session: AuthSession }) {
  const [allowed, setAllowed] = useState(false);
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    const lock = () => {
      controller.abort();
      setHtml("");
      setAllowed(false);
      setBusy(false);
      setError("Report locked. Reopen it from your profile.");
    };
    session.signal.addEventListener("abort", lock);
    window.addEventListener("pagehide", lock);
    profile.checkPrivateReport(session, controller.signal).then(() => {
      if (!controller.signal.aborted && session.isCurrent()) setAllowed(true);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Report unavailable for this session.");
    });
    return () => {
      controller.abort();
      session.signal.removeEventListener("abort", lock);
      window.removeEventListener("pagehide", lock);
    };
  }, [session]);

  async function open(file: File) {
    const signal = pending.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setError("");
    try {
      if (!allowed || file.size > 128) throw new Error();
      // Check the active account again after the file picker, before reading the local key.
      const current = await profile.privateReport(session, signal);
      const source = await unlockReport(current, await file.text());
      if (!signal.aborted && session.isCurrent()) setHtml(source);
    } catch {
      if (!signal.aborted) setError("Unable to open the report. Check your key file and use HTTPS.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-3 space-y-3">
      <div className="flex justify-between items-center text-sm text-amber-300">
        <Link to="/profile">← Profile</Link>
        {html && <button onClick={() => setHtml("")}>Lock report</button>}
      </div>
      {html && session.isCurrent() ? (
        <iframe title="Private report" sandbox="allow-scripts allow-popups"
          referrerPolicy="no-referrer" className="w-full h-[80dvh] rounded-xl bg-white"
          srcDoc={html} />
      ) : (
        <section className="mx-auto max-w-lg space-y-4 rounded-xl border border-gray-700 bg-gray-900 p-5">
          <h1 className="font-semibold text-xl">Private report</h1>
          {allowed ? <>
            <p className="text-sm text-gray-300">Select your key file to unlock this report. The key stays in this browser tab.</p>
            <label className="block text-amber-200">Report key file
              <input type="file" accept=".txt,text/plain" className="mt-2 block w-full text-sm"
                disabled={busy} onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void open(file);
                }} />
            </label>
          </> : !error && <p>Checking access…</p>}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        </section>
      )}
    </div>
  );
}
