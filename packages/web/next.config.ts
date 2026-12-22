import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	async rewrites() {
		return {
			beforeFiles: [
				{
					source: "/.well-known/writer-agent.json",
					destination: "/api/discovery/writer-agent",
				},
				{
					source: "/.well-known/x402.json",
					destination: "/api/discovery/x402",
				},
				{
					source: "/.well-known/ai-catalog.json",
					destination: "/api/discovery/ai-catalog",
				},
				{
					source: "/docs.md",
					destination: "/api/docs-markdown",
				},
				{
					source: "/explore.md",
					destination: "/api/explore-markdown",
				},
				{
					source: "/writer/:address/:id(\\d+).md",
					destination: "/api/writer-markdown/:address/:id",
				},
				{
					source: "/writer/:address.md",
					destination: "/api/writer-place-markdown/:address",
				},
			],
		};
	},
};

export default nextConfig;
