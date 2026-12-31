/**
 * Moventra Safe DOM Helpers (Zero innerHTML injection!)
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
 * Pure SVG 7-day Inward vs Outward Velocity Chart.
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
  const w = 440;
  const h = 170;
  const baseLine = 138;
  const maxBar = 110;
  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart-svg' });

  // Horizontal guide lines
  for (let g = 0; g <= 3; g++) {
    const y = baseLine - Math.round((g / 3) * maxBar);
    svg.appendChild(svgEl('line', {
      x1: 28, y1: y, x2: w - 8, y2: y, class: 'chart-grid-line'
    }));
    const valLabel = Math.round((g / 3) * maxV);
    svg.appendChild(svgEl('text', {
      x: 24, y: y + 4, 'text-anchor': 'end', class: 'chart-axis-text'
    }, String(valLabel)));
  }

  days.forEach((d, idx) => {
    const x0 = 38 + idx * 57;
    const ih = Math.round((d.inQty / maxV) * maxBar);
    const oh = Math.round((d.outQty / maxV) * maxBar);
    svg.appendChild(svgEl('rect', {
      x: x0, y: baseLine - ih, width: 18, height: Math.max(2, ih), rx: 4, class: 'bar-in'
    }, [svgEl('title', {}, `${d.label}: Inward/Return ${d.inQty}`)]));
    svg.appendChild(svgEl('rect', {
      x: x0 + 21, y: baseLine - oh, width: 18, height: Math.max(2, oh), rx: 4, class: 'bar-out'
    }, [svgEl('title', {}, `${d.label}: Outward/RGP ${d.outQty}`)]));
    svg.appendChild(svgEl('text', {
      x: x0 + 19, y: 158, 'text-anchor': 'middle', class: 'chart-label-text'
    }, d.label));
  });

  return svg;
}

/**
 * Compresses an uploaded image File into a small local JPEG data URL (zero cloud!).
 */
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
