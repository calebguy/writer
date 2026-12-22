import fontDataUrl from "../src/app/fonts/lt-remark/LTRemark-Regular.otf?inline";
export { default as OG_BACKGROUND_URL } from "../public/images/OG.png?inline";

export async function loadOgFont(): Promise<ArrayBuffer> {
	const encodedFont = fontDataUrl.slice(fontDataUrl.indexOf(",") + 1);
	return Uint8Array.from(atob(encodedFont), (character) =>
		character.charCodeAt(0),
	).buffer;
}
