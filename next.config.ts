import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only: allow opening the dev server from a phone/tablet on the same Wi-Fi.
  // Without this Next.js blocks the client JS from non-localhost origins, so the
  // page renders but never hydrates (theme toggle, buttons, forms do nothing).
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.16.*.*"],
};

export default nextConfig;
