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
  images: {
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
  // The studio reads brand media straight off disk (projects/<slug>/...), so it is
  // served through an API route rather than imported by the bundler.
  experimental: { proxyClientMaxBodySize: "10mb" },
};

export default nextConfig;
