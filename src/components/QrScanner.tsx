import { useEffect, useRef, useState } from "react";

interface QrScannerProps {
  onScan: (value: string) => void;
  onClose: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

type NativeBarcodeDetectorConstructor = new (options: {
  formats: string[];
}) => NativeBarcodeDetector;

export function QrScanner({ onScan, onClose }: QrScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  const onScanRef = useRef(onScan);
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(true);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let cancelled = false;
    let detected = false;
    let lastScanAt = 0;

    const stopCamera = () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      for (const track of streamRef.current?.getTracks() ?? []) {
        track.stop();
      }
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };

    const start = async () => {
      const Detector = (
        window as Window & {
          BarcodeDetector?: NativeBarcodeDetectorConstructor;
        }
      ).BarcodeDetector;

      if (!Detector) {
        setError(
          "QR scanning is not supported by this browser. Use the manual pairing code or paste the QR text instead.",
        );
        setIsStarting(false);
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          "Camera access is unavailable. Use the manual pairing code or paste the QR text instead.",
        );
        setIsStarting(false);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" } },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) throw new Error("Camera preview is unavailable.");
        video.srcObject = stream;
        await video.play();
        setIsStarting(false);

        const detector = new Detector({ formats: ["qr_code"] });
        const scanFrame = async () => {
          if (cancelled || detected || !videoRef.current) return;
          try {
            const now = performance.now();
            if (
              now - lastScanAt >= 200 &&
              videoRef.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
            ) {
              lastScanAt = now;
              const codes = await detector.detect(videoRef.current);
              const value = codes.find((code) => code.rawValue)?.rawValue;
              if (value) {
                detected = true;
                stopCamera();
                onScanRef.current(value);
                return;
              }
            }
          } catch {
            // A transient frame decode failure should not terminate scanning.
          }
          if (!cancelled && !detected) {
            frameRef.current = window.requestAnimationFrame(
              () => void scanFrame(),
            );
          }
        };
        frameRef.current = window.requestAnimationFrame(() => void scanFrame());
      } catch (cause) {
        stopCamera();
        setIsStarting(false);
        setError(
          cause instanceof Error && cause.name === "NotAllowedError"
            ? "Camera permission was denied. Allow camera access or use the manual pairing code."
            : "Could not start the camera. Use the manual pairing code or paste the QR text instead.",
        );
      }
    };

    void start();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, []);

  return (
    <section
      aria-label="Scan device pairing QR code"
      className="space-y-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-[var(--color-ink)]">
          Scan pairing QR code
        </p>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-md px-2 py-1 text-xs font-semibold text-[var(--color-muted)] hover:bg-[var(--color-surface-muted)]"
        >
          Close scanner
        </button>
      </div>
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="max-h-72 w-full rounded-md bg-black object-cover"
      />
      {isStarting && (
        <p className="text-xs text-[var(--color-muted)]">
          Starting camera. Allow access when your browser asks.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--color-crimson-ink)]">
          {error}
        </p>
      )}
      <p className="text-xs text-[var(--color-muted)]">
        Scanning happens on this device. Camera frames are not uploaded. You
        will still need to review the device details and approve the request.
      </p>
    </section>
  );
}
