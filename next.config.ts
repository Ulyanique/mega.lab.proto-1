import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite (WASM) и драйвер pg не должны попадать в бандл: их подключает Node как обычные пакеты.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Dev-сервер открывается через preview-домен (*.e2b.app), иначе блокируются HMR-запросы.
  allowedDevOrigins: ["localhost", "127.0.0.1", "[::1]", "*.e2b.app", "*.arena.ai", "*.localhost"],
};

export default nextConfig;
