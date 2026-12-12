# LLM Research Atlas

Interactive visual exploration of **278,217 large-model research papers** (2017–2026) from OpenAlex.

Four linked views:

- **知识星云 / Knowledge Nebula** — WebGL2 starfield, one paper per star; size/brightness = citations, color = field; time slider, field/subfield filters, in-nebula paper search.
- **主题演化 / Topic Evolution** — Field → Subfield → Topic streamgraph with a paged yearly panel and Chinese topic cards.
- **关键词宇宙 / Keyword Universe** — keyword co-occurrence network with field/year filters.
- **机构 / Institutions** — top-20 institution field distribution and collaboration network.

Static site, no backend. Built with vanilla HTML/CSS/JS, D3 v7 and raw WebGL2.

Data: [OpenAlex](https://openalex.org/) (CC0). The 136MB raw CSV is not included in this repository; only aggregated data needed by the site is committed.

## Run locally

```bash
python3 -m http.server 8765 --bind 127.0.0.1
# open http://127.0.0.1:8765/
```

Do not open `index.html` via `file://` — the nebula fetches binary data and will be blocked by CORS.
