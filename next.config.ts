import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["mongoose"],
  turbopack: {
    /* This app has its own lockfile next to the Remotion one at the repo root. */
    root: __dirname,
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  experimental: { proxyClientMaxBodySize: "10mb" },
};

export default nextConfig;
