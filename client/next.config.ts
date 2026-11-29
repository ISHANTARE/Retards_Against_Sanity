import type { NextConfig } from 'next';
import path from 'path';

const nextConfig: NextConfig = {
  // Transpile the shared workspace package (it exports raw TypeScript)
  transpilePackages: ['@ras/shared'],
  outputFileTracingRoot: path.resolve(__dirname, '..'),
};

export default nextConfig;
