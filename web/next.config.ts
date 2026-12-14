import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Live Soroban/Horizon data — disable Cache Components so API routes stay request-time.
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
