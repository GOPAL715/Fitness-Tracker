import { useEffect, useRef, useState } from "react";

/**
 * Live barcode scanning via the browser's BarcodeDetector (Chrome/Android), with manual
 * entry as the universal fallback — the caller renders the manual field either way, this
 * component only exists while the camera is open.
 */
type DetectedBarcode = { rawValue?: string };

export function BarcodeScanner({
  onDetected,
  onClose,
}: {
  onDetected: (code: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const stopTracks = () => stream?.getTracks().forEach((track) => track.stop());

    (async () => {
      const Detector = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]> } }).BarcodeDetector;
      if (!Detector) {
        setError("Live scanning is not supported in this browser — type the barcode instead.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      } catch {
        setError("Camera access was denied or is unavailable — type the barcode instead.");
        return;
      }
      if (!videoRef.current || stopped) {
        stopTracks();
        return;
      }
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => undefined);
      const detector = new Detector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39"] });
      const tick = async () => {
        if (stopped || !videoRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const code = codes?.[0]?.rawValue;
          if (code) {
            stopped = true;
            stopTracks();
            onDetected(String(code));
            return;
          }
        } catch {
          // A frame the detector cannot read yet is not an error; keep looking.
        }
        timer = setTimeout(tick, 300);
      };
      void tick();
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stopTracks();
    };
  }, [onDetected]);

  return (
    <div style={{ marginBottom: 12 }}>
      <video ref={videoRef} muted playsInline style={{ width: "100%", borderRadius: 10, background: "var(--bg)" }} />
      {error && <p className="form-error" role="alert"><span>{error}</span></p>}
      <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} style={{ marginTop: 8 }}>
        Close scanner
      </button>
    </div>
  );
}
