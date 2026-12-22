import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { binder } from "../../services/api";
import { Brand, Icon } from "./Icons";
import { rankArtwork } from "./artwork";
import { prepareFrame, preparePhoto } from "./images";
import BinderCamera from "./BinderCamera";
import { PhotoPreview } from "./PhotoPreview";
import { groupPhotos, type Photo, type Row } from "./review";
import Review from "./ReviewPage";
import "./binder.css";

const maxPhotos = 12;
type QueuedPhoto = Photo & { autoRotated: boolean; manual?: { base: Blob; turns: number } };

export default function BinderPage() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const [photos, setPhotos] = useState<QueuedPhoto[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [access, setAccess] = useState<"checking" | "ready" | "login" | "restricted" | "offline">("checking");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const cameraSequence = useRef(0);
  const [cameraStart, setCameraStart] = useState<number | null>(null);
  const closeCamera = useCallback(() => setCameraStart(null), []);
  const task = useRef<AbortController | null>(null);
  const reviewing = params.get("step") === "review" && rows !== null;
  const scanned = photos.filter(photo => photo.pockets);
  const canScan = access === "ready";
  const addDisabled = !!busy || !canScan || photos.length >= maxPhotos;

  useEffect(() => {
    if (reviewing || !canScan) closeCamera();
  }, [reviewing, canScan, closeCamera]);

  useEffect(() => {
    const controller = new AbortController();
    binder.access(controller.signal)
      .then(response => setAccess(response.publicScans || session ? "ready" : "login"))
      .catch(error => {
        if (!controller.signal.aborted) setAccess(error.status === 403 ? "restricted" : "offline");
      });
    return () => {
      controller.abort();
      task.current?.abort();
    };
  }, [session]);

  useEffect(() => {
    const previous = document.title;
    document.title = (reviewing ? "Review cards" : "Binder scanner") + " · Ink Lab";
    window.scrollTo(0, 0);
    return () => { document.title = previous; };
  }, [reviewing]);

  function onPhotosSelected(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    void addFiles(files, input === cameraInput.current);
  }

  async function addFiles(files: File[], fromCamera = false) {
    if (busy || !canScan || !files.length) return;
    const next = [...photos];
    const messages = new Set<string>();
    setNotice("");
    setBusy("Preparing photos…");
    for (const file of files) {
      // Phone cameras can reuse the same file metadata for successive shots.
      const id = fromCamera ? `capture-${++cameraSequence.current}` : JSON.stringify([file.name, file.size, file.lastModified]);
      if (next.some(p => p.id === id)) {
        messages.add("Skipped an already selected photo.");
        continue;
      }
      if (next.length === maxPhotos) {
        messages.add(`You can scan up to ${maxPhotos} photos at a time.`);
        break;
      }
      try {
        next.push({ id, ...await preparePhoto(file) });
      } catch (error) {
        messages.add((error as Error).message);
      }
    }
    setPhotos(next);
    setNotice([...messages].join(" "));
    setBusy("");
  }

  function openCamera() {
    setNotice("");
    if (!navigator.mediaDevices?.getUserMedia || !window.HTMLDialogElement?.prototype.showModal) {
      cameraInput.current?.click();
      return;
    }
    setCameraStart(photos.length);
  }

  async function capture(video: HTMLVideoElement) {
    if (addDisabled) return;
    setNotice("");
    setBusy("Preparing photo…");
    try {
      const photo = await prepareFrame(video);
      const id = `capture-${++cameraSequence.current}`;
      setPhotos(current => [...current, { id, ...photo }]);
    } catch {
      setNotice("Couldn’t capture this page. Please try again.");
    } finally {
      setBusy("");
    }
  }

  function review(list: Photo[]) {
    if (!rows || list !== photos) setRows(groupPhotos(list));
    setParams({ step: "review" });
  }

  async function scan() {
    if (task.current || !canScan) return;
    const controller = new AbortController();
    task.current = controller;
    setNotice("");
    const next = [...photos];
    try {
      for (const [i, photo] of next.entries()) {
        if (photo.pockets) continue;
        setBusy(`Scanning photo ${i + 1} of ${next.length}…`);
        let stop = false;
        try {
          const { pockets } = await binder.scan(photo.image, controller.signal, session ?? undefined);
          const ranked = await rankArtwork(photo.image, pockets, controller.signal);
          if (controller.signal.aborted || session?.signal.aborted) return;
          next[i] = { ...photo, pockets: ranked, error: undefined };
          setRows(null);
        } catch (error) {
          if (controller.signal.aborted || session?.signal.aborted) return;
          const failure = error as Error & { status?: number; body?: { stop?: boolean } };
          next[i] = { ...photo, error: failure.status ? failure.message : "Connection failed. Check your network." };
          stop = !!failure.body?.stop || [401, 403, 429, 503].includes(failure.status ?? 0);
        }
        setPhotos([...next]);
        if (stop) break;
      }
      if (next.every(p => p.pockets)) review(next);
    } finally {
      setBusy("");
      task.current = null;
    }
  }

  function remove(index: number) {
    if (rows && !window.confirm("Changing scanned photos resets your review edits. Remove this photo?")) return;
    setPhotos(photos.filter((_, i) => i !== index));
    setRows(null);
    setNotice("");
  }

  async function rotate(index: number) {
    const photo = photos[index];
    if (busy || !canScan) return;
    if (photo.pockets && rows && !window.confirm("Rotating this photo resets review edits and requires a new scan of this page. Continue?")) return;
    setNotice("");
    setBusy("Rotating photo…");
    try {
      // Always start from the first prepared JPEG to avoid compounding quality loss.
      const base = photo.manual?.base ?? photo.image;
      const turns = ((photo.manual?.turns ?? 0) + 1) % 4;
      const image = turns ? (await preparePhoto(base, turns)).image : base;
      const updated = { id: photo.id, image, autoRotated: false, manual: { base, turns } };
      setPhotos(photos.map((p, i) => i === index ? updated : p));
      if (photo.pockets) setRows(null);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy("");
    }
  }

  const complete = scanned.length === photos.length && photos.length > 0;
  const pending = photos.length - scanned.length;
  const hasErrors = photos.some(p => p.error);
  const photoSources = <div className="photo-sources">
    <button className={photos.length ? "camera-action ink-link" : "camera-action ink-button primary"}
      disabled={addDisabled} onClick={openCamera}>
      <Icon name="camera" />Take photo
    </button>
    <button className={photos.length ? "ink-link" : "ink-button choose-photos"}
      disabled={addDisabled} onClick={() => fileInput.current?.click()}>
      <Icon name={photos.length ? "add" : "upload"} />{photos.length ? "Add photos" : "Choose photos"}
    </button>
  </div>;

  return <div className="binder">
    <header><div className="ink-wrap ink-bar">
      <Brand />
      <a className="ink-link" href="/beta/artwork-test"><Icon name="back" /> Artwork scanner</a>
    </div></header>
    <main className="ink-wrap">
      <div className="binder-heading">
        <div>
          <h1>{reviewing ? "Review cards" : "Binder scanner"} <span className="ink-beta">Beta</span></h1>
          <p>{reviewing ? "Check each printing, quantity and TCG multiplier." :
            "Add binder pages to identify cards and count matching copies."}</p>
        </div>
        <ol className="ink-steps" aria-label="Binder scan steps">
          <li aria-current={!reviewing ? "step" : undefined}>
            <button disabled={!reviewing} onClick={() => setParams({})}>
              <span>{reviewing ? <Icon name="check" /> : 1}</span>Photos
            </button>
          </li>
          <li aria-current={reviewing ? "step" : undefined}><span>2</span>Review</li>
        </ol>
      </div>
      {reviewing ? <Review rows={rows} photos={photos} onChange={setRows} onBack={() => setParams({})}
        onReset={() => { setPhotos([]); setRows(null); setNotice(""); setParams({}, { replace: true }); }} /> :
        <div className="binder-upload">
          <section className="ink-panel upload-panel" aria-label="Upload binder photos">
            <div className="ink-bar">
              <h2>Binder photos <span className="ink-count">{photos.length} / {maxPhotos}</span></h2>
              {photos.length > 0 && photoSources}
            </div>
            <input ref={fileInput} type="file" hidden multiple aria-label="Choose binder photos"
              accept="image/jpeg,image/png,image/webp" disabled={addDisabled} onChange={onPhotosSelected} />
            <input ref={cameraInput} type="file" hidden aria-label="Take a binder photo"
              accept="image/*" capture="environment" disabled={addDisabled} onChange={onPhotosSelected} />
            {cameraStart !== null && canScan && <BinderCamera count={photos.length} limit={maxPhotos}
              last={photos.length > cameraStart ? photos.at(-1)?.image : undefined}
              busy={!!busy} notice={notice} capture={capture} done={closeCamera}
              undo={() => { setPhotos(photos.slice(0, -1)); setNotice(""); }}
              usePhoneCamera={() => { closeCamera(); cameraInput.current?.click(); }} />}
            <div className={`photo-drop ${dragging ? "is-dragging" : ""} ${photos.length ? "has-photos" : ""}`}
              onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }}
              onDragLeave={event => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false); }}
              onDrop={event => { event.preventDefault(); setDragging(false); void addFiles(Array.from(event.dataTransfer.files)); }}>
              {!photos.length ?
                <div className="drop-target">
                  <span className="upload-icon"><Icon name="photo" /><Icon name="add" /></span>
                  <strong><span className="on-desktop">Drop your photos here</span><span className="on-phone">Add binder pages</span></strong>
                  <small>JPG, PNG or WebP · Up to 20 MB each</small>
                  {photoSources}
                </div> :
                photos.map((photo, i) => <div className="photo-tile" key={photo.id}>
                  <PhotoPreview image={photo.image} index={i} />
                  <button className="rotate-photo" title="Rotate clockwise" aria-label={`Rotate photo ${i + 1} clockwise`}
                    disabled={!!busy || !canScan} onClick={() => void rotate(i)}>
                    <Icon name="rotate" /></button>
                  <button title="Remove" aria-label={`Remove photo ${i + 1}`} disabled={!!busy} onClick={() => remove(i)}>
                    <Icon name="close" /></button>
                  <span>Photo {i + 1} {photo.pockets && <b>· {photo.pockets.length} found</b>}</span>
                  {photo.autoRotated && !photo.pockets && <small>Auto-rotated</small>}
                  {photo.error && <strong>Scan failed</strong>}
                </div>)}
            </div>
            <div className="ink-notes" role="status">
              {notice && <p className="ink-error">{notice}</p>}
              {hasErrors && !busy && photos.map((p, i) => p.error &&
                <p className="ink-error" key={p.id}>Photo {i + 1} · {p.error}</p>)}
              {access === "login" && <p><a className="ink-link" href="/login" target="_blank" rel="noopener">Sign in as an operator</a> before adding photos to this beta.</p>}
              {access === "restricted" && <p>Only operators can scan on this deployment.</p>}
              {access === "offline" && <p className="ink-error">Scanner unavailable. Refresh to check again.</p>}
              {rows && pending > 0 && <p>Scanning more photos will rebuild the list and reset your edits.</p>}
              {busy && <p className="ink-progress">{busy}</p>}
            </div>
            <div className="upload-actions">
              <p><Icon name="lock" />Photos go to DeepSeek when you scan. Ink Lab doesn’t save them.</p>
              <div>
                {busy ? task.current && <button className="ink-button secondary" onClick={() => task.current?.abort()}>Stop</button>
                  : <>
                    {scanned.length > 0 && !complete && <button className="ink-link" onClick={() => review(photos)}>
                      Review scanned photos</button>}
                    <button className="ink-button primary" disabled={!photos.length || !canScan}
                      onClick={() => complete ? review(photos) : void scan()}>
                      {complete ? "Review cards" : hasErrors ? "Retry scan" : pending ? `Scan ${pending} photo${pending === 1 ? "" : "s"}` : "Scan photos"}
                      <Icon name="next" />
                    </button>
                  </>}
              </div>
            </div>
          </section>
          <aside className="ink-panel photo-guide">
            <img src="/binder-guide.svg" alt="A full binder page framed with all nine pockets visible" />
            <div>
              <h2>For a clear scan</h2>
              <ul>
                <li><Icon name="check" />Fit one full page in each photo.</li>
                <li><Icon name="check" />Shoot straight down in soft light.</li>
                <li><Icon name="check" />Avoid glare and overlapping pages.</li>
              </ul>
            </div>
          </aside>
        </div>}
      <footer className="ink-bar">
        <span>Ink Lab &nbsp; / &nbsp; Lorcana Management</span>
        <span>Beta scans leave your inventory unchanged.</span>
      </footer>
    </main>
  </div>;
}
