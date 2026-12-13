import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Meetly - Video Meetings",
  description: "A full-stack video meeting application",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
