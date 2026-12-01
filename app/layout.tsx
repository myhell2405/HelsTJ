import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "HelsTJ — Job Tracker",
  description: "Dashboard job tracker pribadi dengan login dan pendaftaran multi-akun.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
