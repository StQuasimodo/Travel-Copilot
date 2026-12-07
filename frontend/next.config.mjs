/** @type {import('next').NextConfig} */
const backendBase = process.env.BACKEND_PROXY_TARGET || 'http://127.0.0.1:8000';

const nextConfig = {
  distDir: process.env.TRAVEL_DESKTOP_BUILD === '1' ? '.next-desktop' : '.next',
  reactStrictMode: true,
  // 备份正文上限16 MiB；代理多留1 MiB，让后端能明确返回413而非截断文件。
  experimental: { middlewareClientMaxBodySize: 17 * 1024 * 1024 },
  // 把 /api/* 代理到 FastAPI，浏览器只需访问前端端口，因此不依赖 CORS。
  // 直接指定 NEXT_PUBLIC_API_BASE 时前端会绕过该代理直连后端。
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendBase}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
