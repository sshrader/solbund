import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "solbund",
  description: "Test launcher for multi-wallet token launches (devnet/mock).",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
