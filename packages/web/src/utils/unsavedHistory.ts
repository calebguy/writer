const UNSAVED_CHANGES_HISTORY_MARKER = "__writerUnsavedGuard";

export function createUnsavedHistoryState(state: unknown, href: string) {
	return {
		...(state && typeof state === "object" ? state : {}),
		[UNSAVED_CHANGES_HISTORY_MARKER]: href,
	};
}

export function removeUnsavedHistoryEntry(
	history: Pick<History, "state" | "back">,
	href: string,
) {
	if (history.state?.[UNSAVED_CHANGES_HISTORY_MARKER] !== href) return;

	// Pop only our same-page duplicate; a completed route change owns its history.
	history.back();
}
