# Contributing

Bug reports, ideas and pull requests are welcome.

## Reporting a bug

Open an [issue](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/issues) with your
Obsidian version, platform, provider and model, plus any error from the developer console
(`Ctrl+Shift+I`). Remove API keys and private slide content first.

## Development

```bash
npm install
npm run dev     # rebuild main.js on save
npm run build   # typecheck + production bundle
npm run lint    # official Obsidian lint rules
```

To try a build, copy `main.js`, `manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/slide-autosummarize/` of a test vault and reload Obsidian.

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

## Pull requests

- Keep each pull request to one change, and explain why it is needed.
- `npm run build` and `npm run lint` must pass without errors or new warnings.
- Commit the rebuilt `main.js`: the directory checks that the release matches the source.
- Update the README or [guide](docs/guide.md) when settings or behaviour change.

Contributions are licensed under GPL-3.0-or-later, like the rest of the project.

Third-party components keep their own licenses: `pdfjs-dist` (Apache-2.0) is bundled into `main.js`.
