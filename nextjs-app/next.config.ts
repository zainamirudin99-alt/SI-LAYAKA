import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Disable double-effect invocation so imperative SI-LAYAKA client bindings attach exactly once
  reactStrictMode: false,
  poweredByHeader: false,
  // Ensure server-side DOCX templates and CommonJS packages stay unmangled & bundled cleanly on Vercel
  serverExternalPackages: ["pizzip", "docxtemplater", "xlsx", "jsonwebtoken"],
  outputFileTracingIncludes: {
    "/api/rpc": ["./templates/**/*"],
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
  async headers() {
    return [
      {
        // Sensitive dynamic RPC & OAuth endpoints bypass caches completely
        source: "/api/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          },
        ],
      },
      {
        // Document shell revalidates without disabling browser Back-Forward Cache (bfcache)
        source: "/((?!api|_next/static|_next/image).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, max-age=0",
          },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://fonts.googleapis.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:;",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
