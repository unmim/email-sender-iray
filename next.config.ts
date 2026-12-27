import type { NextConfig } from "next";
import { buildSecurityHeaderRules, resolveSecurityEnvironment } from "./src/lib/security-headers";

const securityEnvironment = resolveSecurityEnvironment(process.env);

const nextConfig: NextConfig = {
  async headers() {
    return buildSecurityHeaderRules(securityEnvironment);
  },
};

export default nextConfig;
