import { describe, expect, test } from "bun:test";
import {
	createUnsavedHistoryState,
	removeUnsavedHistoryEntry,
} from "./unsavedHistory";

const HOME = "https://www.writer.place/home";
const PLACE = "https://www.writer.place/writer/example";

function createHistory() {
	const entries: { href: string; state: unknown }[] = [
		{ href: HOME, state: {} },
		{ href: PLACE, state: { router: "place" } },
	];
	return {
		get href() {
			return entries.at(-1)!.href;
		},
		get state() {
			return entries.at(-1)!.state;
		},
		pushState(state: unknown, href: string) {
			entries.push({ href, state });
		},
		back() {
			if (entries.length > 1) entries.pop();
		},
	};
}

describe("unsaved draft history", () => {
	test("publishing a draft leaves home one Back click away", () => {
		const history = createHistory();
		history.pushState(createUnsavedHistoryState(history.state, PLACE), PLACE);
		removeUnsavedHistoryEntry(history, PLACE);
		history.back();
		expect(history.href).toBe(HOME);
	});

	test("cleanup stays on the Place and preserves its router state", () => {
		const history = createHistory();
		history.pushState(createUnsavedHistoryState(history.state, PLACE), PLACE);
		removeUnsavedHistoryEntry(history, PLACE);
		expect({ href: history.href, state: history.state }).toEqual({
			href: PLACE,
			state: { router: "place" },
		});
	});

	test("repeated drafts do not accumulate same-page history entries", () => {
		const history = createHistory();
		for (let draft = 0; draft < 3; draft++) {
			history.pushState(createUnsavedHistoryState(history.state, PLACE), PLACE);
			removeUnsavedHistoryEntry(history, PLACE);
		}
		history.back();
		expect(history.href).toBe(HOME);
	});

	test("cleanup does not undo navigation even if the router copies the marker", () => {
		const history = createHistory();
		history.pushState(createUnsavedHistoryState(history.state, PLACE), PLACE);
		history.pushState(history.state, HOME);
		removeUnsavedHistoryEntry(history, HOME);
		expect(history.href).toBe(HOME);
	});

	test("cleanup is harmless when there is no guard entry", () => {
		const history = createHistory();
		removeUnsavedHistoryEntry(history, PLACE);
		expect(history.href).toBe(PLACE);
	});

	test("guard state preserves framework history fields without mutating them", () => {
		const state = Object.freeze({ __NA: true, tree: ["writer"] });
		expect(createUnsavedHistoryState(state, PLACE)).toMatchObject(state);
	});
});
