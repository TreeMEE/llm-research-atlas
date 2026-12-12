(() => {
  'use strict';

  /* ---------------- hash router ---------------- */
  const ROUTES = ['nebula', 'topics', 'keywords', 'institutions'];
  const TITLES = {
    nebula: '知识星云',
    topics: '主题演化',
    keywords: '关键词宇宙',
    institutions: '机构',
  };
  const sections = {};
  ROUTES.forEach(r => { sections[r] = document.getElementById('route-' + r); });
  const tabs = Array.from(document.querySelectorAll('.tabs a'));
  const main = document.getElementById('main');

  function currentRoute() {
    const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
    return ROUTES.includes(raw) ? raw : 'nebula';
  }

  function ensureNebula() {
    const f = document.getElementById('nebula-frame');
    if (f && !f.src) f.src = f.dataset.src;
  }

  function render() {
    const r = currentRoute();
    ROUTES.forEach(k => { sections[k].hidden = k !== r; });
    tabs.forEach(a => a.classList.toggle('active', a.dataset.route === r));
    document.title = TITLES[r] + ' · LLM Research Atlas';
    if (r === 'nebula') ensureNebula();
    const sec = sections[r];
    if (sec && sec.classList.contains('page')) sec.scrollTop = 0;
    main.scrollTop = 0;
  }

  window.addEventListener('hashchange', render);
  if (!location.hash) history.replaceState(null, '', '#/nebula');
  render();

  /* ---------------- skeleton networks ---------------- */
  const NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#262277', '#3a4a9e', '#4f6fb8', '#678ec9', '#8fa7cc', '#b79bc9', '#c9a0c8', '#d9a8cf', '#f2b8d5', '#ffcee3'];

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function el(name, attrs) {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  function drawNetwork(svg, labels, opts) {
    if (!svg) return;
    const W = 900, H = opts.height || 430;
    svg.innerHTML = '';
    const rnd = mulberry32(opts.seed || 7);
    const cx = W / 2, cy = H / 2;
    const nodes = labels.map((label, i) => {
      const a = i * 2.399963 + (rnd() - 0.5) * 0.5;
      const band = i % 4;
      const r = (opts.inner || 70) + band * (opts.step || 38) + rnd() * 22;
      return {
        label,
        x: cx + Math.cos(a) * r * (opts.sx || 1.55),
        y: cy + Math.sin(a) * r * (opts.sy || 0.86),
        r: 2.6 + rnd() * 2.6 + (i % 5 === 0 ? 2.4 : 0),
        color: PALETTE[i % PALETTE.length],
      };
    });
    // links: each node to its 2 nearest neighbours, plus a few longer bridges
    const edges = new Set();
    for (let i = 0; i < nodes.length; i++) {
      const dists = nodes.map((n, j) => ({ j, d: Math.hypot(n.x - nodes[i].x, n.y - nodes[i].y) }))
        .filter(o => o.j !== i).sort((a, b) => a.d - b.d);
      dists.slice(0, 2).forEach(({ j }) => {
        const key = i < j ? i + '-' + j : j + '-' + i;
        edges.add(key);
      });
    }
    for (let k = 0; k < Math.max(3, Math.floor(nodes.length / 4)); k++) {
      const i = Math.floor(rnd() * nodes.length), j = Math.floor(rnd() * nodes.length);
      if (i !== j) edges.add(i < j ? i + '-' + j : j + '-' + i);
    }
    edges.forEach(key => {
      const [i, j] = key.split('-').map(Number);
      const a = nodes[i], b = nodes[j];
      const strong = Math.abs(i - j) === 1 || (i + j) % 7 === 0;
      svg.appendChild(el('line', {
        x1: a.x.toFixed(1), y1: a.y.toFixed(1), x2: b.x.toFixed(1), y2: b.y.toFixed(1),
        class: 'net-edge' + (strong ? ' strong' : ''),
      }));
    });
    nodes.forEach(n => {
      const c = el('circle', { cx: n.x.toFixed(1), cy: n.y.toFixed(1), r: n.r.toFixed(1) });
      c.setAttribute('fill', n.color);
      c.setAttribute('opacity', '0.78');
      c.setAttribute('class', 'net-node');
      c.style.color = n.color;
      svg.appendChild(c);
      const anchor = n.x > cx + 40 ? 'start' : n.x < cx - 40 ? 'end' : 'middle';
      const dx = anchor === 'start' ? n.r + 4 : anchor === 'end' ? -(n.r + 4) : 0;
      const t = el('text', {
        x: (n.x + dx).toFixed(1), y: (n.y + 3.2).toFixed(1),
        class: 'net-label' + (n.r > 4.5 ? ' big' : ''),
        'text-anchor': anchor,
      });
      t.textContent = n.label;
      svg.appendChild(t);
    });
  }

  /* 关键词宇宙、机构均已改为独立模块（keywords.js / institutions.js），
     原 #kw-net、#inst-net 占位网络调用已删除。 */

  /* ---------------- keyboard shortcuts 1—5 ---------------- */
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= ROUTES.length) location.hash = '#/' + ROUTES[n - 1];
  });
})();
