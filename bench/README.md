# Search benchmark

Compares the ways of searching reference PDFs (`src/retrieval/`) on your own slides and
books. It runs the plugin's own search code, outside Obsidian.

```bash
export GEMINI_API_KEY=…
npm run bench -- --slides "path/to/lecture.pdf" --refs "path/to/References"
```

`--key-from <vault>/.obsidian/plugins/slide-autosummarize/data.json` uses the key saved in the
plugin instead. Without a key only keyword search runs, and nothing new is graded.

| Option | Default | |
|---|---|---|
| `--refs` | | PDF or folder; can be repeated |
| `--batches` | 25 | How many slide batches to sample, evenly spread over the deck |
| `--batch-size` | 3 | Slides per batch; use the plugin's *Slides per LLM call* |
| `--methods` | all three, alone and combined | Methods to compare, separated by commas. Join with `+` to combine, e.g. `keyword,keyword+contents` |
| `--contents-model` | `gemini-3.5-flash-lite` | Model that reads the tables of contents |
| `--judge-model` | `gemini-3.5-flash-lite` | Model that grades the pages |
| `--out` | `bench/results` | Reports, grades and indexes (not committed) |

## How it scores

Each method returns its 5 best pages per batch. The pages of all methods are pooled, shuffled
and graded by a vision model that is not told which method found them: 2 = specifically about
these slides, 1 = related background, 0 = not useful.

- **nDCG@5**: 1.0 means the best pages found by any method, in the best order.
- **Top page useful**: how often the first page is graded 1 or 2.
- **A grade-2 page in top 5**: how often there is a page specifically about the slides.

The 95% interval says whether a difference is more than luck. If it includes 0, there is no
clear winner: add more batches or decks.

## Limits

- Only pages found by some method are graded, so a page every method misses goes unnoticed.
- The judge is a model and can be wrong, and may favour a search model of the same family.
  Check some grades in the report, correct them in the labels file, and rerun to rescore.
- It measures whether the right pages are found, not whether the final notes are better.
