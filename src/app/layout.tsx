import type { Metadata } from "next";
import { headers } from "next/headers";
import { ThemeProvider } from "@/lib/theme";
import { SessionProvider } from "@/lib/session-client";
import { Suspense } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Studio — content planner",
  description: "Multi-brand social content calendar, storyboards and production pipeline.",
};

export const dynamic = "force-dynamic";
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") || undefined;
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body><ThemeProvider nonce={nonce}><Suspense fallback={<p role="status" className="px-6 py-16 text-[13.5px] text-ink2">Checking your session…</p>}><SessionProvider>{children}</SessionProvider></Suspense></ThemeProvider></body>
    </html>
  );
}
