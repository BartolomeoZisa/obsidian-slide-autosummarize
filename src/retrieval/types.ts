/**
 * Searching reference PDFs. A Retriever ranks reference pages for a batch of
 * slides; how it does so (words, embeddings…) is its own business. To add a
 * method: implement Retriever, then register it in createRetriever().
 *
 * Results always name the reference and page, so what is sent to the LLM for a
 * hit (today its text) can change without touching the search methods.
 */
import type { SlideContent } from "../llm/types";

export interface PageText {
	page: number;
	text: string;
}

/** An entry of a book's table of contents. */
export interface Section {
	title: string;
	/** 0 = outermost. */
	level: number;
	page: number;
	/** Page where the next section begins (this one may end on it). */
	endPage: number;
}

export interface Reference {
	path: string;
	basename: string;
	/** Changes whenever the file does; invalidates saved indexes. */
	version: string;
	pages: PageText[];
	/** Empty when the PDF has neither an outline nor headings. */
	sections: Section[];
	readBytes(): Promise<ArrayBuffer>;
}

export interface Passage {
	/** 1-based reference number, used by the LLM to cite ("R1"). */
	ref: number;
	page: number;
	text: string;
}

export interface Retriever {
	/**
	 * Passages relevant to these slides, best first. The whole deck tells what
	 * is specific to the batch and what all slides share.
	 */
	rank(batch: SlideContent[], deck: SlideContent[]): Promise<Passage[]>;
	/**
	 * After rank(): true when the method is sure that the references do not
	 * cover any of these slides, so other methods' matches are left out too.
	 */
	rulesOut?(batch: SlideContent[]): boolean;
}
