import { Providers } from "@/components/Providers";
import { MobileBottomNav } from "@/components/mobile/MobileBottomNav";
import { getAuthHint } from "@/utils/auth";
import { cn } from "@/utils/cn";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { OG_IMAGE_URL } from "utils/constants";
import { diatypeRoundedMono, ltRemark } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
	title: "Writer",
	description: "Write today, forever",
	appleWebApp: {
		capable: true,
		title: "Writer",
		statusBarStyle: "default",
	},
	openGraph: {
		title: "Writer",
		description: "Write today, forever",
		url: "https://writer.place",
		type: "website",
		images: [
			{
				url: OG_IMAGE_URL,
			},
		],
	},
	twitter: {
		card: "summary_large_image",
		title: "Writer",
		description: "Write today, forever",
		images: [
			{
				url: OG_IMAGE_URL,
			},
		],
	},
};

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
};

const getThemeBootstrapScript = (canUseStoredColors: boolean) => `(() => {
	try {
		const background = ${
			canUseStoredColors
				? 'localStorage.getItem("writer-custom-background-color")'
				: "null"
		};
		const mode = background ? "custom" : "system";
		const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
		const root = document.documentElement;
		root.dataset.themeBootstrapping = "true";
		const clearThemeBootstrapping = () => {
			requestAnimationFrame(() => {
				requestAnimationFrame(() => {
					delete root.dataset.themeBootstrapping;
				});
			});
		};
		const parseHexColor = (value) => {
			const match = value?.match(/^#?([a-fA-F0-9]{6})$/);
			if (!match) return null;
			const hex = match[1];
			return [0, 2, 4].map((offset) =>
				Number.parseInt(hex.slice(offset, offset + 2), 16),
			);
		};
		const setThemeColor = (color) => {
			const selector = 'meta[name="theme-color"]';
			let meta = document.querySelector(selector);
			if (!meta) {
				meta = document.createElement("meta");
				meta.name = "theme-color";
				document.head.append(meta);
			}
			meta.setAttribute("content", color);
		};
		const setRgbChannels = (name, value) =>
			root.style.setProperty(name, value.join(" "));
		const primary = ${
			canUseStoredColors
				? 'parseHexColor(localStorage.getItem("writer-primary-color"))'
				: "null"
		};
		if (primary) {
			setRgbChannels("--color-primary", primary);
			const primaryLuminance =
				0.299 * primary[0] + 0.587 * primary[1] + 0.114 * primary[2];
			const secondaryOffset = primaryLuminance > 128 ? -125 : 75;
			setRgbChannels(
				"--color-secondary",
				primary.map((channel) =>
					Math.min(255, Math.max(0, channel + secondaryOffset)),
				),
			);
		}

		if (mode === "custom") {
			const match = background?.match(/^#?([a-fA-F0-9]{6})$/);
			if (match) {
				const hex = match[1];
				const rgb = [0, 2, 4].map((offset) =>
					Number.parseInt(hex.slice(offset, offset + 2), 16),
				);
				const normalized = rgb.map((channel) => {
					const value = channel / 255;
					return value <= 0.03928
						? value / 12.92
						: ((value + 0.055) / 1.055) ** 2.4;
				});
				const luminance =
					0.2126 * normalized[0] +
					0.7152 * normalized[1] +
					0.0722 * normalized[2];
				const resolved = luminance < 0.45 ? "dark" : "light";
				const foreground = resolved === "dark" ? [255, 255, 255] : [0, 0, 0];
				const mix = (from, to, amount) =>
					from.map((channel, index) =>
						Math.min(255, Math.max(0, Math.round(channel + (to[index] - channel) * amount))),
					);
				const setColor = (name, value) =>
					root.style.setProperty(name, "rgb(" + value.join(" ") + ")");
				const dark = resolved === "dark";
				root.dataset.theme = resolved;
				root.dataset.themeMode = "custom";
				setColor("--color-background", rgb);
				setThemeColor("#" + hex);
				setColor("--color-surface", mix(rgb, foreground, dark ? 0.08 : 0.06));
				setColor("--color-surface-raised", mix(rgb, foreground, dark ? 0.18 : 0.12));
				setColor("--color-surface-overlay", mix(rgb, foreground, dark ? 0.12 : 0.08));
				setColor("--color-foreground", foreground);
				setColor("--color-muted", mix(foreground, rgb, 0.28));
				setColor("--color-muted-strong", mix(foreground, rgb, 0.16));
				setColor("--color-border", mix(rgb, foreground, dark ? 0.2 : 0.18));
				setColor("--color-border-strong", mix(rgb, foreground, dark ? 0.32 : 0.28));
				clearThemeBootstrapping();
				return;
			}
		}
		const resolved = prefersDark ? "dark" : "light";
		root.dataset.theme = resolved;
		root.dataset.themeMode = "system";
		setThemeColor(resolved === "dark" ? "#262626" : "#ffffff");
		clearThemeBootstrapping();
	} catch {}
})();`;

const THEME_BOOTSTRAP_STYLE = `
.text-primary{color:rgb(var(--color-primary))}
.text-secondary{color:rgb(var(--color-secondary))}
:root[data-theme-bootstrapping] *,
:root[data-theme-bootstrapping] *::before,
:root[data-theme-bootstrapping] *::after{transition:none!important}
`;

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const [initialLoggedIn, headerList] = await Promise.all([
		getAuthHint(),
		headers(),
	]);
	const nonce = headerList.get("x-nonce") ?? undefined;

	return (
		<html lang="en" className="min-h-dvh" suppressHydrationWarning>
			<body
				className={cn(
					"flex justify-center",
					ltRemark.variable,
					diatypeRoundedMono.variable,
				)}
			>
				<script
					nonce={nonce}
					suppressHydrationWarning
					// biome-ignore lint/security/noDangerouslySetInnerHtml: static bootstrap string applies stored theme before hydration.
					dangerouslySetInnerHTML={{
						__html: getThemeBootstrapScript(initialLoggedIn),
					}}
				/>
				<style
					nonce={nonce}
					suppressHydrationWarning
					// biome-ignore lint/security/noDangerouslySetInnerHtml: static CSS disables bootstrap-only color transitions.
					dangerouslySetInnerHTML={{
						__html: THEME_BOOTSTRAP_STYLE,
					}}
				/>
				<div className="antialiased w-full grow flex flex-col px-4 pt-4 pb-2 font-serif max-w-7xl">
					<Providers initialLoggedIn={initialLoggedIn}>
						{children}
						<MobileBottomNav />
					</Providers>
				</div>
			</body>
		</html>
	);
}
