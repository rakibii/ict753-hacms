import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Keep demonstrations and screenshots free of the dev badge.
  devIndicators: false,
  // Do not write AI-agent instruction files into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
