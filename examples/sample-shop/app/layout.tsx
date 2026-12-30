import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "샘플 상점" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body className="min-h-dvh bg-stone-50 text-stone-900">{children}</body>
    </html>
  );
}
