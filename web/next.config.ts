import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "luxebeau-media.ajayioba2000.workers.dev",
      },
    ],
  },
  // Serves the API from the site's own domain so the browser keeps the session
  // cookie. Off (API_ORIGIN empty) once the API has an address on our domain.
  async rewrites() {
    const api = process.env.API_ORIGIN;
    return api ? [{ source: "/api/v1/:path*", destination: `${api}/api/v1/:path*` }] : [];
  },
  async redirects() {
    return [
      { source: "/login", destination: "/dashboard", permanent: false },
      { source: "/signup", destination: "/register", permanent: false },
      { source: "/admin", destination: "/dashboard/admin", permanent: false },
      { source: "/seller", destination: "/dashboard/seller", permanent: false },
      { source: "/artisan", destination: "/dashboard/artisan", permanent: false },
      { source: "/escrow", destination: "/dashboard/escrow", permanent: false },
      { source: "/store", destination: "/shop", permanent: false },
      { source: "/checkout", destination: "/cart", permanent: false },
      { source: "/cart/checkout", destination: "/cart", permanent: false },
    ];
  },
};

export default nextConfig;
