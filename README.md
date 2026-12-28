# Slide Autosummarize

**Turn lecture slides into notes you can actually study from.**

Pick a PDF slide deck in your vault and get one Markdown note that covers every slide: the key
points, the formulas, the figures that matter, and answers to the questions the slides leave open.

![A lecture slide about gradient descent on the left. On the right, its note in Obsidian: key points, the formula, the plot from the slide, a link to a textbook page, and a box marked AI that answers the question on the slide.](https://raw.githubusercontent.com/BartolomeoZisa/obsidian-slide-autosummarize/main/docs/images/slide-to-note.png)

*Illustration with a made-up slide.*

## What you get

- 📝 **Notes, not descriptions.** Definitions, results and derivations, slide by slide, under
  headings taken from the slides.
- 🧮 **Real formulas.** Equations are written in LaTeX with the notation of your lecture, so you can
  edit and copy them.
- 🖼️ **Only the figures that matter.** Diagrams, plots and tables are cut out of the slides and put
  next to the notes they belong to.
- 💡 **Answers to open questions.** When a slide asks "Why?" and moves on, the note explains it, in a
  box marked **AI** so you can tell the answer isn't from your lecture.
- 📚 **Backed by your textbook.** Add the course book, and notes can link to the page that explains a
  topic.
- 🗂️ **Everything in its place.** Notes and figures are saved beside the subject's slides as normal
  Markdown and image files, and stay yours without the plugin.

## How to use it

1. Click ✨ in the left ribbon → **Change provider or API key…** and choose your AI provider.
2. Right-click a PDF → **Summarize PDF slides**.
3. The note opens when it's done.

Choose **Summarize with options…** instead to turn AI explanations, figures or books on and off for
one PDF, or to add instructions such as *"Write in Italian"* or *"Focus on the proofs"*.

You can stop a run at any time. If one is interrupted, summarize the same PDF again and it continues
where it left off.

## Use your textbook

Put the book in a `References` folder beside the slides and turn on **Use reference books**:

```
Machine Learning/
  Slides/        your lectures
  References/    your books
  Summary/       notes (created for you)
  Attachments/   figures (created for you)
```

For each part of the lecture, the plugin finds the matching pages, uses them to explain what the
slides only hint at, and links to the page. Each subject uses its own books. How much this adds
depends on how closely the book follows the lecture.
[More about reference books](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/blob/main/docs/guide.md#reference-books)

## Choose your AI

| Provider | |
|---|---|
| **Google Gemini** | The default. You can create an API key for free. |
| **OpenAI** | Needs an API key. |
| **Anthropic Claude** | Needs an API key. |
| **Ollama** | Runs on your own computer: no key and no cost per lecture. |
| **Others** | Any OpenAI-compatible service, such as OpenRouter or LM Studio. |

The plugin is free; you pay your provider for what you use. As an example, a 58-slide lecture cost
about $0.05 with OpenAI's `gpt-6-luna`. The estimated cost is shown at the top of each note.

## Good to know

- **AI makes mistakes.** Check anything important against the slides, especially the **AI** boxes.
- **Figures depend on the model.** Some models cut them out less precisely than others.
- **Privacy:** your slides, and the matching book pages, go only to the provider you choose, or
  nowhere with Ollama. The optional *embeddings* search also sends slides and book pages to Google. API keys are stored in
  your vault, in the plugin's settings file. [Details](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/blob/main/docs/guide.md#privacy)

## Learn more

- [Guide](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/blob/main/docs/guide.md): providers, folders, reference books, all settings and troubleshooting
- [Report a problem or suggest an idea](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/issues)
- [Contribute](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/blob/main/CONTRIBUTING.md)

Free and open source under [GPL-3.0-or-later](https://github.com/BartolomeoZisa/obsidian-slide-autosummarize/blob/main/LICENSE).
