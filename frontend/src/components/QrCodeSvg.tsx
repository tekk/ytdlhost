import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function QrCodeSvg({ value, size = 168 }: { value: string; size?: number }) {
  const [svg, setSvg] = useState<string>("");

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: "svg",
      margin: 1,
      width: size,
      color: {
        dark: "#09090b",
        light: "#ffffff",
      },
    })
      .then((res) => {
        if (active) setSvg(res);
      })
      .catch(() => {
        if (active) setSvg("");
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!svg) return null;
  return (
    <div
      className="inline-block overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 dark:border-zinc-700"
      style={{ width: size + 16, height: size + 16 }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
