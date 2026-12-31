/**
 * Moventra Safe DOM Helpers & Visual Charts (Zero innerHTML injection!)
 * Every dynamic text node uses textContent or setAttribute safely.
 */

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const arr = Array.isArray(children) ? children : [children];
  for (const child of arr) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function svgEl(tag, attrs = {}, children = []) {
  const ns = 'http://www.w3.org/2000/svg';
  const node = document.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined) continue;
    node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c instanceof Node) node.appendChild(c);
    else if (c !== null && c !== undefined) node.appendChild(document.createTextNode(String(c)));
  }
  return node;
}

export function formatMoney(amount, currency = 'INR') {
  const num = Number(amount) || 0;
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: num >= 1000 ? 0 : 2
    }).format(num);
  } catch {
    return `${currency} ${Math.round(num)}`;
  }
}

export function formatDateShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
  });
}

let toastTimer = null;
export function showToast(message, kind = 'info') {
  const box = document.getElementById('toastBox');
  if (!box) return;
  box.textContent = String(message);
  box.className = `toast toast-${kind} show`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.className = 'toast';
  }, 3600);
}

/**
 * Pure SVG 7-day Inward vs Outward Velocity Chart with crisp hover tooltips.
 */
export function buildVelocityChart(movements) {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-IN', { weekday: 'short' });
    days.push({ key, label, inQty: 0, outQty: 0 });
  }
  const dayMap = new Map(days.map((d) => [d.key, d]));
  for (const m of movements) {
    const key = String(m.createdAt || '').slice(0, 10);
    const bucket = dayMap.get(key);
    if (!bucket) continue;
    if (m.type === 'INWARD' || m.type === 'RETURN_IN') bucket.inQty += Number(m.qty) || 0;
    else if (m.type === 'OUTWARD' || m.type === 'RGP_OUT') bucket.outQty += Number(m.qty) || 0;
  }

  const maxV = Math.max(10, ...days.flatMap((d) => [d.inQty, d.outQty]));
  const w = 460;
  const h = 178;
  const baseLine = 144;
  const maxBar = 114;
  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart-svg' });

  for (let g = 0; g <= 3; g++) {
    const y = baseLine - Math.round((g / 3) * maxBar);
    svg.appendChild(svgEl('line', {
      x1: 32, y1: y, x2: w - 8, y2: y, class: 'chart-grid-line'
    }));
    const valLabel = Math.round((g / 3) * maxV);
    svg.appendChild(svgEl('text', {
      x: 26, y: y + 4, 'text-anchor': 'end', class: 'chart-axis-text'
    }, String(valLabel)));
  }

  days.forEach((d, idx) => {
    const x0 = 42 + idx * 59;
    const ih = Math.round((d.inQty / maxV) * maxBar);
    const oh = Math.round((d.outQty / maxV) * maxBar);
    svg.appendChild(svgEl('rect', {
      x: x0, y: baseLine - Math.max(4, ih), width: 19, height: Math.max(4, ih), rx: 5, class: 'bar-in'
    }, [svgEl('title', {}, `${d.label}: In / Return = ${d.inQty}`)]));
    svg.appendChild(svgEl('rect', {
      x: x0 + 22, y: baseLine - Math.max(4, oh), width: 19, height: Math.max(4, oh), rx: 5, class: 'bar-out'
    }, [svgEl('title', {}, `${d.label}: Out / RGP = ${d.outQty}`)]));
    svg.appendChild(svgEl('text', {
      x: x0 + 20.5, y: 166, 'text-anchor': 'middle', class: 'chart-label-text'
    }, d.label));
  });

  return svg;
}

/**
 * Pure SVG Stock Distribution Donut Chart (zero inline styles, CSP-safe SVG attributes).
 */
export function buildDistributionDonut(available, outRgp, quarantine, scrapped) {
  const vals = [
    { label: 'Available', val: Math.max(0, available), segCls: 'donut-seg-in', dotCls: 'legend-dot legend-dot-in' },
    { label: 'Out on RGP', val: Math.max(0, outRgp), segCls: 'donut-seg-rgp', dotCls: 'legend-dot legend-dot-out' },
    { label: 'Quarantine', val: Math.max(0, quarantine), segCls: 'donut-seg-q', dotCls: 'legend-dot legend-dot-info' },
    { label: 'Scrapped', val: Math.max(0, scrapped), segCls: 'donut-seg-s', dotCls: 'legend-dot legend-dot-bad' }
  ];
  const total = vals.reduce((s, x) => s + x.val, 0);
  const r = 58;
  const circ = 2 * Math.PI * r;
  const svg = svgEl('svg', { viewBox: '0 0 160 160', class: 'donut-svg', role: 'img', 'aria-label': 'Stock distribution chart' });
  svg.appendChild(svgEl('circle', { cx: 80, cy: 80, r, class: 'donut-track' }));

  let offset = 0;
  if (total > 0) {
    for (const seg of vals) {
      if (seg.val <= 0) continue;
      const frac = seg.val / total;
      const len = frac * circ;
      svg.appendChild(svgEl('circle', {
        cx: 80, cy: 80, r,
        class: `donut-seg ${seg.segCls}`,
        'stroke-dasharray': `${len.toFixed(2)} ${circ.toFixed(2)}`,
        'stroke-dashoffset': `${(-offset).toFixed(2)}`,
        transform: 'rotate(-90 80 80)'
      }, [svgEl('title', {}, `${seg.label}: ${seg.val} (${Math.round(frac * 100)}%)`)]));
      offset += len;
    }
  }

  svg.appendChild(svgEl('text', { x: 80, y: 78, 'text-anchor': 'middle', class: 'donut-center-num' }, String(total)));
  svg.appendChild(svgEl('text', { x: 80, y: 95, 'text-anchor': 'middle', class: 'donut-center-lbl' }, 'TOTAL UNITS'));

  const legend = el('div', { class: 'donut-legend' }, vals.map((v) => {
    const pct = total > 0 ? Math.round((v.val / total) * 100) : 0;
    return el('div', { class: 'donut-legend-row' }, [
      el('span', { class: 'legend-item' }, [el('span', { class: v.dotCls }), v.label]),
      el('span', { class: 'mono fw-bold' }, `${v.val} (${pct}%)`)
    ]);
  }));

  return el('div', { class: 'donut-wrap' }, [svg, legend]);
}

/**
 * Pure SVG 6-month Revenue vs Outflow Chart (zero inline styles, strict CSP safe).
 */
export function buildFinanceChart(trend, currency = 'INR') {
  const safe = Array.isArray(trend) ? trend : [];
  const maxV = Math.max(1000, ...safe.flatMap((d) => [d.revenue, d.outflow]));
  const w = 460;
  const h = 178;
  const baseLine = 144;
  const maxBar = 114;
  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart-svg' });

  for (let g = 0; g <= 3; g++) {
    const y = baseLine - Math.round((g / 3) * maxBar);
    svg.appendChild(svgEl('line', { x1: 42, y1: y, x2: w - 8, y2: y, class: 'chart-grid-line' }));
    const raw = Math.round((g / 3) * maxV);
    const shortVal = raw >= 100000 ? `${(raw / 100000).toFixed(1)}L` : raw >= 1000 ? `${Math.round(raw / 1000)}k` : String(raw);
    svg.appendChild(svgEl('text', { x: 36, y: y + 4, 'text-anchor': 'end', class: 'chart-axis-text' }, shortVal));
  }

  safe.forEach((d, idx) => {
    const x0 = 54 + idx * 66;
    const rh = Math.round((d.revenue / maxV) * maxBar);
    const oh = Math.round((d.outflow / maxV) * maxBar);
    svg.appendChild(svgEl('rect', {
      x: x0, y: baseLine - Math.max(4, rh), width: 20, height: Math.max(4, rh), rx: 5, class: 'bar-in'
    }, [svgEl('title', {}, `${d.label}: Revenue = ${formatMoney(d.revenue, currency)}`)]));
    svg.appendChild(svgEl('rect', {
      x: x0 + 23, y: baseLine - Math.max(4, oh), width: 20, height: Math.max(4, oh), rx: 5, class: 'bar-out'
    }, [svgEl('title', {}, `${d.label}: Outflow = ${formatMoney(d.outflow, currency)}`)]));
    svg.appendChild(svgEl('text', { x: x0 + 21.5, y: 166, 'text-anchor': 'middle', class: 'chart-label-text' }, d.label));
  });
  return svg;
}

/**
 * Animated dashed route preview SVG (pure SVG attributes, strict CSP safe).
 */
export function buildRouteArrowSvg() {
  return svgEl('svg', { viewBox: '0 0 64 24', class: 'route-arrow-svg', 'aria-hidden': 'true' }, [
    svgEl('line', { x1: 4, y1: 12, x2: 52, y2: 12, class: 'route-dash' }),
    svgEl('path', { d: 'M46 6l8 6-8 6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  ]);
}

export function compressImageToDataUrl(file, maxDim = 720, quality = 0.7) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please choose a valid image file.'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      reject(new Error('Image too large (max 10MB).'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image data.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function triggerDownload(filename, content, mime = 'application/octet-stream') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}
