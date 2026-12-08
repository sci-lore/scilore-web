# SciLore web UI

A small web UI (no build step; styled with Bootstrap 5.3, vendored in `vendor/bootstrap/`, MIT) for SciLore: Inbox, lists by type and project, search, entity card with
metadata, reading status, tags, source, typed links, Markdown note editor with `[[wikilinks]]` preview,
agent proposals (accept), change journal with undo, BibTeX export.

Plain HTML + CSS + one ES module — **no build step**. It is served by the core API
([`scilore` on PyPI](https://pypi.org/project/scilore/)):

```bash
pip install scilore
git clone https://github.com/sci-lore/scilore-web
scilore init ~/SciLore                            # once: create a library
scilore --library ~/SciLore serve --web-dir scilore-web   # → http://127.0.0.1:8765
# or: export SCILORE_WEB_DIR=/path/to/scilore-web && scilore serve
```

To point the UI at an API on another origin, set `window.SCILORE_API = "http://host:port"` before `app.js` loads.

Keyboard: `/` focuses search, `⌘S` / `Ctrl+S` saves the note.

## Roadmap

* graph view of links (F18), venue calendar with deadlines (F13), drag-and-drop PDF attach
* if the UI grows, move to a framework with a build step — the API contract (`/api/*`) stays the same
