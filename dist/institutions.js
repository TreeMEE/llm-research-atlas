/* ============ 机构 · INSTITUTIONS ============
   数据：data/institutions-data.js（window.INST_DATA，构建脚本 tools/build_institutions.py）
   依赖：vendor/d3.min.js（D3 v7，本地）
   双图联动：堆叠条形图（学科分布）× 力导向合作网络；点击任一图选中机构，另一图同步高亮 + 详情卡。 */
(() => {
  'use strict';
  const root = document.getElementById('instRoot');
  if (!root) return;
  const D = window.INST_DATA;
  if (!D || !D.top || !D.links) {
    root.innerHTML = '<div class="inst-error">机构数据加载失败：请确认 <code>site/data/institutions-data.js</code> 存在，并通过本地 HTTP 打开网站。</div>';
    return;
  }

  const YEARS = D.years, GROUPS = D.groups;
  const YT = D.stats.yearTotals, GY = D.stats.gy;
  const NY = YEARS.length, NG = GROUPS.length;
  const NT = D.top.length;

  /* ---------- 配色：主渐变 #FFCEE3 → #678EC9 → #262277 ---------- */
  const ANCHORS = ['#FFCEE3', '#678EC9', '#262277'];
  const rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const A = ANCHORS.map(rgb);
  function grad(t) {
    const x = Math.max(0, Math.min(1, t)) * 2;
    const i = x < 1 ? 0 : 1, f = x - i;
    const c = A[i].map((v, k) => Math.round(v + (A[i + 1][k] - v) * f));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  /* 堆叠色 = 7 大领域沿渐变取 7 档（i=0 最深，同主题演化 gradColors 方向） */
  const groupColor = i => grad(1 - i / (NG - 1));
  /* 网络节点色 = 沿渐变按论文数排名（同关键词宇宙，避免 CS 主导导致整网同色） */
  const nodeColor = (rank, n) => grad(1 - Math.pow(rank / Math.max(1, n - 1), .9));

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('en-US');
  const sum = a => a.reduce((s, v) => s + v, 0);

  /* ---------- 状态 ---------- */
  const state = { barN: 20, sort: 'papers', netN: 30, th: 50, y0: 0, y1: NY - 1, field: -1 };
  let P = [], C = [], SP = [], SC = [], SH = [];   // 区间内论文 / 被引 / 堆叠矩阵 / 年内占比
  let barsList = [], view = { nodes: [], links: [], wmax: 1 };
  let adj = new Map();
  const posCache = new Map();
  let stickyId = null, hoverId = null;
  let sim = null;

  /* ---------- DOM ---------- */
  const $ = id => document.getElementById(id);
  const barsBody = $('instBarsBody');
  const netBody = $('instNetBody');
  const tooltip = $('instTooltip');
  const info = $('instInfo');
  const searchInput = $('instSearchInput');
  const suggest = $('instSuggest');
  const yearFrom = $('instYearFrom'), yearTo = $('instYearTo');

  const svg = d3.select('#instSvg');
  const gZoom = svg.append('g');
  const gLinks = gZoom.append('g');
  const gNodes = gZoom.append('g');
  let linkSel = gLinks.selectAll('line');
  let nodeSel = gNodes.selectAll('g');

  const zoom = d3.zoom().scaleExtent([.3, 6]).on('zoom', e => gZoom.attr('transform', e.transform));
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', e => { if (e.target === svg.node()) clearSticky(); });

  const dims = () => {
    const r = netBody.getBoundingClientRect();
    return [Math.max(300, r.width), Math.max(260, r.height)];
  };

  /* ---------- 区间聚合（前端只按预聚合矩阵切片求和） ---------- */
  function compute() {
    const { y0, y1, field } = state;
    P = new Array(NT); C = new Array(NT); SP = []; SC = []; SH = [];
    for (let i = 0; i < NT; i++) {
      const t = D.top[i];
      const sp = new Array(NG).fill(0), sc = new Array(NG).fill(0);
      const ys = new Array(NY).fill(0);
      for (let y = y0; y <= y1; y++) {
        for (let g = 0; g < NG; g++) {
          if (field >= 0 && g !== field) continue;
          sp[g] += t.fy[y * NG + g];
          sc[g] += t.cgy[y * NG + g];
        }
      }
      for (let y = 0; y < NY; y++) {
        let v = 0;
        for (let g = 0; g < NG; g++) v += t.fy[y * NG + g];
        ys[y] = YT[y] ? v / YT[y] : 0;
      }
      SP.push(sp); SC.push(sc); SH.push(ys);
      P[i] = sum(sp); C[i] = sum(sc);
    }
  }
  const spanTotal = () => {
    let s = 0;
    for (let y = state.y0; y <= state.y1; y++) s += state.field < 0 ? YT[y] : GY[y][state.field];
    return s;
  };

  function buildView() {
    compute();
    const metric = state.sort === 'papers' ? P : C;
    barsList = [];
    for (let i = 0; i < NT; i++) {
      if (metric[i] <= 0) continue;
      barsList.push(i);
    }
    barsList.sort((a, b) => metric[b] - metric[a] || a - b);
    barsList = barsList.slice(0, state.barN);

    const cand = [];
    for (let i = 0; i < NT; i++) {
      if (P[i] <= 0) continue;
      cand.push(i);
    }
    cand.sort((a, b) => P[b] - P[a] || a - b);
    const keep = cand.slice(0, state.netN);
    const keepSet = new Set(keep);
    const pmax = keep.length ? P[keep[0]] : 1;
    const [W, H] = dims();
    const nodes = keep.map((i, rank) => {
      const p = posCache.get(i);
      const a = rank * 2.399963, rr = 40 + (rank % 7) * 24;
      return {
        id: i, name: D.top[i].name, type: D.top[i].type, freq: P[i],
        r: 3.5 + 21 * Math.sqrt(P[i] / pmax), color: nodeColor(rank, keep.length),
        x: p ? p.x : W / 2 + Math.cos(a) * rr * 1.4,
        y: p ? p.y : H / 2 + Math.sin(a) * rr * .85,
        vx: p ? p.vx : 0, vy: p ? p.vy : 0,
      };
    });
    const src = state.field < 0 ? D.links : D.linksByGroup[state.field];
    const links = [];
    src.forEach(l => {
      if (!keepSet.has(l[0]) || !keepSet.has(l[1])) return;
      const w = sum(l.slice(3 + state.y0, 4 + state.y1));
      if (w < state.th) return;
      links.push({ source: l[0], target: l[1], w });
    });
    view = { nodes, links, wmax: links.reduce((m, l) => Math.max(m, l.w), 1) };
    adj = new Map(nodes.map(n => [n.id, new Set()]));
    links.forEach(l => { adj.get(l.source).add(l.target); adj.get(l.target).add(l.source); });
  }

  const linkW = l => .5 + 3.2 * Math.sqrt(l.w / view.wmax);
  const linkO = l => .07 + .3 * Math.sqrt(l.w / view.wmax);

  /* ---------- 条形图渲染 ---------- */
  function renderBars() {
    const metric = state.sort === 'papers' ? P : C;
    const stack = state.sort === 'papers' ? SP : SC;
    const maxM = barsList.length ? metric[barsList[0]] : 1;
    if (!barsList.length) {
      barsBody.innerHTML = '<div class="inst-bars-empty">当前筛选下没有可显示的机构：请放宽年份范围、领域或类型筛选。</div>';
      return;
    }
    barsBody.innerHTML = barsList.map(i => {
      const t = D.top[i], tot = metric[i] || 1;
      const segs = stack[i].map((v, g) => v > 0
        ? `<i data-g="${g}" style="width:${(v / tot * 100).toFixed(2)}%;background:${groupColor(g)}"></i>` : '').join('');
      return `<div class="inst-bar-row" data-i="${i}" title="${esc(t.name)}">` +
        `<span class="nm">${esc(t.name)}</span><span class="tr" style="width:${(metric[i] / maxM * 100).toFixed(2)}%">${segs}</span><span class="vl">${fmt(metric[i])}</span></div>`;
    }).join('');
    barsBody.querySelectorAll('.inst-bar-row').forEach(row => {
      const i = +row.dataset.i;
      row.addEventListener('mouseenter', e => showBarTip(e, i));
      row.addEventListener('mousemove', moveTip);
      row.addEventListener('mouseleave', hideTip);
      row.addEventListener('click', () => select(i));
      row.querySelectorAll('.tr i').forEach(seg => {
        const g = +seg.dataset.g;
        seg.addEventListener('mouseenter', e => { e.stopPropagation(); showSegTip(e, i, g); });
        seg.addEventListener('mousemove', e => { e.stopPropagation(); moveTip(e); });
        seg.addEventListener('mouseleave', e => showBarTip(e, i));
      });
    });
    syncBarFocus();
  }

  /* ---------- 网络渲染 ---------- */
  function renderNet() {
    linkSel = gLinks.selectAll('line').data(view.links, l => (l.source.id != null ? l.source.id : l.source) + '-' + (l.target.id != null ? l.target.id : l.target));
    linkSel.exit().remove();
    linkSel = linkSel.enter().append('line').attr('class', 'inst-link')
      .on('mouseenter', (e, l) => showLinkTip(e, l))
      .on('mousemove', moveTip)
      .on('mouseleave', hideTip)
      .merge(linkSel)
      .attr('stroke-width', linkW)
      .attr('stroke-opacity', linkO);

    nodeSel = gNodes.selectAll('g.inst-node').data(view.nodes, d => d.id);
    nodeSel.exit().remove();
    const enter = nodeSel.enter().append('g').attr('class', 'inst-node');
    enter.append('circle').attr('class', 'body');
    enter.append('text').attr('text-anchor', 'start');
    nodeSel = enter.merge(nodeSel);
    nodeSel.select('circle.body').attr('r', d => d.r).attr('fill', d => d.color).attr('fill-opacity', .92);
    nodeSel.select('text').attr('font-size', d => labelFS(d)).style('display', 'none').text(d => d.name);
    nodeSel
      .call(d3.drag().clickDistance(4)
        .on('start', (e, d) => { hideTip(); if (!e.active) sim.alphaTarget(.22).restart(); d.fx = d.x; d.fy = d.y; })
        .on('drag', (e, d) => { d.fx = e.x; d.fy = e.y; })
        .on('end', (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; scheduleLabels(500); }))
      .on('mouseenter', (e, d) => { hoverId = d.id; if (stickyId == null) applyFocus(d.id); showNodeTip(e, d); })
      .on('mousemove', moveTip)
      .on('mouseleave', () => { hoverId = null; hideTip(); if (stickyId == null) applyFocus(null); })
      .on('click', (e, d) => { e.stopPropagation(); select(d.id); pulse(d); });

    let empty = netBody.querySelector('.inst-empty');
    if (!view.nodes.length) {
      if (!empty) {
        empty = document.createElement('div');
        empty.className = 'inst-empty';
        netBody.appendChild(empty);
      }
      empty.textContent = '当前筛选下没有可显示的机构：请放宽年份范围、领域或类型筛选。';
    } else if (empty) empty.remove();
  }

  /* ---------- 力导向 ---------- */
  function startSim(first) {
    if (sim) sim.stop();
    const [W, H] = dims();
    sim = d3.forceSimulation(view.nodes)
      .force('link', d3.forceLink(view.links).id(d => d.id)
        .distance(l => 75 + 105 * (1 - Math.sqrt(l.w / view.wmax))).strength(.16))
      .force('charge', d3.forceManyBody().strength(-240))
      .force('collide', d3.forceCollide().radius(d => d.r + 5).strength(.95))
      .force('x', d3.forceX(W / 2).strength(.08))
      .force('y', d3.forceY(H / 2).strength(.09))
      .velocityDecay(.4)
      .alphaDecay(.045)
      .alpha(first ? 1 : .65)
      .on('tick', () => {
        const [BW, BH] = dims();
        view.nodes.forEach(n => {
          n.x = Math.max(n.r + 4, Math.min(BW - n.r - 4, n.x));
          n.y = Math.max(n.r + 4, Math.min(BH - n.r - 4, n.y));
        });
        if (++tickN % 4 === 0) placeLabels();
        linkSel.attr('x1', l => l.source.x).attr('y1', l => l.source.y)
          .attr('x2', l => l.target.x).attr('y2', l => l.target.y);
        nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
        view.nodes.forEach(n => posCache.set(n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy }));
      })
      .on('end', () => placeLabels());
  }
  let labelTimer = null, tickN = 0;
  function scheduleLabels(ms) { clearTimeout(labelTimer); labelTimer = setTimeout(placeLabels, ms); }

  /* ---------- 标签防碰撞（同关键词宇宙） ---------- */
  const labelFS = d => Math.max(9.5, Math.min(14, 6 + d.r * .32));
  let labelPlace = new Map(), labelPass = 0;
  function placeLabels() {
    const [W, H] = dims();
    const boxes = [], placed = new Map();
    const order = [...view.nodes].sort((a, b) => b.r - a.r);
    order.forEach(d => {
      let pick = null;
      if (d.r >= 6.5) {
        const fs = labelFS(d), w = d.name.length * fs * .52, h = fs + 2;
        const cands = [
          [-w / 2, -(d.r + 6) - h],
          [d.r + 5, -h / 2],
          [-w / 2, d.r + 6],
          [-(d.r + 5) - w, -h / 2],
          [d.r + 4, -(d.r + 4) - h],
          [-(d.r + 4) - w, -(d.r + 4) - h],
          [d.r + 4, d.r + 4],
          [-(d.r + 4) - w, d.r + 4],
        ];
        for (const [ox, oy] of cands) {
          const bx = [d.x + ox, d.y + oy, d.x + ox + w, d.y + oy + h];
          let bad = bx[0] < 2 || bx[1] < 2 || bx[2] > W - 2 || bx[3] > H - 2;
          if (!bad) bad = boxes.some(b => bx[0] < b[2] && b[0] < bx[2] && bx[1] < b[3] && b[1] < bx[3]);
          if (!bad) bad = view.nodes.some(n => n.id !== d.id && n.r >= 5 &&
            bx[0] < n.x + n.r && n.x - n.r < bx[2] && bx[1] < n.y + n.r && n.y - n.r < bx[3]);
          if (!bad) { pick = [ox, oy, h]; boxes.push(bx); break; }
        }
        if (!pick) {
          for (const [ox, oy] of cands) {
            const bx = [d.x + ox, d.y + oy, d.x + ox + w, d.y + oy + h];
            let bad = bx[0] < 2 || bx[1] < 2 || bx[2] > W - 2 || bx[3] > H - 2;
            if (!bad) bad = boxes.some(b => bx[0] < b[2] && b[0] < bx[2] && bx[1] < b[3] && b[1] < bx[3]);
            if (!bad) { pick = [ox, oy, h]; boxes.push(bx); break; }
          }
        }
      }
      placed.set(d.id, pick);
    });
    labelPlace = placed;
    const fid = stickyId != null ? stickyId : hoverId;
    syncLabels(fid != null ? new Set([fid, ...(adj.get(fid) || [])]) : null);
    labelPass++;
    if (sim && sim.alpha() > .03 && labelPass < 6) scheduleLabels(1200);
  }
  function syncLabels(set) {
    nodeSel.select('text').each(function (d) {
      const p = labelPlace.get(d.id);
      const el = d3.select(this);
      if (p) el.style('display', null).attr('x', p[0]).attr('y', p[1] + p[2] - 2);
      else if (set && set.has(d.id)) {
        const fs = labelFS(d);
        el.style('display', null).attr('x', -(d.name.length * fs * .52) / 2).attr('y', -(d.r + 8));
      } else el.style('display', 'none');
    });
  }

  /* ---------- 高亮 + 双图联动 ---------- */
  function applyFocus(id) {
    const set = id == null ? null : new Set([id, ...(adj.get(id) || [])]);
    nodeSel.classed('dim', d => !!set && !set.has(d.id)).classed('hi', d => !!set && d.id === id);
    syncLabels(set);
    linkSel.classed('dim', l => !!set && l.source.id !== id && l.target.id !== id)
      .classed('hi', l => !!set && (l.source.id === id || l.target.id === id));
    syncBarFocus(set);
  }
  function syncBarFocus(set) {
    const focus = set || (stickyId != null ? new Set([stickyId, ...(adj.get(stickyId) || [])]) : null);
    barsBody.querySelectorAll('.inst-bar-row').forEach(row => {
      const i = +row.dataset.i;
      row.classList.toggle('sel', i === stickyId);
      row.classList.toggle('dim', !!focus && !focus.has(i));
    });
  }
  function clearSticky() { stickyId = null; applyFocus(hoverId); }
  function select(i) {
    stickyId = i;
    applyFocus(i);
    openInfo(i);
    const n = view.nodes.find(x => x.id === i);
    if (n) pulse(n);
  }
  function pulse(d) {
    const g = nodeSel.filter(n => n.id === d.id);
    g.append('circle').attr('class', 'inst-pulse').attr('r', d.r + 3);
    setTimeout(() => g.selectAll('.inst-pulse').remove(), 1600);
  }

  /* ---------- tooltip ---------- */
  function sparkSVG(i, color) {
    const w = 168, h = 26, bw = w / NY - 2;
    const shares = SH[i];
    const mx = Math.max(...shares, 1e-9);
    let bars = '';
    shares.forEach((s, y) => {
      const bh = Math.max(1.5, s / mx * (h - 2));
      const inR = y >= state.y0 && y <= state.y1;
      bars += `<rect x="${(y * (w / NY) + 1).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="1" fill="${inR ? color : '#dcd8e4'}"></rect>`;
    });
    return `<div class="inst-tt-spark"><svg width="${w}" height="${h}">${bars}</svg><div class="cap"><span>${YEARS[0]}</span><span>年内占比</span><span>${YEARS[NY - 1]}</span></div></div>`;
  }
  function shareStr(v) {
    const t = spanTotal();
    const s = t ? v / t * 100 : 0;
    return `占区间论文 ${s < 0.1 ? '<0.1' : s.toFixed(1)}%`;
  }
  function showBarTip(e, i) {
    const t = D.top[i];
    const metric = state.sort === 'papers' ? P[i] : C[i];
    const unit = state.sort === 'papers' ? '篇 · 所选年份' : '次被引 · 所选年份';
    const topG = SP[i].indexOf(Math.max(...SP[i]));
    tooltip.innerHTML =
      `<div class="inst-tt-name">${esc(t.name)}</div>` +
      `<div class="inst-tt-field">主导领域 ${esc(GROUPS[t.field].name)}</div>` +
      `<div class="inst-tt-big">${fmt(metric)}<small>${unit}</small></div>` +
      `<div class="inst-tt-sub">${shareStr(P[i])} · 论文最多领域 ${esc(GROUPS[topG].name)}</div>` +
      sparkSVG(i, groupColor(t.field));
    tooltip.classList.add('show');
    moveTip(e);
  }
  function showSegTip(e, i, g) {
    const t = D.top[i];
    const stack = state.sort === 'papers' ? SP : SC;
    const v = stack[i][g], tot = (state.sort === 'papers' ? P[i] : C[i]) || 1;
    tooltip.innerHTML =
      `<div class="inst-tt-name">${esc(t.name)}</div>` +
      `<div class="inst-tt-field"><span class="sw" style="background:${groupColor(g)}"></span>${esc(GROUPS[g].name)} · ${esc(GROUPS[g].label)}</div>` +
      `<div class="inst-tt-big">${fmt(v)}<small>${state.sort === 'papers' ? '篇' : '次被引'} · 所选年份</small></div>` +
      `<div class="inst-tt-sub">占该机构 ${(v / tot * 100).toFixed(1)}%</div>`;
    tooltip.classList.add('show');
    moveTip(e);
  }
  function showNodeTip(e, d) {
    const nb = view.links.filter(l => l.source.id === d.id || l.target.id === d.id)
      .map(l => ({ o: l.source.id === d.id ? l.target : l.source, w: l.w }))
      .sort((a, b) => b.w - a.w);
    const co = nb.slice(0, 3).map(x => `<div><span>${esc(x.o.name)}</span><span>${fmt(x.w)}</span></div>`).join('');
    tooltip.innerHTML =
      `<div class="inst-tt-name">${esc(d.name)}</div>` +
      `<div class="inst-tt-field">主导领域 ${esc(GROUPS[D.top[d.id].field].name)}</div>` +
      `<div class="inst-tt-big">${fmt(d.freq)}<small>篇 · 所选年份</small></div>` +
      `<div class="inst-tt-sub">${shareStr(d.freq)} · 当前视图合作机构 ${nb.length} 家</div>` +
      (co ? `<div class="inst-tt-co"><h5>Top 合作方 · 所选年份</h5>${co}</div>` : '') +
      sparkSVG(d.id, d.color);
    tooltip.classList.add('show');
    moveTip(e);
  }
  function showLinkTip(e, l) {
    tooltip.innerHTML =
      `<div class="inst-tt-name">${esc(l.source.name)} × ${esc(l.target.name)}</div>` +
      `<div class="inst-tt-big">${fmt(l.w)}<small>篇共同署名 · 所选年份</small></div>`;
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
  function openInfo(i) {
    const t = D.top[i];
    const ys = SH[i].slice(state.y0, state.y1 + 1);
    const peak = YEARS[state.y0 + ys.indexOf(Math.max(...ys))];
    $('instInfoKicker').textContent = 'INSTITUTION';
    $('instInfoName').textContent = t.name;
    $('instInfoMeta').textContent = `${fmt(P[i])} 篇论文 · 被引 ${fmt(C[i])} · 主导领域 ${GROUPS[t.field].name} · 峰值年份 ${peak}（年内占比）`;
    const nb = view.links.filter(l => l.source.id === i || l.target.id === i)
      .map(l => ({ o: l.source.id === i ? l.target : l.source, w: l.w }))
      .sort((a, b) => b.w - a.w).slice(0, 5);
    const mx = nb.length ? nb[0].w : 1;
    $('instInfoCo').innerHTML = nb.length ? nb.map(x =>
      `<div class="inst-co-row"><span class="nm">${esc(x.o.name)}</span><span class="tr"><i style="width:${(x.w / mx * 100).toFixed(1)}%"></i></span><span class="ct">${fmt(x.w)}</span></div>`).join('')
      : '<div class="inst-co-row"><span class="nm" style="color:#9a9aab">当前视图内无合作边（可放宽阈值）</span></div>';
    $('instInfoPapers').innerHTML = (t.papersTop || []).map((p, k) => {
      const [title, year, cited, doi] = p;
      const link = doi ? ` · <a href="${esc(doi)}" target="_blank" rel="noopener">DOI</a>` : '';
      return `<li><span class="p-rank">${k + 1}</span><div><div class="p-title">${esc(title)}</div><div class="p-meta">${year} · 被引 ${fmt(cited)}${link}</div></div></li>`;
    }).join('') || '<li><span class="p-rank">–</span><div class="p-title" style="color:#9a9aab">暂无代表作</div></li>';
    info.hidden = false;
  }
  $('instInfoClose').addEventListener('click', () => { info.hidden = true; clearSticky(); });

  /* ---------- 搜索定位 ---------- */
  let sugItems = [], sugAct = -1;
  function renderSuggest(q) {
    if (!q) { suggest.hidden = true; sugItems = []; return; }
    sugItems = [];
    for (let i = 0; i < NT && sugItems.length < 8; i++) {
      if (D.top[i].name.toLowerCase().includes(q)) sugItems.push(i);
    }
    sugAct = sugItems.length ? 0 : -1;
    suggest.innerHTML = sugItems.length ? sugItems.map((i, k) =>
      `<button data-i="${i}" class="${k === sugAct ? 'act' : ''}"><span class="sw" style="background:${groupColor(D.top[i].field)}"></span><span class="nm">${esc(D.top[i].name)}</span><span class="fq">${fmt(P[i])}</span></button>`).join('')
      : '<div class="none">Top 60 机构池内无匹配</div>';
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
      suggest.querySelectorAll('button').forEach((b, k) => b.classList.toggle('act', k === sugAct));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickSuggest(sugItems[Math.max(0, sugAct)]);
    }
  });
  suggest.addEventListener('mousedown', e => {
    const b = e.target.closest('button[data-i]');
    if (b) { e.preventDefault(); pickSuggest(+b.dataset.i); }
  });
  document.addEventListener('click', e => { if (!e.target.closest('.inst-search')) suggest.hidden = true; });
  function pickSuggest(i) {
    if (i == null) return;
    suggest.hidden = true;
    searchInput.value = D.top[i].name;
    select(i);
    const n = view.nodes.find(x => x.id === i);
    if (n) {
      const [W, H] = dims();
      const k = 1.7;
      const t = d3.zoomIdentity.translate(W / 2 - k * n.x, H / 2 - k * n.y).scale(k);
      svg.transition().duration(650).call(zoom.transform, t);
    }
  }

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
  segWire('instBarN', v => { state.barN = +v; rebuild(); });
  segWire('instSort', v => { state.sort = v; rebuild(); });
  segWire('instNetN', v => { state.netN = +v; rebuild(); });
  segWire('instTh', v => { state.th = +v; rebuild(); });

  YEARS.forEach((y, i) => { yearFrom.add(new Option(y, i)); yearTo.add(new Option(y, i)); });
  yearFrom.value = state.y0; yearTo.value = state.y1;
  function yearChange() {
    let a = +yearFrom.value, b = +yearTo.value;
    if (a > b) { if (this === yearFrom) b = a; else a = b; yearFrom.value = a; yearTo.value = b; }
    state.y0 = a; state.y1 = b;
    $('instYearVal').textContent = a === b ? YEARS[a] : YEARS[a] + ' — ' + YEARS[b];
    rebuild();
  }
  yearFrom.addEventListener('change', yearChange);
  yearTo.addEventListener('change', yearChange);
  $('instYearAll').addEventListener('click', () => {
    yearFrom.value = 0; yearTo.value = NY - 1;
    state.y0 = 0; state.y1 = NY - 1;
    $('instYearVal').textContent = YEARS[0] + ' — ' + YEARS[NY - 1];
    rebuild();
  });

  const chips = $('instFieldChips');
  chips.innerHTML = `<button class="inst-chip on" data-f="-1"><span class="tx">全部</span></button>` +
    GROUPS.map((g, i) => `<button class="inst-chip" data-f="${i}" title="${esc(g.name)} · ${esc(g.label)}"><span class="sw" style="background:${groupColor(i)}"></span><span class="tx">${esc(g.name)}</span></button>`).join('');
  chips.addEventListener('click', e => {
    const b = e.target.closest('.inst-chip');
    if (!b || b.disabled) return;
    state.field = +b.dataset.f;
    chips.querySelectorAll('.inst-chip').forEach(x => x.classList.toggle('on', x === b));
    $('instFieldVal').textContent = state.field < 0 ? '全部' : GROUPS[state.field].name;
    rebuild();
  });

  $('instReset').addEventListener('click', () => {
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
    renderBars();
    renderNet();
    startSim(firstBuild);
    firstBuild = false;
    labelPass = 0;
    scheduleLabels(1800);
    if (stickyId != null && !view.nodes.some(n => n.id === stickyId) && !barsList.includes(stickyId)) {
      stickyId = null; info.hidden = true;
    }
    applyFocus(stickyId);
    $('instNetStats').textContent = `${view.nodes.length} 家机构 · ${fmt(view.links.length)} 条合作边 · ${YEARS[state.y0]}—${YEARS[state.y1]}`;
    suggest.hidden = true;
  }


  let roTimer = null;
  new ResizeObserver(() => {
    clearTimeout(roTimer);
    roTimer = setTimeout(() => {
      if (!sim) return;
      const [W, H] = dims();
      sim.force('x').x(W / 2);
      sim.force('y').y(H / 2);
      sim.alpha(.3).restart();
      scheduleLabels(900);
    }, 120);
  }).observe(netBody);

  /* 路由可见后才初始化：隐藏时容器尺寸为 0，会把力导向中心算错 */
  const section = document.getElementById('route-institutions');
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