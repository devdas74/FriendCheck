import { useEffect, useState } from "react";
import QRCode from "qrcode";

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
}

/**
 * Generates a standards-compliant QR code entirely client-side as a PNG data URI
 * (rendered via <img> to avoid raw HTML injection). Pairing secrets never leave
 * the device or hit any external QR generation API.
 */
export function QrCodeSvg({
  value,
  size = 200,
  label = "Device pairing QR code",
}: QrCodeSvgProps) {
  const [dataUrl, setDataUrl] = useState<string>("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError(false);

    QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: size,
      color: {
        dark: "#141413",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (error) {
    return (
      <div
        className="flex items-center justify-center rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4 text-center text-xs text-[var(--color-muted)]"
        style={{ width: size, height: size }}
      >
        QR unavailable. Use the pairing code below.
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        className="flex items-center justify-center rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] text-xs text-[var(--color-muted)]"
        style={{ width: size, height: size }}
      >
        Generating QR...
      </div>
    );
  }

  return (
    <div className="inline-block rounded-xl border border-[var(--color-hairline)] bg-white p-2.5 shadow-xs">
      <img
        src={dataUrl}
        width={size}
        height={size}
        alt={label}
        className="block rounded-md"
      />
    </div>
  );
}
