import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	// Only for scripts/package.mjs, which ships the trimmed dependencies it
	// traces; the Docker image keeps its full node_modules.
	...(process.env.NEXT_STANDALONE === "1" && { output: "standalone" }),
	serverExternalPackages: ["webtorrent"],
	async headers() {
		return [
			{
				source: "/api/:path*",
				headers: [
					{
						key: "Access-Control-Allow-Origin",
						value: "*",
					},
					{
						key: "Access-Control-Allow-Methods",
						value: "GET, POST, PUT, DELETE, OPTIONS",
					},
					{
						key: "Access-Control-Allow-Headers",
						value: "Content-Type, Authorization",
					},
				],
			},
		];
	},
};

export default nextConfig;
