import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "MEGA·LAB — лаборатория Ulyanique",
  description: "Единое пространство: узлы, 3D, изображения и процедурная игра — всё из репозиториев Ulyanique.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
