import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Next 16.5 otherwise writes an AGENTS.md file into the repository on every
  // dev start. Foreman keeps its own documentation in README.md and docs/.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The persistence layer uses Node's built-in `node:sqlite`; it must stay a
  // server-only builtin and never be bundled for the browser.
  serverExternalPackages: [],
};

export default nextConfig;
