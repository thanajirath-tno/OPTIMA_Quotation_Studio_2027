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
};

export default nextConfig;
