/**
 * Keeps the finished batches of a run, so that one that failed, was stopped or
 * ended with Obsidian continues from there instead of paying for them again.
 */
import type { TokenUsage } from "./llm/cost";
import type { CoverageGroup } from "./coverage";

export interface ProgressStore {
	load(path: string): Promise<string | null>;
	save(path: string, data: string): Promise<void>;
	remove(path: string): Promise<void>;
}

export interface FinishedBatch {
	notes: string;
	coverage: CoverageGroup;
}

interface Saved {
	/** Everything the notes depend on; any change starts over. */
	fingerprint: string;
	savedAt: number;
	batches: FinishedBatch[];
	/** One entry per answered request, null if it reported no usage. */
	usage: (TokenUsage | null)[];
}

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export async function loadProgress(
	store: ProgressStore,
	path: string,
	fingerprint: string,
): Promise<Pick<Saved, "batches" | "usage"> | null> {
	try {
		const text = await store.load(path);
		if (!text) return null;
		const saved = JSON.parse(text) as Saved;
		if (saved.fingerprint !== fingerprint || Date.now() - saved.savedAt > MAX_AGE_MS) {
			return null;
		}
		return { batches: saved.batches, usage: saved.usage };
	} catch (e) {
		console.warn("slide-autosummarize: unreadable progress, starting over", e);
		return null;
	}
}

/** Never throws: a run must not fail because its backup did. */
export async function saveProgress(
	store: ProgressStore,
	path: string,
	fingerprint: string,
	batches: FinishedBatch[],
	usage: (TokenUsage | null)[],
): Promise<void> {
	const saved: Saved = { fingerprint, savedAt: Date.now(), batches, usage };
	try {
		await store.save(path, JSON.stringify(saved));
	} catch (e) {
		console.warn("slide-autosummarize: could not save progress", e);
	}
}

export async function clearProgress(store: ProgressStore, path: string): Promise<void> {
	try {
		await store.remove(path);
	} catch (e) {
		console.warn("slide-autosummarize: could not remove progress", e);
	}
}
