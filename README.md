# LLM Research Atlas

Interactive visual exploration of **278,217 large-model research papers** (2017–2026) from OpenAlex.

The static site lives in `dist/` and is deployed to GitHub Pages by `.github/workflows/pages.yml`.

- 知识星云 / Knowledge Nebula — WebGL2 starfield, one paper per star
- 主题演化 / Topic Evolution — Field → Subfield → Topic streamgraph
- 关键词宇宙 / Keyword Universe — keyword co-occurrence network
- 机构 / Institutions — institution distribution and collaboration network

Data: OpenAlex (CC0). The raw 136MB CSV is not committed; only the aggregated data used by the site is included.
