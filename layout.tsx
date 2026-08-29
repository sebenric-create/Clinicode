import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tinta",
  description: "Editor minimalista para escribir y organizar novelas desde el celular.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Tinta", statusBarStyle: "black-translucent" },
  icons: {
    icon: "/icons/tinta-192.png",
    apple: "/icons/tinta-192.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#121212",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
