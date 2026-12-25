/**
 * Benchmark of the reference search methods. See bench/README.md.
 *
 * For a sample of slide batches, every method returns its top pages. The pages
 * of all methods are pooled, shuffled and graded 0–2 by a vision model that is
 * not told which method found them. Grades are cached and can be edited by hand.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createCanvas } from "@napi-rs/canvas";
import esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const K = 5;
const JUDGE_CONCURRENCY = 4;

const { values: args } = parseArgs({
	options: {
		slides: { type: "string" },
		refs: { type: "string", multiple: true },
		methods: {
			type: "string",
			default:
				"keyword,contents,gemini-embedding,keyword+contents,keyword+gemini-embedding,keyword+gemini-embedding+contents",
		},
		batches: { type: "string", default: "25" },
		"batch-size": { type: "string", default: "3" },
		"contents-model": { type: "string", default: "gemini-3.5-flash-lite" },
		"judge-model": { type: "string", default: "gemini-3.5-flash-lite" },
		"key-from": { type: "string" },
		out: { type: "string", default: path.join(ROOT, "bench/results") },
	},
});
if (!args.slides || !args.refs) {
	console.error("Usage: npm run bench -- --slides deck.pdf --refs <pdf or folder> [--refs …]");
	process.exit(2);
}

const apiKey =
	process.env.GEMINI_API_KEY ??
	(args["key-from"]
		? JSON.parse(fs.readFileSync(args["key-from"], "utf8")).geminiApiKey
		: "") ??
	"";
const methods = args.methods.split(",").filter((m) => {
	if (m === "keyword" || apiKey) return true;
	console.warn(`Skipping ${m}: no Gemini API key (set GEMINI_API_KEY or --key-from).`);
	return false;
});

const lib = await loadPlugin();
fs.mkdirSync(args.out, { recursive: true });
const readPdf = (file) => {
	const b = fs.readFileSync(file);
	return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

// 1. Inputs
const deck = await lib.extractPdfSlides(readPdf(args.slides), { renderScale: 2 });
const slides = deck.pages.map((p) => ({
	pageNumber: p.pageNumber,
	text: p.text,
	imageBase64: p.imageBytes && lib.bytesToBase64(p.imageBytes),
	imageMimeType: "image/png",
}));
const size = Number(args["batch-size"]);
const allBatches = [];
for (let i = 0; i < slides.length; i += size) allBatches.push(slides.slice(i, i + size));
const wanted = Math.min(Number(args.batches), allBatches.length);
const batches = Array.from(
	{ length: wanted },
	(_, i) => allBatches[Math.floor((i * allBatches.length) / wanted)],
);

const refFiles = args.refs
	.flatMap((r) =>
		fs.statSync(r).isDirectory()
			? fs.readdirSync(r, { recursive: true }).map((f) => path.join(r, f))
			: [r],
	)
	.filter((f) => /\.pdf$/i.test(f) && path.resolve(f) !== path.resolve(args.slides))
	.sort();
const refs = [];
for (const file of refFiles) {
	const { pages, outline } = await lib.extractPdfSlides(readPdf(file), {
		renderImages: false,
		structure: true,
	});
	refs.push({
		path: path.resolve(file),
		basename: path.basename(file, path.extname(file)),
		version: sha(fs.readFileSync(file)),
		pages: pages.map((p) => ({ page: p.pageNumber, text: p.text })),
		sections: lib.buildSections(outline, pages.map((p) => p.lines ?? [])),
		readBytes: async () => readPdf(file),
	});
}
const totalPages = refs.reduce((n, r) => n + r.pages.length, 0);
console.log(
	`${path.basename(args.slides)}: ${batches.length} of ${allBatches.length} batches, ${refs.length} references, ${totalPages} pages`,
);

// 2. Search with every method
const store = {
	load: async (p) => {
		const f = path.join(args.out, `index-${sha(p)}.json`);
		return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
	},
	save: async (p, data) => fs.writeFileSync(path.join(args.out, `index-${sha(p)}.json`), data),
};
const llm = new lib.GeminiProvider();
const askLlm = (systemPrompt, instructions, deckSlides) =>
	llm.summarizeSlides(
		deckSlides,
		instructions,
		{ apiKey, model: args["contents-model"], maxTokens: 8192, maxRetries: 5 },
		{ systemPrompt, maxTokens: 8192 },
	);
const runs = {};
for (const method of methods) {
	const t0 = performance.now();
	const retriever = await lib.createSearch(method.split("+"), refs, {
		geminiApiKey: apiKey,
		maxRetries: 5,
		store,
		askLlm,
		// A silent fallback would falsify the comparison.
		onFailed: (name, reason) => {
			throw new Error(`${name} failed: ${reason}`);
		},
		onProgress: (label) => console.log(`  ${label}`),
	});
	const t1 = performance.now();
	const results = [];
	for (const batch of batches) results.push(topPages(await retriever.rank(batch, slides)));
	runs[method] = {
		results,
		indexSeconds: (t1 - t0) / 1000,
		searchMs: (performance.now() - t1) / batches.length,
	};
}

// 3. Grade the pooled pages
const labelsFile = path.join(args.out, `labels-${sha(fs.readFileSync(args.slides))}.json`);
const labels = fs.existsSync(labelsFile) ? JSON.parse(fs.readFileSync(labelsFile, "utf8")) : {};
const labelKey = (batch, hit) =>
	`slides ${batch.map((s) => s.pageNumber).join(",")} | ${refs[hit.ref - 1].basename} ${refs[hit.ref - 1].version} p.${hit.page}`;
const pools = batches.map((_, i) => {
	const pool = new Map();
	for (const m of methods) for (const h of runs[m].results[i]) pool.set(`${h.ref}:${h.page}`, h);
	return [...pool.values()];
});
const todo = batches.flatMap((batch, i) => {
	const hits = pools[i].filter((h) => labels[labelKey(batch, h)] === undefined);
	return hits.length ? [{ batch, hits: shuffle(hits, i + 1) }] : [];
});
if (todo.length && apiKey) {
	console.log(`Grading ${todo.reduce((n, t) => n + t.hits.length, 0)} pages in ${todo.length} requests…`);
	const images = await renderHits(todo.flatMap((t) => t.hits));
	const queue = [...todo];
	const failures = [];
	await Promise.all(
		Array.from({ length: JUDGE_CONCURRENCY }, async () => {
			for (let t = queue.shift(); t; t = queue.shift()) {
				try {
					const grades = await judge(t.batch, t.hits.map((h) => images.get(`${h.ref}:${h.page}`)));
					t.hits.forEach((h, j) => (labels[labelKey(t.batch, h)] = grades[j]));
					fs.writeFileSync(labelsFile, JSON.stringify(labels, null, "\t"));
				} catch (e) {
					failures.push(e.message);
				}
			}
		}),
	);
	if (failures.length) console.warn(`${failures.length} grading requests failed: ${failures[0].slice(0, 300)}`);
}

// 4. Score
report();

function topPages(passages) {
	const seen = new Map();
	for (const p of passages) {
		const key = `${p.ref}:${p.page}`;
		if (!seen.has(key)) seen.set(key, { ref: p.ref, page: p.page });
		if (seen.size === K) break;
	}
	return [...seen.values()];
}

async function renderHits(hits) {
	const images = new Map();
	for (let r = 1; r <= refs.length; r++) {
		const pages = [...new Set(hits.filter((h) => h.ref === r).map((h) => h.page))];
		if (!pages.length) continue;
		await lib.renderPdfPages(await refs[r - 1].readBytes(), pages, 1.5, async (n, png) => {
			images.set(`${r}:${n}`, lib.bytesToBase64(png));
		});
	}
	return images;
}

async function judge(batch, pageImages) {
	const image = (data) => ({ inlineData: { mimeType: "image/png", data } });
	const parts = [
		{
			text: `A student is writing notes on the lecture slides below and wants to consult reference pages. Grade EVERY candidate page:
2 = explains, defines or derives something these slides are specifically about
1 = related background that would help only a little
0 = not useful for these slides
Be strict: sharing a general topic or a few words is 0 or 1, not 2.
Reply with a JSON array of ${pageImages.length} integers, in candidate order.`,
		},
	];
	for (const s of batch) {
		parts.push({ text: `SLIDE ${s.pageNumber}` });
		parts.push(s.imageBase64 ? image(s.imageBase64) : { text: s.text });
	}
	pageImages.forEach((img, i) => parts.push({ text: `CANDIDATE ${i + 1}` }, image(img)));
	const res = await lib.fetchWithRetry(
		`https://generativelanguage.googleapis.com/v1beta/models/${args["judge-model"]}:generateContent`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
			body: JSON.stringify({
				contents: [{ role: "user", parts }],
				generationConfig: {
					temperature: 0,
					responseMimeType: "application/json",
					responseSchema: { type: "ARRAY", items: { type: "INTEGER" } },
				},
			}),
		},
		{ providerLabel: "Judge" },
	);
	await lib.throwIfBad(res, "Judge");
	const json = await res.json();
	const grades = JSON.parse((json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(""));
	if (grades.length !== pageImages.length || grades.some((g) => ![0, 1, 2].includes(g))) {
		throw new Error(`unusable grades ${JSON.stringify(grades)}`);
	}
	return grades;
}

function report() {
	const graded = batches
		.map((batch, i) => ({
			batch,
			i,
			grades: pools[i].map((h) => labels[labelKey(batch, h)]),
		}))
		.filter((g) => g.grades.every((x) => x !== undefined));
	const answerable = graded.filter((g) => g.grades.some((x) => x > 0));
	const gain = (g) => 2 ** g - 1;
	const dcg = (gs) => gs.reduce((s, g, j) => s + gain(g) / Math.log2(j + 2), 0);
	const gradesOf = (m, g) => runs[m].results[g.i].map((h) => labels[labelKey(g.batch, h)]);
	const perBatch = Object.fromEntries(
		methods.map((m) => [
			m,
			answerable.map((g) => {
				const ideal = dcg([...g.grades].sort((a, b) => b - a).slice(0, K));
				return dcg(gradesOf(m, g)) / ideal;
			}),
		]),
	);
	const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
	const out = [
		`# ${path.basename(args.slides)}`,
		"",
		`${refs.length} references (${totalPages} pages), ${batches.length} batches of ${size} slides, judge ${args["judge-model"]}.`,
		`${graded.length} batches graded; ${graded.length - answerable.length} of them have no useful page in any method's top ${K} and are left out of the scores.`,
		"",
	];
	if (answerable.length) {
		out.push(`| Method | nDCG@${K} | Top page useful | A grade-2 page in top ${K} | Index (s) | Search (ms/batch) |`, "|---|---|---|---|---|---|");
		for (const m of methods) {
			const first = answerable.map((g) => ((gradesOf(m, g)[0] ?? 0) > 0 ? 1 : 0));
			const any2 = answerable.map((g) => (gradesOf(m, g).includes(2) ? 1 : 0));
			out.push(
				`| ${m} | ${mean(perBatch[m]).toFixed(3)} | ${pct(mean(first))} | ${pct(mean(any2))} | ${runs[m].indexSeconds.toFixed(1)} | ${runs[m].searchMs.toFixed(0)} |`,
			);
		}
		for (let a = 0; a < methods.length; a++) {
			for (let b = a + 1; b < methods.length; b++) {
				const diff = perBatch[methods[b]].map((x, j) => x - perBatch[methods[a]][j]);
				const [lo, hi] = bootstrap(diff);
				const verdict = lo > 0 ? `${methods[b]} is better` : hi < 0 ? `${methods[a]} is better` : "no clear winner";
				out.push(
					"",
					`${methods[b]} vs ${methods[a]}: nDCG difference ${mean(diff).toFixed(3)} (95% interval ${lo.toFixed(3)} to ${hi.toFixed(3)}), better on ${diff.filter((d) => d > 1e-9).length}, worse on ${diff.filter((d) => d < -1e-9).length} of ${diff.length} batches → **${verdict}**.`,
				);
			}
		}
	}
	out.push("", "## Results per batch", "", "Grades in brackets; edit them in the labels file and rerun to rescore.");
	batches.forEach((batch, i) => {
		out.push("", `**Slides ${batch.map((s) => s.pageNumber).join(", ")}**: ${batch.map((s) => s.text.slice(0, 60)).join(" / ")}`);
		for (const m of methods) {
			out.push(
				`- ${m}: ${runs[m].results[i].map((h) => `${refs[h.ref - 1].basename} p.${h.page} [${labels[labelKey(batch, h)] ?? "?"}]`).join(", ") || "nothing found"}`,
			);
		}
	});
	const file = path.join(args.out, `${path.basename(args.slides, ".pdf")}.md`);
	fs.writeFileSync(file, out.join("\n") + "\n");
	console.log("\n" + out.slice(0, out.indexOf("## Results per batch")).join("\n"));
	console.log(`Report: ${file}\nLabels: ${labelsFile}`);
}

function pct(x) {
	return `${Math.round(x * 100)}%`;
}

function random(seed) {
	let s = seed;
	return () => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return s / 2147483648;
	};
}

function shuffle(xs, seed) {
	const rnd = random(seed);
	const out = [...xs];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rnd() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

function bootstrap(xs, rounds = 5000) {
	const rnd = random(42);
	const means = Array.from({ length: rounds }, () => {
		let sum = 0;
		for (let i = 0; i < xs.length; i++) sum += xs[Math.floor(rnd() * xs.length)];
		return sum / xs.length;
	}).sort((a, b) => a - b);
	return [means[Math.floor(rounds * 0.025)], means[Math.floor(rounds * 0.975)]];
}

/** Bundle the plugin's own search code, so the benchmark tests what ships. */
async function loadPlugin() {
	globalThis.window = globalThis;
	globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
	globalThis.cancelAnimationFrame = clearTimeout;
	globalThis.createEl = () => {
		const canvas = createCanvas(1, 1);
		canvas.toBlob = (done) => done(new Blob([canvas.toBuffer("image/png")]));
		return canvas;
	};
	const outfile = path.join(ROOT, "node_modules/.cache/bench/plugin.mjs");
	await esbuild.build({
		stdin: {
			contents: `export * from "./src/pdf"; export * from "./src/retrieval/factory"; export * from "./src/retrieval/contents"; export * from "./src/llm/gemini"; export { fetchWithRetry, throwIfBad } from "./src/llm/types";`,
			resolveDir: ROOT,
		},
		bundle: true,
		format: "esm",
		platform: "node",
		outfile,
		external: ["pdfjs-dist"],
		alias: { obsidian: path.join(ROOT, "bench/obsidian-stub.mjs") },
		logLevel: "error",
	});
	return import(pathToFileURL(outfile));
}
