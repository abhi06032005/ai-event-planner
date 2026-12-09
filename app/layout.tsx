import type { Metadata } from "next";
import { AssistantProvider } from "@/components/assistant/assistant-provider";
import "./globals.css";
import "./product.css";

export const metadata: Metadata = {
  title: "EventPilot AI | Event planning workspace",
  description: "Plan your event, track expenses, and keep every detail on schedule.",
};

export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <AssistantProvider>
          {children}
        </AssistantProvider>
      </body>
    </html>
  );
}
