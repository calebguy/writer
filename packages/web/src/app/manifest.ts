import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
	return {
		name: "Writer",
		short_name: "Writer",
		description: "Write today, forever",
		start_url: "/home",
		display: "standalone",
		background_color: "#262626",
		theme_color: "#262626",
		icons: [
			{
				src: "/apple-icon.png",
				sizes: "180x180",
				type: "image/png",
			},
		],
	};
}
