# Slide Autosummarize

An Obsidian plugin that turns a PDF slide deck into **study-ready Markdown class notes**:
concise notes per slide, LaTeX equations, and only the *relevant* figures — picked by
the LLM with bounding boxes, cropped out of the slide, and embedded.

Works with **Google Gemini** (default), **OpenAI**, **Anthropic Claude**, and **Ollama**
(fully local). Providers are modular — see [Adding a provider](#adding-a-provider).

---

## Install

1. In Obsidian, open **Settings → Community plugins → Browse**.
2. Search for **Slide Autosummarize** → **Install** → **Enable**
   (or start from its [plugin page](https://obsidian.md/plugins?id=slide-autosummarize)).
3. [Set up a provider](#set-up-a-provider): most need an API key, and Gemini's is free to create.

Requires Obsidian 1.4.0 or later. To build it from source, see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Set up a provider

Click the ✨ icon in the left ribbon → **Change provider or API key…**, or open
**Settings → Slide Autosummarize**, and pick a provider.

### Google Gemini (default)

1. Create a free API key at <https://aistudio.google.com/apikey>.
2. Provider: **Google Gemini** → paste the key.
3. Model: pick from the dropdown (`gemini-3.5-flash-lite` is the default) or choose
   **Custom…** and type any model id.

### OpenAI

1. Provider: **OpenAI** → paste your `sk-…` key.
2. Pick a model (`gpt-6-luna` is the default and the cheapest, `gpt-6.3-astra` the strongest) or **Custom…** for another id.

### Anthropic Claude

1. Provider: **Anthropic Claude** → paste your `sk-ant-…` key.
2. Pick a model (`claude-sonnet-5-6` is the default, `claude-haiku-5-5` the cheapest) or **Custom…**.

### Ollama (local, no API key)

1. Install [Ollama](https://ollama.com) and pull a **vision** model, e.g.:

   ```bash
   ollama pull qwen3-vl:8b-instruct
   ```

   Other options: `gemma4`, `qwen3.5`, `molmo3`, or `qwen3-vl:4b-instruct` for less memory. Text-only models work too — turn off
   *Send slide images to the LLM* first.
2. Provider: **Ollama (local)**, base URL `http://localhost:11434/v1`, model `qwen3-vl:8b-instruct`.
3. No key needed.

### Any other OpenAI-compatible endpoint

Provider: **Custom OpenAI-compatible** → set the base URL
(`http://host:port/v1`), an optional API key, and the model id.
Works with vLLM, LM Studio, llama.cpp server, OpenRouter, Mistral, Together, …

---

## Folders

```
NLP/
  Pdf/           your slides (optional: they can also be directly in NLP/)
  References/    your books (optional, you create it)
  Summary/       notes (created for you)
  Attachments/   figures (created for you)
```

The slide folder can also be called `Slides`, `Lectures` and similar. To use the books, turn on
**[Use reference books](#reference-books)** in the settings. You can rename the other folders there.

---

## Use it

1. Put a PDF in your vault.
2. Open it, then either:
   - press `Ctrl/Cmd+P` → **Slide Autosummarize: Summarize active PDF**, or
   - right-click the PDF in the file explorer → **Summarize PDF slides** (or **Summarize with options…** to choose AI
     explanations, figures, books and extra instructions for this PDF), or
   - click the ✨ icon in the left ribbon, which opens a menu with the same options.
3. Watch the progress notice. When it finishes, the note opens automatically.
   Keep Obsidian open until then: the note is written at the end. If a run fails, is stopped or Obsidian
   closes, summarize the same PDF again within 7 days and it continues after the last finished batch.
   Changing a setting that affects the notes, or one of the PDFs, starts over.
   To stop a run, click **Stop** on the notice, or use the ✨ menu or `Ctrl/Cmd+P` → **Stop summarizing**.

The note is saved in a **`Summary`** folder beside the subject's slides, e.g. `NLP/Pdf/lecture.pdf` or
`NLP/lecture.pdf` → `NLP/Summary/lecture.md`, with figures in
`NLP/Attachments/lecture/`.

### What the note contains

```markdown
---
source-pdf: "[[lecture-03.pdf]]"
generated: 2026-10-17T09:12:44.000Z
provider: gemini
model: gemini-3.5-flash-lite
slides: 24
cost-usd: 0.0325
tokens-in: 50000
tokens-out: 7000
---

# lecture-03 — Slide Summary

> Auto-generated class notes from `[[lecture-03.pdf]]` (24 slides) with Google Gemini
> (`gemini-3.5-flash-lite`) on 2026-10-17.
>
> **Cost:** about $0.033 (50,000 tokens in, 7,000 out). Free if your key is on Gemini's free tier.

## What Is Attention? (1)

Notes for page 1 …

## The Policy Gradient (2)

Notes, with math: the loss is $L(\theta) = -\sum_i \log p_\theta(y_i \mid x_i)$

$$
\nabla_\theta L = \mathbb{E}[\nabla_\theta \log p_\theta(y \mid x)]
$$

![[Attachments/lecture-03/lecture-03-p02-fig1.png]]
*attention pattern across heads*
```

- **The cost is at the top**, worked out from the tokens the provider reports and its list
  prices on 2026-12-25. Your bill can differ slightly. Models without a known price, such as
  local ones, only show the tokens.
- **AI explanations**: if a slide asks a question without answering it, or leaves something unclear, the
  model explains it in a box marked **AI**. It uses its own knowledge there, so check anything important.
  You can turn this off in the settings.
- **With reference books**, a line at the end tells which slides got book pages and from where, so you
  can see why a slide has no citations.
- Notes are written like class notes, not slide descriptions, and add a short
  worked example or analogy when it genuinely helps explain a concept.
- Each slide is titled with its own heading taken from the slide, followed by the
  page number — e.g. `## The Chain Rule (12)` — instead of a bare "Slide N".
- Equations are real LaTeX (`$…$` inline, `$$…$$` display) and render in Reading view.
- **Only relevant figures are embedded**, cropped to the figure itself. Full slides
  are never embedded. Figures come from the LLM marking
  `FIGURE [x1,y1,x2,y2] | caption` (0–1000 coordinates) and the plugin cropping
  that region out of the page render. Crops are text-safe: a box is widened to
  include any text run it would slice, and a figure that cannot be captured
  without clipping text is skipped rather than embedded half-cut. A slide whose
  content LaTeX already reproduces in full (e.g. a formula-only slide) gets no
  figure at all.
- Later batches receive the notes written so far, so terminology, notation and
  definitions stay consistent across the whole deck.

---

## Reference books

Slides are often terse. Turn on **Use reference books** and give each subject a
`References` folder with its textbook, lecture script or papers:

```
Thermodynamics/
  lecture-01.pdf
  References/
    thermo-book.pdf
Machine Learning/
  lecture-01.pdf
  References/
    ml-book.pdf
```

Each deck uses the closest `References` folder: next to the PDF, or else in the nearest
parent folder that has one. Books of other subjects are never searched. Books that should
back every deck (e.g. a maths handbook) go in **Books for all subjects**. A deck
with no books at all is summarized from the slides alone.

For each batch of slides, the plugin searches the references and sends only the
best-matching passages to the LLM, which uses them to define and explain what the slides
cover. Statements taken from a reference link to its page, e.g. *(textbook, p. 112)*.
Citations of pages that were not sent to the LLM are removed. A link shows where a
statement should come from, not that it is correct, so check anything important.

**Search methods.** Turn on any combination. With several on, their rankings are merged, so
pages found by more than one come first.

| | Keywords (default) | Table of contents | Embeddings |
|---|---|---|---|
| Matches | Words | Section titles | Meaning, diagrams and formulas |
| Runs | Locally | Your LLM, one request per deck | Google's API; needs a Gemini API key with any LLM provider |
| First use of a book | Instant | Instant | Every page is sent to Google as an image and indexed once |
| Needs | | A built-in table of contents or clear headings | |

With table-of-contents search on, slides that it says no section covers (e.g. a bibliography) are
summarized without book pages, whatever the other methods match.

**Suggested:** keywords + table of contents with any provider, or all three with a Gemini API key.
This comes from a small test (two lectures, one textbook), so use the
[benchmark](bench/README.md) to see what works on your material.

Google's free tier allows about 1000 embedded pages per day, so a large book can take more than
one day to index. An interrupted indexing run resumes where it stopped. If a method fails (e.g. a
used-up quota, or a book without headings), a notice says so and the deck is finished with the
others, or with keywords if none is left.

- With keyword search, references should be in the same language as the slides.
- The LLM receives the text of the matching pages, not their images, so formulas that exist
  only in the book can be garbled. Run OCR on scanned references first.
- With keyword search, slides that are only images are summarized without references.
- Page numbers are PDF page numbers, which can differ from the printed ones.
- Reference PDFs are skipped by *Auto-summarize new PDFs*.

---

## Settings reference

| Setting | What it does |
|---|---|
| **LLM provider** | Gemini / OpenAI / Anthropic / Ollama / Custom. |
| **Model** | Curated dropdown per provider, plus **Custom…** for any model id. |
| **AI explanations** | On by default. Answers questions the slides leave open and explains unclear steps, in boxes marked **AI**. |
| **Embed relevant figures in the note** | Crop LLM-picked figures and embed them. Off = text-only note. |
| **Extra instructions** | Appended to every prompt, e.g. *“Write in Italian, undergraduate level, focus on derivations.”* |
| **Auto-summarize new PDFs** | Summarize every PDF added to the vault automatically. |
| **Use reference books** | Back the notes with passages from your own PDFs and cite the pages. Off by default. See [Reference books](#reference-books). |
| **Book folder name** | Folder holding the books of a subject (default `References`). |
| **Books for all subjects** | Optional extra books for every deck: vault paths of PDFs or folders, one per line. |
| **Search by keywords / table of contents / embeddings** | Any combination; keywords only by default. |
| **Reference text per LLM call** | Max characters of reference passages per batch (default 12000). Lower it for small local models. |
| **Keep notes with each subject** | On by default. A PDF in a folder named like `Pdf`, `Slides` or `Lectures` gets its note in a folder beside that one, any other PDF in a folder next to it. An existing summary folder in either place is used. If a note of yours already has that name, the summary is saved as `<pdf-name> (summary).md`. |
| **Summary folder name** | Default `Summary`. |
| **Figure folder name** | Default `Attachments`, with one folder per note inside. |
| **Output folder** | With *Keep notes with each subject* off: where the Markdown notes go (default `Summaries`), in the same subfolders as the PDFs. Notes made by version 0.1.5 or earlier stay where they are and are updated there. |
| **Image folder** | With *Keep notes with each subject* off: where cropped figures (and optional full renders) are saved. |
| **Send slide images to the LLM** | Multimodal input. Required for figure detection. Turn off for text-only models / to save tokens. |
| **Slides per LLM call** | Batch size (default 3). Lower it if the model truncates output. |
| **Render scale** | Resolution of rendered slides (default 2.0). Higher = sharper crops, more tokens. |
| **Max tokens** | Response cap per batch. |
| **Temperature** | On = omit the parameter and use the provider's own default. |
| **Auto-retry on overload** | Retries per batch on 429/5xx/timeouts, exponential backoff honoring `Retry-After` (default 5, 0 = fail fast). |
| **Fix math for Obsidian** | On by default. Turns formulas between backslash brackets, which Obsidian shows as plain text, into `$…$` and `$$…$$`. |
| **Keep full slide renders** | Also save every rendered slide PNG (not embedded). Off by default. |

---

## Troubleshooting

**“Could not start the PDF engine”** — the pdf.js worker is bundled inside `main.js`
and loaded from a Blob URL, so no network access is needed. If you see this, check the
developer console (`Ctrl+Shift+I`) for the underlying error.

**HTTP 503 / “model is experiencing high demand”** — transient. The plugin retries
automatically with backoff; raise *Auto-retry on overload* if your deck is long.
Switch models if it persists.

**Empty or truncated notes** — lower *Slides per LLM call* (e.g. 1–2) and raise
*Max tokens*.

**No figures in the note** — figures require *Send slide images to the LLM* **and**
*Embed relevant figures*. Text-only models cannot detect figures.

**Wrong crop regions** — the model returned bad coordinates. Lower *Slides per LLM
call* (fewer slides per request = better spatial attention) or use a stronger
vision model.

**Wrong model id** — use **Custom…** and paste the exact id from the provider's docs.

---

## How it works

1. `src/pdf.ts` — extracts text per page with pdf.js and renders each page to PNG.
   If rendering fails, the plugin continues text-only.
2. `src/summarizer.ts` — batches slides, sends text + images + prior notes to the
   provider, then assembles and writes the Markdown note.
3. `src/figures.ts` — parses `FIGURE` lines, converts 0–1000 boxes to pixels,
   crops the PNGs, and swaps the directives for embeds.
4. `src/grounding.ts` — finds the references of a deck, picks passages per batch and turns
   citation markers into page links. The search itself is in `src/retrieval/`.
5. `src/llm/` — one file per API behind a single `LLMProvider` interface.

### Adding a provider

1. Create `src/llm/my-provider.ts` implementing `LLMProvider`
   (`summarizeSlides`, `validateConfig`, `defaultModels`).
2. Register it in `src/llm/factory.ts` (`allProviders()` + `ProviderId`).
3. Add its settings fields to `SummarizerSettings` (`src/summarizer.ts`) and the
   settings tab (`src/settings.ts`).

### Adding a search method

1. Implement `Retriever` (`src/retrieval/types.ts`): rank passages for a batch of slides.
   For another embedding model, implementing `Embedder` (`src/retrieval/embedding.ts`) is enough.
2. Register it in `src/retrieval/factory.ts` and in the dropdown in `src/settings.ts`.
3. Compare it with the others: `npm run bench` (see [bench/README.md](bench/README.md)).

## Privacy

The PDF is processed locally. Slide text, rendered page images and, with reference books on,
matching passages (and, with table-of-contents search, section titles) from your reference PDFs are sent **only** to the provider you configure
(or to your own Ollama server). With embeddings on, images of your slides and of every
reference page also go to Google, whichever provider you use. API keys are stored in the plugin's `data.json` inside your
vault — use a restricted key.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE); copyright notice in [NOTICE](NOTICE).

This program is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later version. If you
distribute a modified version, you must make the source available under the same
license.

Third-party components keep their own licenses: `pdfjs-dist` (Apache-2.0) is bundled
into `main.js`.
