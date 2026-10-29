/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  experimental: {
    // The user store is read with fs at runtime, so ship it with the API functions on Vercel.
    outputFileTracingIncludes: {
      "/api/**": ["./data/users-db.json"],
    },
  },
  async rewrites() {
    return [
      { source: "/collector", destination: "/collector/index.html" },
    ];
  },
  async headers() {
    return [
      {
        source: "/downloads/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, max-age=0" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
}

module.exports = nextConfig
