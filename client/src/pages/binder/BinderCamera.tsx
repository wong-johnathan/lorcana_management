import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icons";
import { PhotoPreview } from "./PhotoPreview";

type Props = {
  count: number;
  limit: number;
  last?: Blob;
  busy: boolean;
  notice: string;
  capture: (video: HTMLVideoElement) => void;
  undo: () => void;
  done: () => void;
  usePhoneCamera: () => void;
};

export default function BinderCamera({ count, limit, last, busy, notice, capture, undo, done, usePhoneCamera }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const full = count >= limit;

  useEffect(() => {
    const modal = dialog.current!;
    const video = preview.current!;
    let stream: MediaStream | undefined;
    let stopped = false;

    function stop() {
      stopped = true;
      stream?.getTracks().forEach(track => {
        track.removeEventListener("ended", disconnected);
        track.stop();
      });
      stream = undefined;
      video.srcObject = null;
    }

    function disconnected() {
      stop();
      setError("The camera disconnected. Reopen it or use your phone camera.");
    }

    function leave() {
      stop();
      done();
    }

    function visibilityChanged() {
      if (document.hidden) leave();
    }

    async function start() {
      // Skip an effect that React immediately cleaned up in Strict Mode.
      await Promise.resolve();
      if (stopped) return;
      try {
        const camera = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        });
        // Permission can be granted after the user has already left.
        if (stopped) {
          camera.getTracks().forEach(track => track.stop());
          return;
        }
        stream = camera;
        camera.getVideoTracks().forEach(track => track.addEventListener("ended", disconnected));
        video.srcObject = camera;
        await video.play();
        if (!stopped) setReady(true);
      } catch (cause) {
        if (stopped) return;
        stop();
        setError(cause instanceof DOMException && cause.name === "NotAllowedError"
          ? "Allow camera access in your browser to take several photos at once."
          : "Live camera unavailable. You can still take one photo at a time.");
      }
    }

    modal.showModal();
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", visibilityChanged);
    void start();
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", visibilityChanged);
      stop();
      modal.close();
    };
  }, [done]);

  function shoot() {
    const video = preview.current!;
    if (ready && !full && !busy && !error && video.readyState >= 2) capture(video);
  }

  const hint = full ? "Photo limit reached. Tap Done to review."
    : busy ? "Preparing photo…" : notice || (last ? "Ready for the next page." : "Fit one full binder page in the frame.");

  return <dialog ref={dialog} className="binder-camera" aria-label="Binder camera" onCancel={done}>
    <div className="camera-bar ink-bar">
      <h2><Icon name="camera" />Binder camera</h2>
      <span className="camera-count" aria-live="polite">{count} / {limit} photos</span>
    </div>
    <div className="camera-frame">
      <video ref={preview} autoPlay muted playsInline aria-label="Live binder preview" />
      {error ? <div className="camera-message" role="alert">
        <p>{error}</p>
        <button className="ink-button" disabled={busy || full} onClick={() => {
          dialog.current?.close();
          usePhoneCamera();
        }}>Use phone camera</button>
      </div> : !ready && <p className="camera-message" role="status">Starting camera…</p>}
    </div>
    <div className="camera-footer">
      <p role="status">{error || !ready ? "" : hint}</p>
      <div className="camera-controls">
        {last && <button className="camera-undo" aria-label="Undo last photo" disabled={busy} onClick={undo}>
          <PhotoPreview key={count} image={last} index={count - 1} />
          Undo
        </button>}
        <button className="camera-shutter" aria-label="Capture page" disabled={!ready || !!error || busy || full}
          onClick={shoot} />
        <button className="ink-button primary camera-done" onClick={done}>Done</button>
      </div>
    </div>
  </dialog>;
}
