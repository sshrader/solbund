/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The Raydium SDK pulls in a few Node-only modules the browser doesn't need.
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, path: false, os: false };
    }
    return config;
  },
};

export default nextConfig;
