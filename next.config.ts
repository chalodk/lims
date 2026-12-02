import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: false,
  },
  experimental: {
    // El middleware copia el body. Sin este tope, una planilla de más de 10 MB llega cortada.
    middlewareClientMaxBodySize: '25mb',
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'mknzstzwhbfoyxzfudfw.supabase.co',
        pathname: '/storage/v1/object/public/images/**',
      },
      {
        protocol: 'https',
        hostname: 'nemachile.cl',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
