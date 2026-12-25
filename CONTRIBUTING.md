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

The [README](README.md#how-it-works) describes the code layout and how to add a provider.

## Pull requests

- Keep each pull request to one change, and explain why it is needed.
- `npm run build` and `npm run lint` must pass without errors or new warnings.
- Commit the rebuilt `main.js`: the directory checks that the release matches the source.
- Update the README when settings or behaviour change.

Contributions are licensed under GPL-3.0-or-later, like the rest of the project.
