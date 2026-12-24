import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { createDecoder } from "@/lib/barcodeDecode";
import { Modal } from "./Modal";
import { Button } from "./Button";

/** true if this device can open a camera from the app. */
export function hasCamera(): boolean {
  return Boolean(navigator.mediaDevices?.getUserMedia);
}

/** Scans one barcode with the camera, then calls onCode and closes. */
export function CameraScanner({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const doneRef = useRef(onCode);
  doneRef.current = onCode;

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setError(null);
    setReady(false);
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (stopped) return;
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        setReady(true);
        const decode = await createDecoder();
        const canvas = document.createElement("canvas");
        const tick = async () => {
          if (stopped) return;
          if (v.videoWidth) {
            // Scan the middle band of the picture, where the guide box is.
            const w = v.videoWidth;
            const h = Math.round(v.videoHeight * 0.5);
            canvas.width = w;
            canvas.height = h;
            canvas.getContext("2d", { willReadFrequently: true })?.drawImage(v, 0, Math.round(v.videoHeight * 0.25), w, h, 0, 0, w, h);
            const code = await decode(canvas).catch(() => null);
            if (code && !stopped) {
              stopped = true;
              navigator.vibrate?.(80);
              doneRef.current(code.trim());
              return;
            }
          }
          timer = setTimeout(() => void tick(), 180);
        };
        void tick();
      } catch (e) {
        const name = (e as Error)?.name;
        setError(
          name === "NotAllowedError" ? "Camera permission was refused. Allow the camera for CK Motors POS in the phone settings (Apps → CK Motors POS → Permissions)."
            : name === "NotFoundError" || name === "OverconstrainedError" ? "No camera was found on this device."
              : `The camera could not start (${(e as Error)?.message || name || "unknown error"}).`,
        );
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Scan barcode" subtitle="Hold the barcode inside the box" size="md" footer={<Button onClick={onClose}>Cancel</Button>}>
      {error ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center text-sm">
          <Camera className="size-10 text-subtle" />
          <p className="text-bad">{error}</p>
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-black">
          <video ref={video} className="aspect-[4/3] w-full object-cover" playsInline muted />
          <div className="pointer-events-none absolute inset-x-[8%] top-1/4 bottom-1/4 rounded-lg border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,.35)]" />
          <div className="pointer-events-none absolute inset-x-[10%] top-1/2 h-0.5 bg-red-500/80" />
          {!ready && <div className="absolute inset-0 flex items-center justify-center text-sm text-white/80">Starting camera…</div>}
        </div>
      )}
    </Modal>
  );
}
