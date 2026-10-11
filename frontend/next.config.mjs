/** @type {import('next').NextConfig} */
const backendBase = process.env.BACKEND_PROXY_TARGET || 'http://127.0.0.1:8000';

const nextConfig = {
  reactStrictMode: true,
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
