import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  allowedDevOrigins: [
    "**.run.app",
    "*.run.app",
    "**.googleusercontent.com",
    "*.googleusercontent.com",
    "aistudio.google.com",
    "localhost",
    "127.0.0.1",
  ],
  experimental: {
    // Next.js 16 dev mode streams RSC debug chunks over the HMR WebSocket by default;
    // when HMR WebSockets are unavailable (e.g. AI Studio Preview), hydration stalls.
    reactDebugChannel: false,
  },
};

export default nextConfig;
