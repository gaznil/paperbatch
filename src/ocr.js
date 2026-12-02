const detectedBlocksCache = new Map();

export function cacheDetectedBlocks(backgroundData, blocks) {
  if (!backgroundData || !blocks?.length) return;
  if (detectedBlocksCache.size >= 10) {
    detectedBlocksCache.delete(detectedBlocksCache.keys().next().value);
  }
  detectedBlocksCache.set(backgroundData, blocks);
}

export function getCachedBlocks(backgroundData) {
  if (!backgroundData) return null;
  return detectedBlocksCache.get(backgroundData) || null;
}

export function extractPdfTextLines(textContent, viewport) {
  const items = [];
  const rawItems = textContent?.items ?? [];
  const convertPoint = typeof viewport?.convertToViewportPoint === 'function'
    ? (x, y) => viewport.convertToViewportPoint(x, y)
    : (x, y) => [x, (viewport?.height ?? 792) - y];

  const pageWidth = viewport?.width ?? 1200;
  for (const item of rawItems) {
    const str = String(item.str ?? '').trim();
    if (!str) continue;
    const tx = item.transform ?? [1, 0, 0, 12, 0, 0];
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || item.height || 12;
    const [vx, vy] = convertPoint(tx[4], tx[5]);
    const w = Math.max(4, item.width || str.length * fontHeight * 0.52);
    const top = Math.max(0, vy - fontHeight * 0.85);
    items.push({
      str,
      left: Math.max(0, vx),
      top,
      width: w,
      height: fontHeight * 1.25,
      size: fontHeight,
      baseline: vy,
      fontName: String(item.fontName || ''),
    });
  }
  if (!items.length) return [];

  items.sort((a, b) => a.baseline - b.baseline || a.left - b.left);
  const lines = [];
  for (const it of items) {
    const prev = lines.at(-1);
    const sameLine = prev && Math.abs(it.baseline - prev.baseline) <= Math.max(4, prev.size * 0.45);
    const closeX = prev && it.left - (prev.left + prev.width) <= Math.max(20, prev.size * 1.9);
    if (sameLine && closeX) {
      const right = Math.max(prev.left + prev.width, it.left + it.width);
      prev.text = `${prev.text} ${it.str}`.replace(/\s+/g, ' ').trim();
      prev.width = right - prev.left;
      prev.top = Math.min(prev.top, it.top);
      prev.height = Math.max(prev.height, it.height);
      prev.size = Math.max(prev.size, it.size);
    } else {
      const isSerif = /serif|times|garamond|georgia|crimson|lora|palatino|cambria/i.test(it.fontName);
      const isBold = /bold|black|heavy|semibold/i.test(it.fontName);
      const isItalic = /italic|oblique/i.test(it.fontName);
      lines.push({
        id: `pdf-${lines.length + 1}`,
        text: it.str,
        left: it.left,
        top: it.top,
        width: Math.min(Math.max(8, pageWidth - it.left), it.width),
        height: it.height,
        size: it.size,
        baseline: it.baseline,
        font: isSerif ? 'serif' : 'sans',
        bold: isBold,
        italic: isItalic,
      });
    }
  }
  return lines.map(({ baseline, ...rest }) => rest);
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read document image.'));
    img.src = src;
  });
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function sampleInkAndBg(ctx, w, h, rx, ry, rw, rh) {
  const pad = Math.max(3, Math.round(rh * 0.16));
  const sx = Math.max(0, Math.floor(rx - pad));
  const sy = Math.max(0, Math.floor(ry - pad));
  const sw = Math.min(w - sx, Math.ceil(rw + pad * 2));
  const sh = Math.min(h - sy, Math.ceil(rh + pad * 2));
  if (sw < 4 || sh < 4) return { color: '#18332d', bgLum: 255 };

  const data = ctx.getImageData(sx, sy, sw, sh).data;
  const pixels = [];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    pixels.push({ r, g, b, lum });
  }
  pixels.sort((a, b) => a.lum - b.lum);
  const bgSample = pixels[Math.floor(pixels.length * 0.88)];
  const darkSample = pixels[Math.floor(pixels.length * 0.04)];

  // Handle both dark-on-light and light-on-dark text
  const isLightOnDark = bgSample.lum < 110 && darkSample.lum < 60 && (pixels[Math.floor(pixels.length * 0.95)].lum - darkSample.lum) > 50;
  if (isLightOnDark) {
    const lightCount = Math.max(3, Math.floor(pixels.length * 0.08));
    let sr = 0, sg = 0, sb = 0, count = 0;
    for (let i = pixels.length - 1; i >= pixels.length - lightCount; i--) {
      sr += pixels[i].r;
      sg += pixels[i].g;
      sb += pixels[i].b;
      count++;
    }
    return count ? { color: rgbToHex(sr / count, sg / count, sb / count), bgLum: darkSample.lum } : { color: '#ffffff', bgLum: darkSample.lum };
  }

  const darkCount = Math.max(3, Math.floor(pixels.length * 0.08));
  let sr = 0, sg = 0, sb = 0, count = 0;
  for (let i = 0; i < darkCount; i++) {
    if (Math.abs(pixels[i].lum - bgSample.lum) > 18 || i < 3) {
      sr += pixels[i].r;
      sg += pixels[i].g;
      sb += pixels[i].b;
      count++;
    }
  }
  if (!count) return { color: '#18332d', bgLum: bgSample.lum };
  return { color: rgbToHex(sr / count, sg / count, sb / count), bgLum: bgSample.lum };
}

export async function scanTemplateImage(template, onProgress = () => {}) {
  if (!template.background?.data) {
    throw new Error('Upload a certificate or document image/PDF first.');
  }

  const img = await loadImg(template.background.data);
  const canvas = document.createElement('canvas');
  const targetW = Math.max(img.naturalWidth, Math.min(2200, Math.round(template.width * 2.2)));
  const scale = targetW / template.width;
  canvas.width = Math.round(template.width * scale);
  canvas.height = Math.round(template.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const cachedPdf = getCachedBlocks(template.background.data);
  if (cachedPdf?.length) {
    onProgress(1);
    const enriched = cachedPdf.map(b => {
      const { color } = sampleInkAndBg(ctx, canvas.width, canvas.height, b.left * scale, b.top * scale, b.width * scale, b.height * scale);
      return { ...b, color };
    });
    canvas.width = 1;
    canvas.height = 1;
    return enriched;
  }

  onProgress(0.05);
  const { createWorker } = await import('tesseract.js');
  const baseDir = new URL('./ocr/', window.location.href).href.replace(/\/$/, '');
  const worker = await createWorker('eng', 1, {
    workerPath: `${baseDir}/worker.min.js`,
    corePath: baseDir,
    langPath: baseDir,
    logger: info => {
      if (info.status === 'recognizing text' && typeof info.progress === 'number') {
        onProgress(0.15 + info.progress * 0.85);
      }
    },
  });

  const extractLinesFromResult = result => {
    const nestedLines = (result?.data?.blocks ?? [])
      .flatMap(b => b.paragraphs ?? [])
      .flatMap(p => p.lines ?? []);
    return nestedLines.length ? nestedLines : (result?.data?.lines ?? []);
  };

  try {
    const pngUrl = canvas.toDataURL('image/png');
    let rawLines = extractLinesFromResult(await worker.recognize(pngUrl, {}, { blocks: true }));
    if (!rawLines.length) {
      const hcCanvas = document.createElement('canvas');
      hcCanvas.width = canvas.width;
      hcCanvas.height = canvas.height;
      const hctx = hcCanvas.getContext('2d');
      hctx.filter = 'grayscale(1) contrast(1.8)';
      hctx.drawImage(canvas, 0, 0);
      rawLines = extractLinesFromResult(await worker.recognize(hcCanvas.toDataURL('image/png'), {}, { blocks: true }));
      hcCanvas.width = 1;
      hcCanvas.height = 1;
    }
    const blocks = [];
    const pushSegment = (text, bbox) => {
      const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
      if (!clean || !bbox) return;
      const left = Math.max(0, bbox.x0 / scale);
      const top = Math.max(0, bbox.y0 / scale);
      const width = Math.max(8, Math.min(template.width - left, (bbox.x1 - bbox.x0) / scale));
      const height = Math.max(6, (bbox.y1 - bbox.y0) / scale);
      if (height > template.height * 0.25 && clean.length < 8) return;
      const { color } = sampleInkAndBg(ctx, canvas.width, canvas.height, bbox.x0, bbox.y0, bbox.x1 - bbox.x0, bbox.y1 - bbox.y0);
      const size = Math.max(7, Math.min(180, Math.round(height * 0.78)));
      blocks.push({
        id: `ocr-${blocks.length + 1}`,
        text: clean,
        left,
        top,
        width,
        height,
        size,
        color,
        font: 'sans',
        bold: height >= 18,
        italic: false,
      });
    };

    for (const line of rawLines) {
      const text = String(line.text ?? '').replace(/\s+/g, ' ').trim();
      const bbox = line.bbox;
      if (!text || text.length < 1 || !bbox) continue;
      if (typeof line.confidence === 'number' && line.confidence < 18) continue;

      const words = Array.isArray(line.words) ? line.words.filter(w => String(w.text ?? '').trim() && w.bbox) : [];
      if (words.length > 1) {
        const lineHeight = Math.max(8, bbox.y1 - bbox.y0);
        const gapLimit = Math.max(14, lineHeight * 1.45);
        let segWords = [words[0]];
        let segBox = { ...words[0].bbox };
        for (let i = 1; i < words.length; i++) {
          const w = words[i];
          const gap = w.bbox.x0 - segBox.x1;
          if (gap > gapLimit) {
            pushSegment(segWords.map(sw => sw.text.trim()).join(' '), segBox);
            segWords = [w];
            segBox = { ...w.bbox };
          } else {
            segWords.push(w);
            segBox.x0 = Math.min(segBox.x0, w.bbox.x0);
            segBox.y0 = Math.min(segBox.y0, w.bbox.y0);
            segBox.x1 = Math.max(segBox.x1, w.bbox.x1);
            segBox.y1 = Math.max(segBox.y1, w.bbox.y1);
          }
        }
        pushSegment(segWords.map(sw => sw.text.trim()).join(' '), segBox);
      } else {
        pushSegment(text, bbox);
      }
    }
    cacheDetectedBlocks(template.background.data, blocks);
    return blocks;
  } finally {
    await worker.terminate();
    canvas.width = 1;
    canvas.height = 1;
  }
}

function medianChannel(arr) {
  if (!arr.length) return 255;
  const sorted = arr.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.5)];
}

/**
 * Ink-aware masked erasure: estimates local background via edge ring interpolation
 * and only replaces pixels that diverge from the local background (plus a 1px halo
 * for anti-aliased text edges), preserving paper texture, gradients, and borders.
 */
function eraseRegionInImageData(full, w, h, sx, sy, box) {
  const px = full.data;
  const padX = Math.max(3, Math.round(3.5 * sx));
  const padY = Math.max(3, Math.round(3 * sy));
  const x0 = Math.max(2, Math.floor(box.left * sx) - padX);
  const y0 = Math.max(2, Math.floor(box.top * sy) - padY);
  const x1 = Math.min(w - 3, Math.ceil((box.left + box.width) * sx) + padX);
  const y1 = Math.min(h - 3, Math.ceil((box.top + box.height) * sy) + padY);
  const rw = Math.max(1, x1 - x0);
  const rh = Math.max(1, y1 - y0);
  const ring = Math.max(2, Math.round(2.5 * sx));

  const topRow = [];
  const botRow = [];
  for (let x = x0; x < x1; x++) {
    const tr = [], tg = [], tb = [], br = [], bg = [], bb = [];
    for (let k = 1; k <= ring; k++) {
      const ty = Math.max(0, y0 - k);
      const by = Math.min(h - 1, y1 + k - 1);
      const ti = (ty * w + x) * 4;
      const bi = (by * w + x) * 4;
      tr.push(px[ti]); tg.push(px[ti + 1]); tb.push(px[ti + 2]);
      br.push(px[bi]); bg.push(px[bi + 1]); bb.push(px[bi + 2]);
    }
    topRow.push([medianChannel(tr), medianChannel(tg), medianChannel(tb)]);
    botRow.push([medianChannel(br), medianChannel(bg), medianChannel(bb)]);
  }

  const leftCol = [];
  const rightCol = [];
  for (let y = y0; y < y1; y++) {
    const lr = [], lg = [], lb = [], rr = [], rg = [], rb = [];
    for (let k = 1; k <= ring; k++) {
      const lx = Math.max(0, x0 - k);
      const rx = Math.min(w - 1, x1 + k - 1);
      const li = (y * w + lx) * 4;
      const ri = (y * w + rx) * 4;
      lr.push(px[li]); lg.push(px[li + 1]); lb.push(px[li + 2]);
      rr.push(px[ri]); rg.push(px[ri + 1]); rb.push(px[ri + 2]);
    }
    leftCol.push([medianChannel(lr), medianChannel(lg), medianChannel(lb)]);
    rightCol.push([medianChannel(rr), medianChannel(rg), medianChannel(rb)]);
  }

  const bgGrid = new Float32Array(rw * rh * 3);
  const inkMask = new Uint8Array(rw * rh);
  const inkThreshold = 20;

  for (let y = y0; y < y1; y++) {
    const ry = y - y0;
    const v = rh > 1 ? ry / (rh - 1) : 0.5;
    const [lr, lg, lb] = leftCol[ry];
    const [rr, rg, rb] = rightCol[ry];
    for (let x = x0; x < x1; x++) {
      const rx = x - x0;
      const u = rw > 1 ? rx / (rw - 1) : 0.5;
      const [tr, tg, tb] = topRow[rx];
      const [br, bg, bb] = botRow[rx];

      const bgR = (tr * (1 - v) + br * v) * 0.72 + (lr * (1 - u) + rr * u) * 0.28;
      const bgG = (tg * (1 - v) + bg * v) * 0.72 + (lg * (1 - u) + rg * u) * 0.28;
      const bgB = (tb * (1 - v) + bb * v) * 0.72 + (lb * (1 - u) + rb * u) * 0.28;

      const gIdx = (ry * rw + rx) * 3;
      bgGrid[gIdx] = bgR;
      bgGrid[gIdx + 1] = bgG;
      bgGrid[gIdx + 2] = bgB;

      const idx = (y * w + x) * 4;
      const dist = Math.hypot(px[idx] - bgR, px[idx + 1] - bgG, px[idx + 2] - bgB);
      if (dist > inkThreshold) {
        inkMask[ry * rw + rx] = 1;
      }
    }
  }

  // Dilate ink mask by 1px to catch anti-aliased fringes around glyphs
  const dilatedMask = new Uint8Array(rw * rh);
  for (let ry = 0; ry < rh; ry++) {
    for (let rx = 0; rx < rw; rx++) {
      const pos = ry * rw + rx;
      if (inkMask[pos]) {
        dilatedMask[pos] = 2;
        continue;
      }
      for (let dy = -1; dy <= 1; dy++) {
        const ny = ry + dy;
        if (ny < 0 || ny >= rh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = rx + dx;
          if (nx >= 0 && nx < rw && inkMask[ny * rw + nx]) {
            dilatedMask[pos] = 1;
            break;
          }
        }
        if (dilatedMask[pos]) break;
      }
    }
  }

  for (let ry = 0; ry < rh; ry++) {
    const y = y0 + ry;
    for (let rx = 0; rx < rw; rx++) {
      const m = dilatedMask[ry * rw + rx];
      if (!m) continue;
      const x = x0 + rx;
      const idx = (y * w + x) * 4;
      const gIdx = (ry * rw + rx) * 3;
      const bgR = bgGrid[gIdx];
      const bgG = bgGrid[gIdx + 1];
      const bgB = bgGrid[gIdx + 2];
      // Core ink pixels get full interpolated background; 1px halo blends 75%
      const alpha = m === 2 ? 1 : 0.75;
      px[idx] = Math.round(px[idx] * (1 - alpha) + bgR * alpha);
      px[idx + 1] = Math.round(px[idx + 1] * (1 - alpha) + bgG * alpha);
      px[idx + 2] = Math.round(px[idx + 2] * (1 - alpha) + bgB * alpha);
      px[idx + 3] = 255;
    }
  }
}

export async function eraseTextBoxAndSampleInk(backgroundDataUrl, templateWidth, templateHeight, box) {
  const img = await loadImg(backgroundDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const sx = w / templateWidth;
  const sy = h / templateHeight;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);

  const { color } = sampleInkAndBg(ctx, w, h, box.left * sx, box.top * sy, box.width * sx, box.height * sy);
  const full = ctx.getImageData(0, 0, w, h);
  eraseRegionInImageData(full, w, h, sx, sy, box);
  ctx.putImageData(full, 0, 0);

  const nextUrl = canvas.toDataURL('image/jpeg', 0.93);
  canvas.width = 1;
  canvas.height = 1;
  return { backgroundDataUrl: nextUrl, color: box.color || color };
}

export async function eraseTextRegions(backgroundDataUrl, templateWidth, templateHeight, boxes) {
  const img = await loadImg(backgroundDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const sx = w / templateWidth;
  const sy = h / templateHeight;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);

  const colors = boxes.map(box => {
    if (box.color) return box.color;
    return sampleInkAndBg(ctx, w, h, box.left * sx, box.top * sy, box.width * sx, box.height * sy).color;
  });

  const full = ctx.getImageData(0, 0, w, h);
  for (const box of boxes) {
    eraseRegionInImageData(full, w, h, sx, sy, box);
  }
  ctx.putImageData(full, 0, 0);

  const nextUrl = canvas.toDataURL('image/jpeg', 0.93);
  canvas.width = 1;
  canvas.height = 1;
  return { backgroundDataUrl: nextUrl, colors };
}

/**
 * Classifies a detected OCR/PDF text block into a dynamic Batch Field or Fixed text,
 * and suggests a clean field label.
 */
export function classifyDetectedBlock(block, templateWidth, templateHeight, existingLabels = []) {
  const raw = String(block.text ?? '').trim();
  const used = new Set(existingLabels.map(l => l.toLowerCase()));
  const uniqueLabel = base => {
    if (!used.has(base.toLowerCase())) {
      used.add(base.toLowerCase());
      return base;
    }
    let idx = 2;
    while (used.has(`${base} ${idx}`.toLowerCase())) idx++;
    const candidate = `${base} ${idx}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };

  // Explicit template placeholders: {{Name}}, [Date], <Title>, ____
  const tokenMatch = raw.match(/^\{\{\s*([^}]+)\s*\}\}$|^\[([^\]]+)\]$|^<([^>]+)>$/);
  if (tokenMatch) {
    const label = (tokenMatch[1] || tokenMatch[2] || tokenMatch[3] || 'Field').trim().slice(0, 80);
    return { fixed: false, label: uniqueLabel(label), align: guessAlign(block, templateWidth) };
  }
  if (/^_{3,}$/.test(raw)) {
    return { fixed: false, label: uniqueLabel('Field'), align: guessAlign(block, templateWidth) };
  }

  // Date patterns: DD/MM/YYYY, DD MONTH YYYY, MONTH DD YYYY, or MONTH YYYY
  if (
    /\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/i.test(raw) ||
    /\b(?:\d{1,2}\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{1,2},?)?\s+\d{2,4}\b/i.test(raw)
  ) {
    return { fixed: false, label: uniqueLabel('Date'), align: guessAlign(block, templateWidth) };
  }

  // Serial / Certificate ID / Ticket code
  if (/^(?:id|no\.?|cert|ref|#)?\s*[A-Z]{2,6}[-/]\w+[-/]\d+|#\d{3,}/i.test(raw)) {
    return { fixed: false, label: uniqueLabel('Certificate No.'), align: guessAlign(block, templateWidth) };
  }

  // Email
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return { fixed: false, label: uniqueLabel('Email'), align: guessAlign(block, templateWidth) };
  }

  // Numeric + unit/status values (e.g. "10 SUPERVISED", "24 HOURS")
  if (/^\d{1,4}\s+[A-Za-z]{3,20}$/.test(raw)) {
    return { fixed: false, label: uniqueLabel('Value'), align: guessAlign(block, templateWidth) };
  }

  // Known static headings / boilerplate phrases
  const isBoilerplate = /\b(certificate|completion|professional training|authority|official|health care|seal|awarded|presented|achievement|appreciation|recognition|diploma|this is to certify|has successfully|programme|components|demonstrated|in witness|signature|director|instructor|authorized|signatory|reg\.?\s*no|license|practice|dr\.)\b/i.test(raw);
  if (isBoilerplate || (block.top < templateHeight * 0.24 && raw.length >= 4 && raw === raw.toUpperCase())) {
    return { fixed: true, label: uniqueLabel(raw.slice(0, 40)), align: guessAlign(block, templateWidth) };
  }

  // Non-boilerplate lines in the main content area (names, titles/roles, custom values)
  const inMainBand = block.top >= templateHeight * 0.24 && block.top <= templateHeight * 0.72;
  const words = raw.split(/\s+/);
  const looksLikePersonName = words.length >= 2 && words.length <= 5 && words.every(w => /^[A-Za-z][A-Za-z.'-]*$/.test(w));
  if (inMainBand && (looksLikePersonName || block.size >= 14)) {
    const labelBase = !used.has('name') ? 'Name' : !used.has('role') ? 'Role' : 'Field';
    return { fixed: false, label: uniqueLabel(labelBase), align: guessAlign(block, templateWidth) };
  }

  return { fixed: true, label: uniqueLabel(raw.slice(0, 40) || 'Text'), align: guessAlign(block, templateWidth) };
}

function guessAlign(block, templateWidth) {
  const centerX = block.left + block.width / 2;
  if (block.width < templateWidth * 0.55 && Math.abs(centerX - templateWidth / 2) < templateWidth * 0.08) {
    return 'center';
  }
  return 'left';
}
