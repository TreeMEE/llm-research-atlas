/* ============ 关键词宇宙 · KEYWORD UNIVERSE ============
   数据：data/keywords-data.js（window.KEYWORD_DATA，构建脚本 tools/build_keywords.py）
   依赖：vendor/d3.min.js（D3 v7，本地） */
(() => {
  'use strict';
  const root = document.getElementById('kwRoot');
  if (!root) return;
  const D = window.KEYWORD_DATA;
  if (!D || !D.nodes || !D.links) {
    root.innerHTML = '<div class="kw-error">关键词数据加载失败：请确认 <code>site/data/keywords-data.js</code> 存在，并通过本地 HTTP 打开网站。</div>';
    return;
  }

  const YEARS = D.years;
  const FIELDS = D.fields;
  const YT = D.stats.yearTotals;
  const NY = YEARS.length;

  /* ---------- 配色：沿 #FFCEE3 → #678EC9 → #262277 插值，i=0 最深 ---------- */
  const ANCHORS = ['#FFCEE3', '#678EC9', '#262277'];
  const rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const A = ANCHORS.map(rgb);
  function grad(t) {
    const x = Math.max(0, Math.min(1, t)) * 2;
    const i = x < 1 ? 0 : 1, f = x - i;
    const c = A[i].map((v, k) => Math.round(v + (A[i + 1][k] - v) * f));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  /* 节点色：沿同一条渐变按频次排名着色（核心深靛 → 边缘粉），
     避免单一领域占比过高导致整网同色 */
  const nodeColor = (rank, n) => grad(1 - Math.pow(rank / Math.max(1, n - 1), .9));

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => n.toLocaleString('en-US');
  const sum = a => a.reduce((s, v) => s + v, 0);

  /* ---------- 状态 ---------- */
  const state = { topN: 150, th: 50, y0: 0, y1: NY - 1, field: -1, layout: 'force' };
  let view = { nodes: [], links: [], wmax: 1 };
  let adj = new Map();
  const posCache = new Map();
  let stickyId = null, hoverId = null;
  let sim = null;

  /* ---------- DOM ---------- */
  const $ = id => document.getElementById(id);
  const chartBody = $('kwChartBody');
  const tooltip = $('kwTooltip');
  const info = $('kwInfo');
  const statsEl = $('kwStats');
  const searchInput = $('kwSearchInput');
  const suggest = $('kwSuggest');
  const riseList = $('kwRise');
  const yearFrom = $('kwYearFrom'), yearTo = $('kwYearTo');

  const svg = d3.select('#kwSvg');
  const gZoom = svg.append('g');
  const gLinks = gZoom.append('g');
  const gNodes = gZoom.append('g');
  let linkSel = gLinks.selectAll('line');
  let nodeSel = gNodes.selectAll('g');

  const zoom = d3.zoom().scaleExtent([.3, 6]).on('zoom', e => gZoom.attr('transform', e.transform));
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', e => { if (e.target === svg.node()) clearSticky(); });

  const dims = () => {
    const r = chartBody.getBoundingClientRect();
    return [Math.max(320, r.width), Math.max(280, r.height)];
  };

  /* ---------- 视图构建（年份 / 领域 / TopN / 阈值 全部在前端按预聚合数据过滤） ---------- */
  function buildView() {
    const { y0, y1, topN, th, field } = state;
    const cand = [];
    D.nodes.forEach((n, i) => {
      const f = sum(n.years.slice(y0, y1 + 1));
      if (f <= 0) return;
      if (field >= 0 && n.field !== field) return;
      cand.push({ i, f, n });
    });
    cand.sort((a, b) => b.f - a.f || a.i - b.i);
    const keep = cand.slice(0, topN);
    const keepSet = new Set(keep.map(k => k.i));
    const fmax = keep.length ? keep[0].f : 1;
    const radius = f => 3.5 + 26 * Math.sqrt(f / fmax);
    const [W, H] = dims();
    const nodes = keep.map((k, rank) => {
      const p = posCache.get(k.i);
      const a = rank * 2.399963;
      const rr = 40 + (rank % 7) * 26;
      return {
        id: k.i, name: k.n.name, freq: k.f, field: k.n.field,
        years: k.n.years, co: k.n.co, papers: k.n.papers,
        r: radius(k.f), color: nodeColor(rank, keep.length),
        x: p ? p.x : W / 2 + Math.cos(a) * rr * 1.5,
        y: p ? p.y : H / 2 + Math.sin(a) * rr * .85,
        vx: p ? p.vx : 0, vy: p ? p.vy : 0,
      };
    });
    const links = [];
    D.links.forEach(l => {
      if (!keepSet.has(l[0]) || !keepSet.has(l[1])) return;
      const w = sum(l.slice(3 + y0, 4 + y1));
      if (w < th) return;
      links.push({ source: l[0], target: l[1], w });
    });
    const wmax = links.reduce((m, l) => Math.max(m, l.w), 1);
    view = { nodes, links, wmax, fmax };
    adj = new Map(nodes.map(n => [n.id, new Set()]));
    links.forEach(l => { adj.get(l.source).add(l.target); adj.get(l.target).add(l.source); });
  }

  const linkW = l => .5 + 2.8 * Math.sqrt(l.w / view.wmax);
  const linkO = l => .07 + .28 * Math.sqrt(l.w / view.wmax);

  /* ---------- 渲染 ---------- */
  function render() {
    linkSel = gLinks.selectAll('line').data(view.links, l => (l.source.id != null ? l.source.id : l.source) + '-' + (l.target.id != null ? l.target.id : l.target));
    linkSel.exit().remove();
    linkSel = linkSel.enter().append('line').attr('class', 'kw-link')
      .on('mouseenter', (e, l) => showLinkTip(e, l))
      .on('mousemove', moveTip)
      .on('mouseleave', hideTip)
      .merge(linkSel)
      .attr('stroke-width', linkW)
      .attr('stroke-opacity', linkO);

    nodeSel = gNodes.selectAll('g.kw-node').data(view.nodes, d => d.id);
    nodeSel.exit().remove();
    const enter = nodeSel.enter().append('g').attr('class', 'kw-node');
    enter.append('circle').attr('class', 'body');
    enter.append('text').attr('text-anchor', 'middle');
    nodeSel = enter.merge(nodeSel);
    nodeSel.select('circle.body')
      .attr('r', d => d.r)
      .attr('fill', d => d.color)
      .attr('fill-opacity', .92);
    nodeSel.select('text')
      .attr('font-size', d => labelFS(d))
      .style('display', 'none')
      .text(d => d.name);
    nodeSel
      .call(d3.drag().clickDistance(4)
        .on('start', (e, d) => { hideTip(); if (!e.active) sim.alphaTarget(.22).restart(); d.fx = d.x; d.fy = d.y; })
        .on('drag', (e, d) => { d.fx = e.x; d.fy = e.y; })
        .on('end', (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; scheduleLabels(500); }))
      .on('mouseenter', (e, d) => { hoverId = d.id; if (stickyId == null) applyFocus(d.id); showNodeTip(e, d); })
      .on('mousemove', moveTip)
      .on('mouseleave', () => { hoverId = null; hideTip(); if (stickyId == null) applyFocus(null); })
      .on('click', (e, d) => { e.stopPropagation(); stickyId = d.id; applyFocus(d.id); openInfo(d); pulse(d); });

    let empty = chartBody.querySelector('.kw-empty');
    if (!view.nodes.length) {
      if (!empty) {
        empty = document.createElement('div');
        empty.className = 'kw-empty';
        chartBody.appendChild(empty);
      }
      empty.textContent = '当前筛选下没有可显示的关键词：请放宽共现阈值、年份范围或领域筛选。';
    } else if (empty) empty.remove();
  }

  /* ---------- 力导向 / 聚类布局 ---------- */
  function centroids() {
    const [W, H] = dims();
    const R = Math.min(W, H) * .33;
    return FIELDS.map((_, i) => {
      const a = i / FIELDS.length * 2 * Math.PI - Math.PI / 2;
      return [W / 2 + Math.cos(a) * R * 1.25, H / 2 + Math.sin(a) * R * .9];
    });
  }
  function startSim(first) {
    if (sim) sim.stop();
    const [W, H] = dims();
    const C = centroids();
    const cluster = state.layout === 'cluster';
    sim = d3.forceSimulation(view.nodes)
      .force('link', d3.forceLink(view.links).id(d => d.id)
        .distance(l => 55 + 95 * (1 - Math.sqrt(l.w / view.wmax)))
        .strength(cluster ? .05 : .22))
      .force('charge', d3.forceManyBody().strength(cluster ? -70 : -135))
      .force('collide', d3.forceCollide().radius(d => d.r + 3).strength(.9))
      .force('x', d3.forceX(d => cluster ? C[d.field][0] : W / 2).strength(cluster ? .17 : .05))
      .force('y', d3.forceY(d => cluster ? C[d.field][1] : H / 2).strength(cluster ? .17 : .06))
      .velocityDecay(.36)
      .alpha(first ? 1 : .65)
      .on('tick', () => {
        linkSel
          .attr('x1', l => l.source.x).attr('y1', l => l.source.y)
          .attr('x2', l => l.target.x).attr('y2', l => l.target.y);
        nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
        view.nodes.forEach(n => posCache.set(n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy }));
      })
      .on('end', () => { placeLabels(); });
  }
  let labelTimer = null;
  function scheduleLabels(ms) {
    clearTimeout(labelTimer);
    labelTimer = setTimeout(placeLabels, ms);
  }

  /* ---------- 标签防碰撞放置（布局稳定后计算一次） ---------- */
  const labelFS = d => Math.max(9.5, Math.min(15, 6 + d.r * .34));
  let labelPlace = new Map();
  let labelPass = 0;
  function placeLabels() {
    const boxes = [];
    const order = [...view.nodes].sort((a, b) => b.r - a.r);
    const placed = new Map();
    order.forEach(d => {
      let pick = null;
      if (d.r >= 7.5) {
        const fs = labelFS(d), w = d.name.length * fs * .52, h = fs + 2;
        const cands = [
          [-w / 2, -(d.r + 6) - h],
          [d.r + 5, -h / 2],
          [-w / 2, d.r + 6],
          [-(d.r + 5) - w, -h / 2],
        ];
        for (const [ox, oy] of cands) {
          const bx = [d.x + ox, d.y + oy, d.x + ox + w, d.y + oy + h];
          let bad = boxes.some(b => bx[0] < b[2] && b[0] < bx[2] && bx[1] < b[3] && b[1] < bx[3]);
          if (!bad) bad = view.nodes.some(n => n.id !== d.id && n.r >= 5 &&
            bx[0] < n.x + n.r && n.x - n.r < bx[2] && bx[1] < n.y + n.r && n.y - n.r < bx[3]);
          if (!bad) { pick = [ox, oy, h]; boxes.push(bx); break; }
        }
      }
      placed.set(d.id, pick);
    });
    labelPlace = placed;
    syncLabels(null);
    labelPass++;
    if (sim && sim.alpha() > .03 && labelPass < 6) scheduleLabels(1200);
  }
  function syncLabels(set) {
    nodeSel.select('text').each(function (d) {
      const p = labelPlace.get(d.id);
      const el = d3.select(this);
      if (p) {
        el.style('display', null).attr('x', p[0]).attr('y', p[1] + p[2] - 2);
      } else if (set && set.has(d.id)) {
        const fs = labelFS(d);
        el.style('display', null)
          .attr('x', -(d.name.length * fs * .52) / 2)
          .attr('y', -(d.r + 8));
      } else {
        el.style('display', 'none');
      }
    });
  }

  /* ---------- 高亮 ---------- */
  function applyFocus(id) {
    const set = id == null ? null : new Set([id, ...(adj.get(id) || [])]);
    nodeSel
      .classed('dim', d => !!set && !set.has(d.id))
      .classed('hi', d => !!set && d.id === id);
    syncLabels(set);
    linkSel
      .classed('dim', l => !!set && l.source.id !== id && l.target.id !== id)
      .classed('hi', l => !!set && (l.source.id === id || l.target.id === id));
  }
  function clearSticky() {
    stickyId = null;
    applyFocus(hoverId);
  }
  function pulse(d) {
    const g = nodeSel.filter(n => n.id === d.id);
    g.append('circle').attr('class', 'kw-pulse').attr('r', d.r + 3);
    setTimeout(() => g.selectAll('.kw-pulse').remove(), 1600);
  }

  /* ---------- tooltip ---------- */
  function sparkSVG(d) {
    const w = 168, h = 26, bw = w / NY - 2;
    const shares = d.years.map((v, i) => YT[i] ? v / YT[i] : 0);
    const mx = Math.max(...shares, 1e-9);
    let bars = '';
    shares.forEach((s, i) => {
      const bh = Math.max(1.5, s / mx * (h - 2));
      const inR = i >= state.y0 && i <= state.y1;
      bars += `<rect x="${(i * (w / NY) + 1).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="1" fill="${inR ? d.color : '#dcd8e4'}"></rect>`;
    });
    return `<div class="kw-tt-spark"><svg width="${w}" height="${h}">${bars}</svg><div class="cap"><span>${YEARS[0]}</span><span>年内占比</span><span>${YEARS[NY - 1]}</span></div></div>`;
  }
  function showNodeTip(e, d) {
    const spanTotal = sum(YT.slice(state.y0, state.y1 + 1));
    const share = spanTotal ? (d.freq / spanTotal * 100) : 0;
    const co = (d.co || []).slice(0, 3).map(([bi, w]) =>
      `<div><span>${esc(D.nodes[bi].name)}</span><span>${fmt(w)}</span></div>`).join('');
    tooltip.innerHTML =
      `<div class="kw-tt-name">${esc(d.name)}</div>` +
      `<div class="kw-tt-field">${esc(FIELDS[d.field].name)} · ${esc(FIELDS[d.field].label)}</div>` +
      `<div class="kw-tt-big">${fmt(d.freq)}<small>篇 · 所选年份</small></div>` +
      `<div class="kw-tt-sub">占区间论文 ${share < 0.1 ? '<0.1' : share.toFixed(1)}%</div>` +
      (co ? `<div class="kw-tt-co"><h5>Top 共现词 · 全部年份</h5>${co}</div>` : '') +
      sparkSVG(d);
    tooltip.classList.add('show');
    moveTip(e);
  }
  function showLinkTip(e, l) {
    tooltip.innerHTML =
      `<div class="kw-tt-name">${esc(l.source.name)} × ${esc(l.target.name)}</div>` +
      `<div class="kw-tt-big">${fmt(l.w)}<small>次共现 · 所选年份</small></div>`;
    tooltip.classList.add('show');
    moveTip(e);
  }
  function moveTip(e) {
    if (!tooltip.classList.contains('show')) return;
    const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    let x = e.clientX + 16, y = e.clientY + 16;
    if (x + w > window.innerWidth - 8) x = e.clientX - 16 - w;
    if (y + h > window.innerHeight - 8) y = e.clientY - 16 - h;
    tooltip.style.left = Math.max(8, x) + 'px';
    tooltip.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { tooltip.classList.remove('show'); }

  /* ---------- 详情卡 ---------- */
  function openInfo(d) {
    const ys = d.years.slice(state.y0, state.y1 + 1);
    const peak = YEARS[state.y0 + ys.indexOf(Math.max(...ys))];
    $('kwInfoKicker').textContent = FIELDS[d.field].name + ' · KEYWORD';
    $('kwInfoName').textContent = d.name;
    $('kwInfoMeta').textContent = `${fmt(d.freq)} 篇论文 · 主导领域 ${FIELDS[d.field].name} · 峰值年份 ${peak}`;
    const nb = view.links
      .filter(l => l.source.id === d.id || l.target.id === d.id)
      .map(l => ({ o: l.source.id === d.id ? l.target : l.source, w: l.w }))
      .sort((a, b) => b.w - a.w).slice(0, 8);
    const mx = nb.length ? nb[0].w : 1;
    $('kwInfoCo').innerHTML = nb.length ? nb.map(x =>
      `<div class="kw-co-row"><span class="nm">${esc(x.o.name)}</span><span class="tr"><i style="width:${(x.w / mx * 100).toFixed(1)}%"></i></span><span class="ct">${fmt(x.w)}</span></div>`).join('')
      : '<div class="kw-co-row"><span class="nm" style="color:#9a9aab">当前视图内无共现边</span></div>';
    $('kwInfoPapers').innerHTML = (d.papers || []).map((p, i) => {
      const [title, year, cited, doi] = p;
      const link = doi ? ` · <a href="${esc(doi)}" target="_blank" rel="noopener">DOI</a>` : '';
      return `<li><span class="p-rank">${i + 1}</span><div><div class="p-title">${esc(title)}</div><div class="p-meta">${year} · 被引 ${fmt(cited)}${link}</div></div></li>`;
    }).join('') || '<li><span class="p-rank">–</span><div class="p-title" style="color:#9a9aab">暂无代表作</div></li>';
    info.hidden = false;
  }
  $('kwInfoClose').addEventListener('click', () => { info.hidden = true; clearSticky(); });

  /* ---------- 搜索定位 ---------- */
  let sugItems = [], sugAct = -1;
  function renderSuggest(q) {
    if (!q) { suggest.hidden = true; sugItems = []; return; }
    sugItems = view.nodes.filter(n => n.name.toLowerCase().includes(q)).slice(0, 8);
    sugAct = sugItems.length ? 0 : -1;
    suggest.innerHTML = sugItems.length ? sugItems.map((n, i) =>
      `<button data-i="${i}" class="${i === sugAct ? 'act' : ''}"><span class="sw" style="background:${n.color}"></span><span class="nm">${esc(n.name)}</span><span class="fq">${fmt(n.freq)}</span></button>`).join('')
      : '<div class="none">当前视图内无匹配，可调整 Top N / 领域 / 年份筛选</div>';
    suggest.hidden = false;
  }
  searchInput.addEventListener('input', () => renderSuggest(searchInput.value.trim().toLowerCase()));
  searchInput.addEventListener('focus', () => { if (searchInput.value.trim()) renderSuggest(searchInput.value.trim().toLowerCase()); });
  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') { suggest.hidden = true; searchInput.blur(); return; }
    if (!sugItems.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugAct = (sugAct + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      suggest.querySelectorAll('button').forEach((b, i) => b.classList.toggle('act', i === sugAct));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickSuggest(sugItems[Math.max(0, sugAct)]);
    }
  });
  suggest.addEventListener('mousedown', e => {
    const b = e.target.closest('button[data-i]');
    if (b) { e.preventDefault(); pickSuggest(sugItems[+b.dataset.i]); }
  });
  document.addEventListener('click', e => { if (!e.target.closest('.kw-search')) suggest.hidden = true; });
  function pickSuggest(n) {
    if (!n) return;
    suggest.hidden = true;
    searchInput.value = n.name;
    locate(n);
  }
  function locate(n) {
    stickyId = n.id;
    applyFocus(n.id);
    openInfo(n);
    pulse(n);
    const [W, H] = dims();
    const k = 1.7;
    const t = d3.zoomIdentity.translate(W / 2 - k * n.x, H / 2 - k * n.y).scale(k);
    svg.transition().duration(650).call(zoom.transform, t);
  }

  /* ---------- 近两年升温榜 ---------- */
  function renderRise() {
    const Tr = YT[8] + YT[9], Te = sum(YT.slice(0, 8));
    const rows = [];
    view.nodes.forEach(n => {
      const recent = n.years[8] + n.years[9];
      if (recent < 200) return;
      const early = sum(n.years.slice(0, 8));
      const sr = recent / Tr, se = early / Te;
      const ratio = se > 0 ? sr / se : Infinity;
      if (ratio < 1.3) return;
      rows.push({ n, ratio });
    });
    rows.sort((a, b) => b.ratio - a.ratio);
    const top = rows.slice(0, 8);
    riseList.innerHTML = top.length ? top.map((r, i) =>
      `<li><button data-id="${r.n.id}"><span class="rk">${i + 1}</span><span class="nm">${esc(r.n.name)}</span><span class="rt">${r.ratio === Infinity ? '新出现' : '×' + r.ratio.toFixed(1)}</span></button></li>`).join('')
      : '<li class="empty">当前视图内没有明显升温的关键词</li>';
  }
  riseList.addEventListener('click', e => {
    const b = e.target.closest('button[data-id]');
    if (!b) return;
    const n = view.nodes.find(x => x.id === +b.dataset.id);
    if (n) locate(n);
  });

  /* ---------- 控件 ---------- */
  function segWire(id, fn) {
    const el = $(id);
    el.addEventListener('click', e => {
      const s = e.target.closest('span[data-v]');
      if (!s || s.classList.contains('on')) return;
      el.querySelectorAll('span').forEach(x => x.classList.toggle('on', x === s));
      fn(s.dataset.v);
    });
  }
  segWire('kwTopN', v => { state.topN = +v; $('kwTopNVal').textContent = 'Top ' + v; rebuild(); });
  segWire('kwTh', v => { state.th = +v; $('kwThVal').textContent = '≥ ' + v; rebuild(); });
  segWire('kwLayout', v => { state.layout = v; rebuild(); });

  YEARS.forEach((y, i) => {
    yearFrom.add(new Option(y, i));
    yearTo.add(new Option(y, i));
  });
  yearFrom.value = state.y0; yearTo.value = state.y1;
  function yearChange() {
    let a = +yearFrom.value, b = +yearTo.value;
    if (a > b) { if (this === yearFrom) b = a; else a = b; yearFrom.value = a; yearTo.value = b; }
    state.y0 = a; state.y1 = b;
    $('kwYearVal').textContent = a === b ? YEARS[a] : YEARS[a] + ' — ' + YEARS[b];
    rebuild();
  }
  yearFrom.addEventListener('change', yearChange);
  yearTo.addEventListener('change', yearChange);
  $('kwYearAll').addEventListener('click', () => {
    yearFrom.value = 0; yearTo.value = NY - 1;
    state.y0 = 0; state.y1 = NY - 1;
    $('kwYearVal').textContent = YEARS[0] + ' — ' + YEARS[NY - 1];
    rebuild();
  });

  const fieldCounts = FIELDS.map((_, i) => D.nodes.filter(n => n.field === i).length);
  const chips = $('kwFieldChips');
  chips.innerHTML = `<button class="kw-chip on" data-f="-1"><span class="tx">全部</span></button>` +
    FIELDS.map((f, i) => `<button class="kw-chip" data-f="${i}" ${fieldCounts[i] ? '' : 'disabled'} title="${esc(f.name)}"><span class="tx">${esc(f.name)}</span></button>`).join('');
  chips.addEventListener('click', e => {
    const b = e.target.closest('.kw-chip');
    if (!b || b.disabled) return;
    state.field = +b.dataset.f;
    chips.querySelectorAll('.kw-chip').forEach(x => x.classList.toggle('on', x === b));
    $('kwFieldVal').textContent = state.field < 0 ? '全部' : FIELDS[state.field].name;
    rebuild();
  });

  $('kwReset').addEventListener('click', () => {
    svg.transition().duration(500).call(zoom.transform, d3.zoomIdentity);
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') { suggest.hidden = true; clearSticky(); }
  });

  /* ---------- 重建 ---------- */
  let firstBuild = true;
  function rebuild() {
    hoverId = null;
    hideTip();
    buildView();
    render();
    startSim(firstBuild);
    firstBuild = false;
    labelPass = 0;
    scheduleLabels(1800);
    if (stickyId != null && !view.nodes.some(n => n.id === stickyId)) { stickyId = null; info.hidden = true; }
    applyFocus(stickyId);
    statsEl.textContent = `${view.nodes.length} 词 · ${fmt(view.links.length)} 边 · ${YEARS[state.y0]}—${YEARS[state.y1]}`;
    renderRise();
    suggest.hidden = true;
  }

  let roTimer = null;
  new ResizeObserver(() => {
    clearTimeout(roTimer);
    roTimer = setTimeout(() => {
      if (!sim) return;
      const [W, H] = dims();
      const C = centroids();
      const cluster = state.layout === 'cluster';
      sim.force('x').x(d => cluster ? C[d.field][0] : W / 2);
      sim.force('y').y(d => cluster ? C[d.field][1] : H / 2);
      sim.alpha(.3).restart();
      scheduleLabels(900);
    }, 120);
  }).observe(chartBody);

  /* 路由可见后才初始化：隐藏时容器尺寸为 0，会把力导向中心算错 */
  const section = document.getElementById('route-keywords');
  let inited = false;
  function tryInit() {
    if (inited || !section || section.hidden) return;
    inited = true;
    rebuild();
  }
  new MutationObserver(tryInit).observe(section, { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('hashchange', tryInit);
  tryInit();
})();