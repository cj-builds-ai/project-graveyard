# Project Graveyard

[Try Project Graveyard](https://sharpermetrics-wq.github.io/project-graveyard/)

Every abandoned repo deserves a headstone. Type a GitHub username and get a cemetery of the side projects that never made it, with causes of death.

![Demo cemetery](docs/screenshot.png)

- One HTML file, no build step
- No account, no API keys, no AI: causes of death are templates picked from repo metadata
- Download the cemetery as a PNG and share it
- Demo cemetery works offline

## Run it

Open `index.html` in a browser. It can be served as is by GitHub Pages.

## Rules of burial

- "Abandoned" means no push for 6 months, 1 year (default), 2 years or 4 years.
- Forks are ignored.
- The PNG shows up to 12 headstones (most starred, then longest dead). The burial register on the page lists them all.
- Uses GitHub's public API from your browser, which allows 60 requests an hour without login. Up to 300 repos are checked, least recently pushed first.

## Test

`node test.mjs` (needs Node 22+ and Google Chrome). The GitHub API is mocked, so it runs without network.

Part of the series "I Built This Instead of Going to Bed".

MIT licensed.
