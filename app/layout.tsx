import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {title: "EventPilot AI | Event planning workspace", description: "Plan your event, track expenses, and keep every detail on schedule."};
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>;
}
