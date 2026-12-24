import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Love Letter Studio · Next.js",
  description: "Interactive multilingual love letter portrait studio with WebGL2/Canvas2D rendering.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
