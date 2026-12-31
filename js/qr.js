/**
 * Moventra Pure-JS Offline QR Code Generator (Zero Dependencies, Zero API Calls)
 * Implements ISO/IEC 18004 QR Code (Byte mode, Error Correction Level L, Versions 1–6).
 * Generates real, phone-scannable SVG QR codes 100% locally in the browser or Node.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Version specs for EC Level L (Versions 1..6)
// [version, size, totalDataBytes, ecBytesPerBlock, numBlocks, alignmentCenters]
const VERSION_SPECS = [
  null,
  { v: 1, size: 21, dataBytes: 19, ecPerBlock: 7, blocks: 1, align: [], rem: 0 },
  { v: 2, size: 25, dataBytes: 34, ecPerBlock: 10, blocks: 1, align: [6, 18], rem: 7 },
  { v: 3, size: 29, dataBytes: 55, ecPerBlock: 15, blocks: 1, align: [6, 22], rem: 7 },
  { v: 4, size: 33, dataBytes: 80, ecPerBlock: 20, blocks: 1, align: [6, 26], rem: 7 },
  { v: 5, size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30], rem: 7 },
  { v: 6, size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34], rem: 7 }
];

// Format bits for EC Level L (01) and masks 0..7, pre-BCH + XOR 0x5412
function computeFormatBits(mask) {
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= (0x537 << (i - 10));
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function chooseVersion(byteLen) {
  for (let v = 1; v <= 6; v++) {
    // 4 bits mode + 8 bits len (v1..9 byte mode) + data + 4 bits terminator <= dataBytes*8
    const capacity = VERSION_SPECS[v].dataBytes - 2;
    if (byteLen <= capacity) return VERSION_SPECS[v];
  }
  return null;
}

function encodeDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = spec.dataBytes * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    out[i / 8] = byte;
  }
  const pads = [0xec, 0x11];
  let p = 0;
  for (let i = bits.length / 8; i < spec.dataBytes; i++) {
    out[i] = pads[p++ & 1];
  }
  return out;
}

function buildFinalCodewords(data, spec) {
  const blockLen = spec.dataBytes / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.subarray(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
  }
  const out = [];
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(ecBlocks[b][i]);
  }
  return out;
}

function createMatrix(size) {
  return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
}

function placeFinder(mat, isFunc, r0, c0) {
  const size = mat.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || c < 0 || r >= size || c >= size) continue;
      let val = 0;
      if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
        const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        val = edge || core ? 1 : 0;
      }
      mat[r][c] = val;
      isFunc[r][c] = 1;
    }
  }
}

function placeAlignment(mat, isFunc, r0, c0) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      const edge = Math.abs(dr) === 2 || Math.abs(dc) === 2;
      const center = dr === 0 && dc === 0;
      mat[r][c] = edge || center ? 1 : 0;
      isFunc[r][c] = 1;
    }
  }
}

function reserveFormat(isFunc, size) {
  for (let i = 0; i <= 8; i++) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }
  isFunc[size - 8][8] = 1;
}

function writeFormat(mat, mask) {
  const size = mat.length;
  const bits = computeFormatBits(mask);
  const get = (i) => (bits >>> i) & 1;
  // Top-left & bottom-left / top-right per ISO 18004
  for (let i = 0; i <= 5; i++) mat[8][i] = get(i);
  mat[8][7] = get(6);
  mat[8][8] = get(7);
  mat[7][8] = get(8);
  for (let i = 9; i < 15; i++) mat[14 - i][8] = get(i);

  for (let i = 0; i < 8; i++) mat[size - 1 - i][8] = get(i);
  for (let i = 8; i < 15; i++) mat[8][size - 15 + i] = get(i);
  mat[size - 8][8] = 1; // Dark module
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(mat) {
  const n = mat.length;
  let score = 0;
  // Rule 1: horizontal & vertical runs
  for (let i = 0; i < n; i++) {
    let runH = 1, runV = 1;
    for (let j = 1; j < n; j++) {
      if (mat[i][j] === mat[i][j - 1]) runH++;
      else { if (runH >= 5) score += 3 + (runH - 5); runH = 1; }
      if (mat[j][i] === mat[j - 1][i]) runV++;
      else { if (runV >= 5) score += 3 + (runV - 5); runV = 1; }
    }
    if (runH >= 5) score += 3 + (runH - 5);
    if (runV >= 5) score += 3 + (runV - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: dark ratio
  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (mat[r][c] === 1) dark++;
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

/**
 * Generates a QR Code matrix { size, version, modules: number[][] }.
 */
export function generateQrMatrix(text) {
  const enc = new TextEncoder();
  let bytes = enc.encode(String(text || 'MOVENTRA'));
  if (bytes.length > 134) {
    bytes = bytes.slice(0, 134);
  }
  const spec = chooseVersion(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const allCodewords = buildFinalCodewords(dataCodewords, spec);

  const bitStream = [];
  for (const cw of allCodewords) {
    for (let b = 7; b >= 0; b--) bitStream.push((cw >>> b) & 1);
  }
  for (let i = 0; i < spec.rem; i++) bitStream.push(0);

  const size = spec.size;
  const baseMat = createMatrix(size);
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  placeFinder(baseMat, isFunc, 0, 0);
  placeFinder(baseMat, isFunc, 0, size - 7);
  placeFinder(baseMat, isFunc, size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    baseMat[6][i] = (i % 2 === 0) ? 1 : 0;
    baseMat[i][6] = (i % 2 === 0) ? 1 : 0;
    isFunc[6][i] = 1;
    isFunc[i][6] = 1;
  }

  for (const r of spec.align) {
    for (const c of spec.align) {
      if (isFunc[r][c]) continue;
      placeAlignment(baseMat, isFunc, r, c);
    }
  }

  reserveFormat(isFunc, size);

  // Place data bits in zig-zag order
  let bitIdx = 0;
  let up = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          baseMat[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        }
      }
    }
    up = !up;
  }

  // Pick lowest-penalty mask
  let bestMask = 0;
  let bestScore = Infinity;
  let bestMat = null;
  for (let m = 0; m < 8; m++) {
    const candidate = baseMat.map((row) => Int8Array.from(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskBit(m, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormat(candidate, m);
    const sc = penaltyScore(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = m;
      bestMat = candidate;
    }
  }

  return {
    version: spec.v,
    size,
    mask: bestMask,
    modules: bestMat.map((row) => Array.from(row))
  };
}

/**
 * Builds a clean inline SVG DOM element (safe — zero innerHTML!).
 */
export function renderQrSvgElement(text, pixelSize = 148, margin = 3) {
  const { size, modules } = generateQrMatrix(text);
  const full = size + margin * 2;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${full} ${full}`);
  svg.setAttribute('width', String(pixelSize));
  svg.setAttribute('height', String(pixelSize));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `QR Code for ${text}`);
  svg.classList.add('qr-svg');

  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', String(full));
  bg.setAttribute('height', String(full));
  bg.setAttribute('fill', '#FFFFFF');
  svg.appendChild(bg);

  let d = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c] === 1) {
        d += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#0F172A');
  svg.appendChild(path);
  return svg;
}
