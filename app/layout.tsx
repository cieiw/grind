import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Notes", description: "Notas, hábitos e tarefas diárias.", manifest: "/manifest.webmanifest", icons: { icon: "/notes-icon-v3.png", apple: "/notes-icon-v3.png" } };
export const viewport: Viewport = { themeColor: "#0b0e0d" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="pt-BR"><body>{children}</body></html>; }
