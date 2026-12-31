/**
 * Moventra Offline Live Camera Barcode & QR Scanner (Zero External APIs, Zero Cloud!)
 * - Uses on-device Web BarcodeDetector API when available (QR, EAN-13/8, UPC-A/E, Code 128/39, ITF, etc.)
 * - Uses getUserMedia rear camera stream with strict track cleanup
 * - Includes Web Audio API beep feedback, haptic vibrate, torch toggle, camera flip, and photo-file decode
 * - Includes pure parser for Moventra QR payloads, Pass Nos, SKUs, and supplier barcodes
 */

export const SUPPORTED_FORMATS = [
  'qr_code',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'data_matrix',
  'pdf417',
  'aztec'
];

/**
 * Pure parser for scanned barcode / QR strings.
 * Understands:
 *  - Moventra Gate Pass QR: "MV:MV-RGP-2026-0008|SKU-HJ-108|4|RGP_OUT"
 *  - Moventra SKU QR:       "SKU:SKU-HJ-108|itm_jack"
 *  - Direct Pass No:        "MV-IN-2026-0001"
 *  - Plain SKU / Barcode:   "8901234567890" or "SKU-HJ-108"
 */
export function parseScanPayload(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return { kind: 'EMPTY', raw: '', code: '' };

  if (raw.startsWith('MV:')) {
    const parts = raw.slice(3).split('|');
    return {
      kind: 'GATE_PASS',
      raw,
      passNo: (parts[0] || '').trim(),
      sku: (parts[1] || '').trim(),
      qty: parts[2] ? Number(parts[2]) || null : null,
      moveType: (parts[3] || '').trim(),
      code: (parts[0] || '').trim()
    };
  }

  if (raw.startsWith('SKU:')) {
    const parts = raw.slice(4).split('|');
    return {
      kind: 'SKU_LABEL',
      raw,
      sku: (parts[0] || '').trim(),
      itemId: (parts[1] || '').trim(),
      code: (parts[0] || '').trim()
    };
  }

  if (/^MV-[A-Z]{2,4}-\d{4}-\d{3,}$/i.test(raw)) {
    return {
      kind: 'GATE_PASS',
      raw,
      passNo: raw.toUpperCase(),
      code: raw.toUpperCase()
    };
  }

  return {
    kind: 'BARCODE_OR_SKU',
    raw,
    code: raw
  };
}

/**
 * Finds the matching movement or item from local state using parsed scan payload.
 */
export function matchScanTarget(parsed, items = [], movements = []) {
  if (!parsed || parsed.kind === 'EMPTY') return { matchType: 'NONE', target: null };

  if (parsed.kind === 'GATE_PASS' && parsed.passNo) {
    const targetPass = parsed.passNo.toLowerCase();
    const mv = movements.find((m) => String(m.passNo || '').toLowerCase() === targetPass || String(m.id || '').toLowerCase() === targetPass);
    if (mv) return { matchType: 'MOVEMENT', target: mv };
  }

  const codeLow = String(parsed.sku || parsed.code || '').toLowerCase();
  const idLow = String(parsed.itemId || '').toLowerCase();
  if (idLow) {
    const byId = items.find((it) => String(it.id || '').toLowerCase() === idLow);
    if (byId) return { matchType: 'ITEM', target: byId };
  }
  if (codeLow) {
    const bySkuOrBar = items.find((it) =>
      String(it.sku || '').toLowerCase() === codeLow ||
      String(it.barcode || '').toLowerCase() === codeLow
    );
    if (bySkuOrBar) return { matchType: 'ITEM', target: bySkuOrBar };
    const byName = items.find((it) => String(it.name || '').toLowerCase() === codeLow);
    if (byName) return { matchType: 'ITEM', target: byName };
  }

  return { matchType: 'UNKNOWN', target: null };
}

/**
 * Checks browser capabilities for live camera and native on-device BarcodeDetector.
 */
export function detectScannerCapabilities() {
  const hasCamera = Boolean(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
  const hasBarcodeDetector = typeof globalThis !== 'undefined' && 'BarcodeDetector' in globalThis;
  const isSecure = typeof window === 'undefined'
    ? true
    : Boolean(window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  return { hasCamera, hasBarcodeDetector, isSecure };
}

/**
 * Creates a crisp zero-dependency Web Audio confirmation beep (no external mp3).
 */
let audioCtx = null;
export function playScanBeep(ok = true) {
  try {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = ok ? 1046 : 320;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + (ok ? 0.09 : 0.16));
  } catch {
    // Audio silently skipped if blocked by browser policy
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ok ? 60 : [80, 40, 80]);
    }
  } catch {
    // Vibration optional
  }
}

async function createDetector() {
  if (!('BarcodeDetector' in globalThis)) {
    throw new Error('This browser does not support built-in BarcodeDetector. Use Photo Scan or USB/Bluetooth Scanner below (Android Chrome & Edge support live camera scan).');
  }
  try {
    const supported = typeof globalThis.BarcodeDetector.getSupportedFormats === 'function'
      ? await globalThis.BarcodeDetector.getSupportedFormats()
      : SUPPORTED_FORMATS;
    const picked = SUPPORTED_FORMATS.filter((f) => supported.includes(f));
    return new globalThis.BarcodeDetector({ formats: picked.length ? picked : supported });
  } catch {
    return new globalThis.BarcodeDetector();
  }
}

/**
 * Decodes a barcode/QR directly from an uploaded or captured photo file on-device.
 */
export async function decodeFromImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }
  const detector = await createDetector();
  const bitmap = await createImageBitmap(file);
  try {
    const results = await detector.detect(bitmap);
    if (!results || results.length === 0) {
      throw new Error('No barcode or QR code detected in the photo. Try a closer, well-lit shot.');
    }
    return {
      rawValue: results[0].rawValue,
      format: results[0].format || 'unknown'
    };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
  }
}

/**
 * Manages a live rear/front camera session with duplicate-scan cooldown and clean teardown.
 */
export function createLiveScannerController() {
  let stream = null;
  let rafId = null;
  let active = false;
  let torchOn = false;
  let facingMode = 'environment';
  let lastRaw = '';
  let lastAt = 0;

  const stop = (videoEl = null) => {
    active = false;
    torchOn = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      for (const tr of stream.getTracks()) {
        try { tr.stop(); } catch { /* ignore */ }
      }
      stream = null;
    }
    if (videoEl) {
      try { videoEl.srcObject = null; } catch { /* ignore */ }
    }
  };

  const canToggleTorch = () => {
    if (!stream) return false;
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return false;
    const caps = track.getCapabilities();
    return Boolean(caps && caps.torch);
  };

  const toggleTorch = async () => {
    if (!stream) return false;
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return false;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      torchOn = next;
      return torchOn;
    } catch {
      return torchOn;
    }
  };

  const start = async (videoEl, { onDetect, onError, soundEnabled = true, cooldownMs = 2000 } = {}) => {
    stop(videoEl);
    const caps = detectScannerCapabilities();
    if (!caps.isSecure) {
      throw new Error('Live camera requires HTTPS (or localhost). Open Moventra on GitHub Pages HTTPS URL.');
    }
    if (!caps.hasCamera) {
      throw new Error('No camera API available on this device/browser.');
    }
    const detector = await createDetector();

    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    videoEl.srcObject = stream;
    videoEl.setAttribute('playsinline', '');
    videoEl.muted = true;
    await videoEl.play();
    active = true;
    lastRaw = '';
    lastAt = 0;

    let scanning = false;
    const tick = async () => {
      if (!active) return;
      if (videoEl.readyState >= 2 && !scanning) {
        scanning = true;
        try {
          const hits = await detector.detect(videoEl);
          if (hits && hits.length > 0 && hits[0].rawValue) {
            const raw = String(hits[0].rawValue).trim();
            const now = Date.now();
            if (raw && (raw !== lastRaw || now - lastAt > cooldownMs)) {
              lastRaw = raw;
              lastAt = now;
              if (soundEnabled) playScanBeep(true);
              if (typeof onDetect === 'function') {
                onDetect(raw, hits[0].format || 'unknown');
              }
            }
          }
        } catch (err) {
          if (typeof onError === 'function' && active) onError(err);
        } finally {
          scanning = false;
        }
      }
      if (active) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return { facingMode, torchSupported: canToggleTorch() };
  };

  const flipCamera = async (videoEl, opts) => {
    facingMode = facingMode === 'environment' ? 'user' : 'environment';
    return start(videoEl, opts);
  };

  return {
    start,
    stop,
    flipCamera,
    toggleTorch,
    canToggleTorch,
    isActive: () => active,
    getFacingMode: () => facingMode,
    isTorchOn: () => torchOn
  };
}
