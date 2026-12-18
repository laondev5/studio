import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Studio — content planner",
  description: "Multi-brand social content calendar, storyboards and production pipeline.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
