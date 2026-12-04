import type { Metadata, Viewport } from "next";
import "@fontsource-variable/maven-pro";
import "@fontsource-variable/noto-sans-thai";
import "./globals.css";

export const metadata: Metadata = {
  title: "OPTIMA Quotation Studio",
  description: "ระบบจัดทำและจัดเก็บ Quotation และ Invoice ของ OPTIMA Training and Consulting",
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = { themeColor: "#1E3A6E" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th">
      <body className="antialiased">{children}</body>
    </html>
  );
}
