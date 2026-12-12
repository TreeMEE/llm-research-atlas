(() => {
  'use strict';

  const root = document.getElementById('evoRoot');
  if (!root) return;

  const svgEl = document.getElementById('evoSvg');
  const tooltip = document.getElementById('evoTooltip');
  const breadcrumb = document.getElementById('evoBreadcrumb');
  const metricSeg = document.getElementById('evoMetric');
  const yearPanel = document.getElementById('evoYearPanel');
  const infoCard = document.getElementById('evoInfo');
  const infoKicker = document.getElementById('evoInfoKicker');
  const infoName = document.getElementById('evoInfoName');
  const infoMeta = document.getElementById('evoInfoMeta');
  const infoDesc = document.getElementById('evoInfoDesc');
  const infoPapers = document.getElementById('evoInfoPapers');
  const infoDrill = document.getElementById('evoInfoDrill');
  const infoClose = document.getElementById('evoInfoClose');
  const page = root.closest('.page');

  // 指定渐变：#FFCEE3 -> #678EC9 -> #262277
  const ANCHORS = ['#FFCEE3', '#678EC9', '#262277'];
  const OTHER = '#d9d5d1';
  const MAX_SERIES = 12;

  // 画布尺寸随卡片实际大小变化（render 里同步），保证图占满卡片
  let W = 960, H = 560;
  const M = { top: 18, right: 16, bottom: 34, left: 44 };

  // tooltip 必须挂在 body 上：.card 的 backdrop-filter 会让 fixed 子元素
  // 相对卡片定位，导致浮框离鼠标很远
  document.body.appendChild(tooltip);

  let DATA = null;
  let drill = { field: -1, subfield: -1 };
  let metric = 'share';
  let selectedYear = 2026;
  let selectedInfo = null;
  let infoTarget = null;
  let infoToken = 0;
  let infoDataPromise = null;

  const fmt = n => Math.round(n).toLocaleString('en-US');
  const fmtShare = v => (v * 100).toFixed(1) + '%';
  const sum = a => a.reduce((x, y) => x + y, 0);
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  // 沿 #FFCEE3 -> #678EC9 -> #262277 插值；i=0 最深，i=n-1 最浅
  function gradColors(n) {
    if (n <= 0) return [];
    const scale = d3.scaleLinear().domain([0, 0.5, 1]).range(ANCHORS).interpolate(d3.interpolateLab);
    if (n === 1) return [scale(1)];
    return Array.from({ length: n }, (_, i) => scale(1 - i / (n - 1)));
  }

  async function load() {
    if (window.EVOLUTION_DATA) {
      DATA = window.EVOLUTION_DATA;
      render();
      return;
    }
    try {
      const r = await fetch('data/evolution.json');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      DATA = await r.json();
      render();
    } catch (err) {
      console.error('evolution data load failed:', err);
      showLoadError(err);
    }
  }

  function showLoadError() {
    const card = root.querySelector('.evo-chart-card');
    if (card) card.innerHTML = '<div class="evo-error">图表数据加载失败。<br>请通过 HTTP 打开（<code>python3 -m http.server 8765</code>）。</div>';
    if (yearPanel) yearPanel.innerHTML = '';
  }

  /* ---------- 层级数据 ---------- */
  function rawItems() {
    if (drill.field < 0) {
      return DATA.fields.map(f => ({ name: f.name, years: f.years }));
    }
    const f = DATA.fields[drill.field];
    if (drill.subfield < 0) {
      return f.subfields.map(s => ({ name: s.name, years: s.years }));
    }
    return f.subfields[drill.subfield].topics.map(t => ({ name: t.name, years: t.years }));
  }

  function splitTop(items) {
    const withTotal = items.map(it => ({ name: it.name, years: it.years, total: sum(it.years) }));
    const sorted = withTotal.sort((a, b) => b.total - a.total);
    const grand = sum(sorted.map(s => s.total)) || 1;
    let cum = 0, keep = [];
    for (const it of sorted) {
      if (keep.length >= MAX_SERIES) break;
      keep.push(it);
      cum += it.total;
      if (cum / grand >= 0.90) break;
    }
    const rest = sorted.slice(keep.length);
    if (rest.length) {
      const years = keep[0].years.map((_, yi) => sum(rest.map(r => r.years[yi])));
      keep.push({ name: 'Others', years, total: sum(rest.map(r => r.total)), isOthers: true });
    }
    const real = keep.filter(x => !x.isOthers);
    const cols = gradColors(real.length);
    let ci = 0;
    return keep.map(it => ({ ...it, color: it.isOthers ? OTHER : cols[ci++] }));
  }

  /* ---------- 渲染 ---------- */
  function render() {
    if (!DATA) return;
    hideTooltip();

    // 让 SVG 的 viewBox 等于卡片里的实际像素尺寸，图能铺满整个卡片
    const rect = svgEl.getBoundingClientRect();
    if (rect.width > 80 && rect.height > 80) {
      W = Math.round(rect.width);
      H = Math.round(rect.height);
    }
    M.right = 16;

    const raw = rawItems();
    const series = splitTop(raw);
    const data = DATA.years.map((y, yi) => {
      const row = { year: y };
      series.forEach(s => { row[s.name] = s.years[yi] || 0; });
      return row;
    });
    const keys = series.map(s => s.name);

    const stack = d3.stack().keys(keys)
      .offset(metric === 'share' ? d3.stackOffsetExpand : d3.stackOffsetWiggle)
      .order(d3.stackOrderNone);
    const layers = stack(data);

    const x = d3.scaleLinear().domain([2017, 2026]).range([M.left, W - M.right]);
    let yMax = 1;
    if (metric === 'count') yMax = Math.max(1, d3.max(layers.flatMap(L => L), d => Math.abs(d[1])) || 1);
    const y = d3.scaleLinear()
      .domain(metric === 'count' ? [-yMax, yMax] : [0, 1])
      .range([H - M.bottom, M.top]);

    const area = d3.area()
      .x(d => x(d.data.year))
      .y0(d => y(d[0]))
      .y1(d => y(d[1]))
      .curve(d3.curveCatmullRom.alpha(0.55));

    svgEl.innerHTML = '';
    svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const g = d3.select(svgEl).append('g');

    // 色带
    g.selectAll('path.evo-band').data(layers).join('path')
      .attr('class', 'evo-band')
      .attr('d', area)
      .attr('fill', (L, i) => series[i].color)
      .attr('stroke', 'rgba(255,255,255,.85)').attr('stroke-width', 1.2);

    // 每年竖线（选中年份更亮）
    g.selectAll('line.vgrid').data(DATA.years).join('line')
      .attr('x1', d => x(d)).attr('x2', d => x(d))
      .attr('y1', M.top).attr('y2', H - M.bottom)
      .attr('stroke', d => d === selectedYear ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.5)')
      .attr('stroke-width', d => d === selectedYear ? 1.8 : 1);

    // 25/50/75% 虚线
    if (metric === 'share') {
      g.selectAll('line.grid').data([0.25, 0.5, 0.75]).join('line')
        .attr('x1', M.left).attr('x2', W - M.right)
        .attr('y1', d => y(d)).attr('y2', d => y(d))
        .attr('stroke', 'rgba(38,34,119,.20)').attr('stroke-width', 1)
        .attr('stroke-dasharray', '4 4');
    }

    // 坐标轴
    const xAxis = d3.axisBottom(x).tickValues([2017,2019,2021,2023,2025]).tickFormat(d3.format('d')).tickSize(0);
    g.append('g').attr('class', 'evo-axis')
      .attr('transform', `translate(0,${H - M.bottom + 6})`).call(xAxis)
      .select('.domain').remove();

    if (metric === 'share') {
      const yAxis = d3.axisLeft(y).tickValues([0.25,0.5,0.75]).tickFormat(d => Math.round(d*100)+'%').tickSize(0);
      g.append('g').attr('class', 'evo-axis').attr('transform', `translate(${M.left},0)`).call(yAxis)
        .select('.domain').remove();
    }

    // 悬停线
    const crosshair = g.append('line').attr('class', 'evo-crosshair')
      .attr('y1', M.top).attr('y2', H - M.bottom).style('opacity', 0);

    // 交互覆盖层
    const overlay = g.append('rect')
      .attr('x', M.left).attr('y', M.top)
      .attr('width', W - M.left - M.right).attr('height', H - M.top - M.bottom)
      .attr('fill', 'transparent')
      .style('cursor', 'pointer');

    overlay.on('mousemove', (event) => {
      const [px, py] = d3.pointer(event, svgEl);
      const yi = Math.max(0, Math.min(9, Math.round(x.invert(px)) - 2017));
      const bi = bandAt(py, yi);
      crosshair.attr('x1', x(2017 + yi)).attr('x2', x(2017 + yi)).style('opacity', 1);
      highlightBand(bi);
      if (bi >= 0) showBandTooltip(event, series, yi, bi);
      else hideTooltip();
    }).on('mouseleave', () => {
      crosshair.style('opacity', 0);
      hideTooltip();
      clearHighlight();
    }).on('click', (event) => {
      const [px, py] = d3.pointer(event, svgEl);
      const yi = Math.max(0, Math.min(9, Math.round(x.invert(px)) - 2017));
      const bi = bandAt(py, yi);
      if (bi >= 0) drillByName(series[bi].name);
    });

    function bandAt(py, yi) {
      for (let i = 0; i < layers.length; i++) {
        const d = layers[i][yi];
        const a = y(d[0]), b = y(d[1]);
        if (py >= Math.min(a, b) && py <= Math.max(a, b)) return i;
      }
      return -1;
    }

    renderYearPanel(series, raw);
  }

  function highlightBand(idx) {
    svgEl.querySelectorAll('.evo-band').forEach((p, i) => {
      p.classList.toggle('dimmed', idx !== -1 && i !== idx);
    });
  }
  function clearHighlight() {
    svgEl.querySelectorAll('.evo-band').forEach(p => p.classList.remove('dimmed'));
  }

  /* ---------- 单主题 tooltip ---------- */
  function showBandTooltip(event, series, yi, bi) {
    const s = series[bi];
    const v = s.years[yi] || 0;
    const tot = series.reduce((a, x) => a + (x.years[yi] || 0), 0) || 1;
    const share = v / tot;
    let deltaTxt = '';
    if (yi > 0) {
      const prevTot = series.reduce((a, x) => a + (x.years[yi - 1] || 0), 0) || 1;
      const prevShare = (s.years[yi - 1] || 0) / prevTot;
      const d = (share - prevShare) * 100;
      deltaTxt = ` · 较去年 ${d >= 0 ? '+' : ''}${d.toFixed(1)}%`;
    }
    tooltip.innerHTML =
      `<div class="evo-tt-year">${2017 + yi}</div>` +
      `<div class="evo-tt-one"><span class="sw" style="background:${s.color}"></span><span class="nm">${esc(s.name)}</span></div>` +
      `<div class="evo-tt-big">${fmtShare(share)}</div>` +
      `<div class="evo-tt-sub">${fmt(v)} 篇${deltaTxt}</div>`;
    tooltip.classList.add('show');
    placeTooltip(event.clientX, event.clientY);
  }
  function placeTooltip(cx, cy) {
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    let tx = cx + 16, ty = cy + 16;
    if (tx + tw > window.innerWidth - 8) tx = cx - tw - 16;
    if (ty + th > window.innerHeight - 8) ty = cy - th - 16;
    tooltip.style.left = Math.max(8, tx) + 'px';
    tooltip.style.top = Math.max(8, ty) + 'px';
  }
  function hideTooltip() { tooltip.classList.remove('show'); }

  /* ---------- 左侧：可翻页的年度概览（列出该层级全部项目） ---------- */
  function renderYearPanel(series, raw) {
    if (!yearPanel) return;
    const yi = selectedYear - 2017;
    const level = drill.field < 0 ? 'field' : (drill.subfield < 0 ? 'subfield' : 'topic');
    const colorOf = new Map(series.filter(s => !s.isOthers).map(s => [s.name, s.color]));
    const folded = series.find(s => s.isOthers);
    // 当年占比为 0（没有论文）的主题不展示，等它有论文的年份再出现
    const rows = raw
      .filter(it => (it.years[yi] || 0) > 0)
      .map(it => ({ name: it.name, years: it.years, color: colorOf.get(it.name) || '#cbc7da', isOthers: false }));
    if (folded && (folded.years[yi] || 0) > 0) {
      rows.push({ name: 'Others', years: folded.years, color: OTHER, isOthers: true });
    }

    const total = raw.reduce((a, it) => a + (it.years[yi] || 0), 0) || 1;
    const prevTotal = yi > 0 ? (raw.reduce((a, it) => a + (it.years[yi - 1] || 0), 0) || 1) : 1;
    rows.sort((a, b) => (a.isOthers ? 1 : 0) - (b.isOthers ? 1 : 0) || (b.years[yi] || 0) - (a.years[yi] || 0));
    const maxV = rows.reduce((m, r) => Math.max(m, r.years[yi] || 0), 0) || 1;
    const levelName = level === 'field' ? 'Fields' : level === 'subfield' ? 'Subfields' : 'Topics';

    const items = rows.map(r => {
      const v = r.years[yi] || 0;
      const share = v / total;
      let deltaHtml = '<span class="dl">—</span>';
      if (selectedYear > 2017) {
        const prevShare = (r.years[yi - 1] || 0) / prevTotal;
        const d = (share - prevShare) * 100;
        const cls = d > 0.05 ? 'up' : (d < -0.05 ? 'down' : 'flat');
        deltaHtml = `<span class="dl ${cls}">${d >= 0 ? '+' : ''}${d.toFixed(1)}</span>`;
      }
      const sel = selectedInfo && !r.isOthers && selectedInfo.name === r.name ? ' sel' : '';
      // 有论文但占比不足 0.1% 时标记为 <0.1%，避免显示成 0.0%
      const shareHtml = (share * 100) >= 0.05
        ? `<span class="sh">${fmtShare(share)}</span>`
        : `<span class="sh">&lt;0.1%</span>`;
      return `<button class="yp-row${sel}${r.isOthers ? ' others' : ''}" data-name="${esc(r.name)}" ${r.isOthers ? 'disabled' : ''}>
        <div class="yp-top">
          <span class="sw" style="background:${r.color}"></span>
          <span class="nm">${esc(r.name)}</span>
          ${shareHtml}
          ${deltaHtml}
        </div>
        <div class="yp-bar"><i style="width:${(v / maxV * 100).toFixed(1)}%;background:${r.color}"></i></div>
      </button>`;
    }).join('');

    yearPanel.innerHTML = `
      <div class="yp-head">
        <button class="yp-arrow" data-dir="-1" ${selectedYear <= 2017 ? 'disabled' : ''}>‹</button>
        <div class="yp-year">${selectedYear}</div>
        <button class="yp-arrow" data-dir="1" ${selectedYear >= 2026 ? 'disabled' : ''}>›</button>
      </div>
      <div class="yp-sub">${esc(currentContext())} · ${levelName}</div>
      <div class="yp-meta">共 ${fmt(total)} 篇</div>
      <div class="yp-list">${items}</div>`;

    yearPanel.querySelectorAll('.yp-arrow').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedYear = Math.max(2017, Math.min(2026, selectedYear + (+btn.dataset.dir)));
        render();
      });
    });
    const byName = new Map(rows.filter(r => !r.isOthers).map(r => [r.name, r]));
    yearPanel.querySelectorAll('.yp-row').forEach(row => {
      if (row.disabled) return;
      row.addEventListener('click', () => {
        const r = byName.get(row.dataset.name);
        if (r) openInfo(r.name, r.years);
      });
    });
  }

  function currentContext() {
    if (drill.field < 0) return 'All Fields';
    const f = DATA.fields[drill.field];
    if (drill.subfield < 0) return f.name;
    return f.subfields[drill.subfield].name;
  }

  /* ---------- 主题介绍卡片 ---------- */
  function loadInfoData() {
    if (window.TOPIC_INFO) return Promise.resolve(window.TOPIC_INFO);
    if (!infoDataPromise) {
      infoDataPromise = new Promise(resolve => {
        const sc = document.createElement('script');
        sc.src = 'data/topic-info.js?v=4';
        sc.onload = () => resolve(window.TOPIC_INFO || null);
        sc.onerror = () => resolve(null);
        document.head.appendChild(sc);
      });
    }
    return infoDataPromise;
  }

  function preloadInfoData() {
    if (location.hash.indexOf('#/topics') === 0) loadInfoData();
  }
  window.addEventListener('hashchange', preloadInfoData);
  preloadInfoData();

  function localDesc(level, name, years) {
    const f = drill.field >= 0 ? DATA.fields[drill.field] : null;
    if (level === 'field') {
      const fld = DATA.fields.find(x => x.name === name);
      if (!fld) return '';
      const total = sum(years) || 1;
      const subs = fld.subfields.slice().sort((a, b) => sum(b.years) - sum(a.years));
      const top = subs[0];
      return `${name} 是本数据集的七个研究领域之一，包含 ${subs.length} 个子领域、${fmt(total)} 篇论文` +
        (top ? `；其中占比最高的是 ${top.name}（${fmtShare(sum(top.years) / total)}）。` : '。');
    }
    if (level === 'subfield') {
      const sub = f.subfields.find(x => x.name === name);
      if (!sub) return '';
      const total = sum(years) || 1;
      const tops = sub.topics.slice().sort((a, b) => sum(b.years) - sum(a.years));
      const top = tops[0];
      return `${name} 是 ${f.name} 下的子领域，包含 ${sub.topics.length} 个主题、${fmt(total)} 篇论文` +
        (top ? `；其中占比最高的是 ${top.name}（${fmtShare(sum(top.years) / total)}）。` : '。');
    }
    const sub = f.subfields[drill.subfield];
    return `${name} 是 ${sub.name}（${f.name}）下的研究主题，本数据集共收录 ${fmt(sum(years))} 篇相关论文。`;
  }

  function renderPapers(papers) {
    if (!infoPapers) return;
    if (!papers || !papers.length) {
      infoPapers.innerHTML = '<li class="evo-info-empty">暂无论文信息。</li>';
      return;
    }
    infoPapers.innerHTML = papers.slice(0, 3).map((p, i) => {
      const link = p.u ? ` · <a href="${esc(p.u)}" target="_blank" rel="noopener">DOI</a>` : '';
      return `<li><span class="p-rank">${i + 1}</span><div>` +
        `<div class="p-title">${esc(p.t)}</div>` +
        `<div class="p-meta">${p.y} 年 · 被引 ${fmt(p.c)} 次${link}</div></div></li>`;
    }).join('');
  }

  function openInfo(name, years) {
    if (!infoCard || !name || name === 'Others') return;
    const level = drill.field < 0 ? 'field' : (drill.subfield < 0 ? 'subfield' : 'topic');
    const f = drill.field >= 0 ? DATA.fields[drill.field] : null;
    const sub = level === 'topic' ? f.subfields[drill.subfield] : null;
    const key = level === 'field' ? name
      : level === 'subfield' ? `${f.name}||${name}`
      : `${f.name}||${sub.name}||${name}`;
    const token = ++infoToken;
    selectedInfo = { level, name, key };

    if (level === 'field') infoKicker.textContent = '研究领域';
    else if (level === 'subfield') infoKicker.textContent = `子领域 · ${f.name}`;
    else infoKicker.textContent = `主题 · ${f.name} / ${sub.name}`;

    infoName.textContent = name;
    const total = sum(years);
    const busy = DATA.years[years.indexOf(Math.max(...years))];
    infoMeta.textContent = `本数据集共 ${fmt(total)} 篇论文 · 最活跃年份 ${busy}`;
    infoDesc.textContent = localDesc(level, name, years);
    infoPapers.innerHTML = '<li class="evo-info-empty">正在加载论文信息…</li>';

    if (level === 'field') {
      const idx = DATA.fields.findIndex(x => x.name === name);
      infoTarget = { field: idx, subfield: -1 };
      infoDrill.hidden = false;
      infoDrill.textContent = `查看 ${DATA.fields[idx].subfields.length} 个子领域 →`;
    } else if (level === 'subfield') {
      const idx = f.subfields.findIndex(x => x.name === name);
      infoTarget = { field: drill.field, subfield: idx };
      infoDrill.hidden = false;
      infoDrill.textContent = `查看 ${f.subfields[idx].topics.length} 个主题 →`;
    } else {
      infoTarget = { field: drill.field, subfield: drill.subfield };
      infoDrill.hidden = true;
    }

    infoCard.hidden = false;
    markSelectedRow();
    requestAnimationFrame(() => infoCard.scrollIntoView({ behavior: 'smooth', block: 'start' }));

    loadInfoData().then(info => {
      if (token !== infoToken || !selectedInfo || selectedInfo.key !== key) return;
      if (!info) { renderPapers(null); return; }
      const bucket = level === 'field' ? info.fields : level === 'subfield' ? info.subfields : info.topics;
      const rec = bucket && bucket[key];
      if (rec) {
        if (rec.d) infoDesc.textContent = rec.d;
        renderPapers(rec.p);
      } else {
        renderPapers(null);
      }
    }).catch(() => { if (token === infoToken) renderPapers(null); });
  }

  function closeInfo() {
    selectedInfo = null;
    infoToken++;
    if (infoCard) infoCard.hidden = true;
    markSelectedRow();
  }

  function markSelectedRow() {
    if (!yearPanel) return;
    yearPanel.querySelectorAll('.yp-row').forEach(row => {
      row.classList.toggle('sel', !!selectedInfo && row.dataset.name === selectedInfo.name);
    });
  }

  if (infoClose) infoClose.addEventListener('click', closeInfo);
  if (infoDrill) infoDrill.addEventListener('click', () => {
    if (!selectedInfo || !infoTarget) return;
    if (selectedInfo.level === 'field' && infoTarget.field >= 0) {
      drill = { field: infoTarget.field, subfield: -1 };
    } else if (selectedInfo.level === 'subfield' && infoTarget.subfield >= 0) {
      drill = { field: infoTarget.field, subfield: infoTarget.subfield };
    } else return;
    closeInfo();
    renderBreadcrumb();
    render();
    if (page) page.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /* ---------- 下钻 ---------- */
  function drillByName(name) {
    if (!name || name === 'Others') return;
    if (drill.field < 0) {
      const idx = DATA.fields.findIndex(f => f.name === name);
      if (idx < 0) return;
      drill = { field: idx, subfield: -1 };
    } else if (drill.subfield < 0) {
      const f = DATA.fields[drill.field];
      const idx = f.subfields.findIndex(sub => sub.name === name);
      if (idx < 0) return;
      drill = { field: drill.field, subfield: idx };
    } else return;
    closeInfo();
    renderBreadcrumb();
    render();
  }

  /* ---------- 面包屑 ---------- */
  function renderBreadcrumb() {
    breadcrumb.innerHTML = '';
    const mk = (text, active, onClick) => {
      const b = document.createElement('button');
      b.className = 'evo-crumb' + (active ? ' active' : '');
      b.textContent = text;
      b.addEventListener('click', onClick);
      return b;
    };
    const sep = () => { const s = document.createElement('span'); s.className = 'sep'; s.textContent = '›'; return s; };

    breadcrumb.appendChild(mk('All Fields', drill.field < 0, () => {
      drill = { field: -1, subfield: -1 };
      closeInfo(); renderBreadcrumb(); render();
    }));
    if (drill.field >= 0) {
      breadcrumb.appendChild(sep());
      breadcrumb.appendChild(mk(DATA.fields[drill.field].name, drill.subfield < 0, () => {
        drill = { field: drill.field, subfield: -1 };
        closeInfo(); renderBreadcrumb(); render();
      }));
    }
    if (drill.subfield >= 0) {
      breadcrumb.appendChild(sep());
      breadcrumb.appendChild(mk(DATA.fields[drill.field].subfields[drill.subfield].name, true, () => {}));
    }
  }

  /* ---------- 控制 ---------- */
  metricSeg.addEventListener('click', (e) => {
    const s = e.target.closest('[data-metric]');
    if (!s) return;
    metric = s.dataset.metric;
    metricSeg.querySelectorAll('[data-metric]').forEach(x => x.classList.toggle('on', x === s));
    render();
  });

  // 卡片尺寸变化（路由从隐藏切到显示、窗口缩放）时重画，让 viewBox 始终铺满
  let resizeRaf = 0;
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => render());
    });
    ro.observe(svgEl);
  }

  renderBreadcrumb();
  load();
})();
