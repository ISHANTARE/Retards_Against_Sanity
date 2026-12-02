import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  // @ras/shared is consumed as compiled CommonJS from shared/dist (built by `npm run dev`).
  // transpilePackages lets Next bundle it like first-party code.
  transpilePackages: ['@ras/shared'],
  outputFileTracingRoot: path.resolve(__dirname, '..'),
};

export default nextConfig;
