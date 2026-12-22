export const OG_BACKGROUND_URL = "https://www.writer.place/images/OG.png";

export async function loadOgFont(): Promise<ArrayBuffer> {
	const response = await fetch(
		new URL("../app/fonts/lt-remark/LTRemark-Regular.otf", import.meta.url),
	);
	return response.arrayBuffer();
}
