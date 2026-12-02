import { fileStem } from './model.mjs';
import { cacheDetectedBlocks, extractPdfTextLines } from './ocr.js';

const renderScale = 2.5;
const maximumCanvasPixels = 12_000_000;
const artworkCache = new Map();
const qrCache = new Map();
const previewRevision = new WeakMap();

function textFor(field, record) {
  if (field.kind === 'image' || field.kind === 'shape') return '';
  const value = !field.fixed && Object.prototype.hasOwnProperty.call(record, field.id)
    ? record[field.id]
    : undefined;
  const normalized = String(value ?? field.defaultValue ?? '').trim().replace(/\s+/g, ' ');
  return field.uppercase ? normalized.toUpperCase() : normalized;
}

function qrValueFor(field, record) {
  if (field.kind !== 'qr') return '';
  const value = !field.fixed && Object.prototype.hasOwnProperty.call(record, field.id)
    ? record[field.id]
    : undefined;
  return String(value ?? field.defaultValue ?? '').trim();
}

function imageSrcFor(field, record) {
  if (field.kind !== 'image') return '';
  const value = !field.fixed && Object.prototype.hasOwnProperty.call(record, field.id)
    ? record[field.id]
    : undefined;
  return String(value ?? field.defaultValue ?? '').trim();
}

function typography(field, size) {
  const family = field.font === 'serif' ? 'Georgia, serif' : 'Arial, sans-serif';
  const style = field.italic ? 'italic ' : '';
  const weight = field.weight === 'bold' ? '700 ' : '';
  return `${style}${weight}${size}px ${family}`;
}

export function fieldBounds(field) {
  if (field.kind === 'image' || field.kind === 'qr' || field.kind === 'shape') {
    return { left: field.x, top: field.y, width: field.width, height: field.height ?? 120 };
  }
  return { left: field.x, top: field.y - field.size * 0.65, width: field.width, height: field.size * 1.3 };
}

function fittedFontSize(context, field, text) {
  let size = field.size;
  context.font = typography(field, size);
  const measured = context.measureText(text).width;
  if (measured <= field.width) return size;
  if (field.autoFit) {
    return Math.max(7, size * (field.width / measured));
  }
  return size * (field.width / measured);
}

function fits(context, template, field, value) {
  context.font = typography(field, field.autoFit ? 7 : field.size);
  const { top, width, height } = fieldBounds(field);
  return context.measureText(value).width <= width && top >= 0 && top + height <= template.height;
}

export function inspectRecords(template, records, canFit) {
  return records.flatMap((record, row) => template.fields.flatMap((field) => {
    if (field.kind === 'shape') return [];
    if (field.kind === 'image') {
      const src = imageSrcFor(field, record);
      if (!src && field.required && !field.fixed) {
        return [{ row, type: 'required', message: `${field.label} is required.` }];
      }
      return [];
    }
    if (field.kind === 'qr') {
      const val = qrValueFor(field, record);
      if (!val && field.required && !field.fixed) {
        return [{ row, type: 'required', message: `${field.label} is required.` }];
      }
      return [];
    }
    const value = textFor(field, record);
    if (!value && field.required && !field.fixed) {
      return [{ row, type: 'required', message: `${field.label} is required.` }];
    }
    if (value && !canFit(field, value)) {
      return [{ row, type: 'overflow', message: `${field.label} may need a smaller font or more space. Check the preview.` }];
    }
    return [];
  }));
}

export function documentNames(template, records, ext = 'pdf') {
  const allocated = new Set();
  const title = fileStem(template.title);
  const firstField = template.fields.find(field => !field.fixed && field.kind !== 'image' && field.kind !== 'shape');
  return records.map((record, row) => {
    const defaultStem = records.length === 1 ? title : `${title}-${row + 1}`;
    const value = firstField && textFor(firstField, record);
    const stem = value ? fileStem(value) : defaultStem;
    let candidate = stem;
    let index = 2;
    while (allocated.has(candidate.toLowerCase())) candidate = `${stem}-${index++}`;
    allocated.add(candidate.toLowerCase());
    return `${candidate}.${ext}`;
  });
}

export function findIssues(template, records) {
  const context = document.createElement('canvas').getContext('2d');
  return inspectRecords(template, records, (field, value) => fits(context, template, field, value));
}

function paintText(context, text, x, y, size, font, color, align = 'center') {
  context.fillStyle = color;
  context.font = `${size}px ${font}`;
  context.textAlign = align;
  context.textBaseline = 'middle';
  context.fillText(text, x, y);
}

function paintCertificate(context, width, height) {
  context.save();
  context.scale(width / 842, height / 595);
  context.fillStyle = '#fbf8ef';
  context.fillRect(0, 0, 842, 595);
  context.strokeStyle = '#8d653e';
  context.lineWidth = 1.2;
  context.strokeRect(32, 30, 778, 535);
  context.lineWidth = 0.5;
  context.strokeRect(39, 37, 764, 521);
  context.fillStyle = '#8d653e';
  for (const [x, y] of [[35.5, 33.5], [806.5, 33.5], [35.5, 561.5], [806.5, 561.5]]) {
    context.save();
    context.translate(x, y);
    context.rotate(Math.PI / 4);
    context.fillRect(-5, -5, 10, 10);
    context.restore();
  }
  paintText(context, 'S A M P L E   S T U D I O', 421, 118, 12, 'Arial, sans-serif', '#765539');
  paintText(context, 'Certificate', 421, 182, 60, 'Georgia, serif', '#232b24');
  paintText(context, 'O F   C O M P L E T I O N', 421, 228, 16, 'Arial, sans-serif', '#765539');
  paintText(context, 'This certificate is presented to', 421, 273, 15, 'Georgia, serif', '#5b6058');
  context.beginPath();
  context.moveTo(270, 362);
  context.lineTo(572, 362);
  context.stroke();
  paintText(context, 'For completing the Sample Studio workshop.', 421, 398, 17, 'Georgia, serif', '#3d463d');
  context.beginPath();
  context.arc(421, 475, 22, 0, Math.PI * 2);
  context.stroke();
  paintText(context, '✦', 421, 475, 22, 'Georgia, serif', '#8d653e');
  context.restore();
}

function paintBadge(context, width, height) {
  context.fillStyle = '#f0e9dc';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#284335';
  context.fillRect(0, 0, width, height * 0.22);
  paintText(context, 'SAMPLE STUDIO', width / 2, height * 0.11, height * 0.055, 'Arial, sans-serif', '#fff', 'center');
  context.strokeStyle = '#9e7e53';
  context.lineWidth = 1;
  context.strokeRect(width * 0.06, height * 0.29, width * 0.88, height * 0.63);
}

function paintEventPass(context, width, height) {
  context.fillStyle = '#fafaf7';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#154c3a';
  context.fillRect(0, 0, width, 86);
  paintText(context, 'SUMMIT 2026', 28, 36, 11, 'Arial, sans-serif', '#b8ddd0', 'left');
  paintText(context, 'CONFERENCE PASS', 28, 56, 17, 'Arial, sans-serif', '#ffffff', 'left');
  context.strokeStyle = '#dbe4de';
  context.lineWidth = 1;
  context.strokeRect(12, 12, width - 24, height - 24);
  paintText(context, 'ADMIT ONE · SCAN AT ENTRY', 28, height - 28, 9, 'Arial, sans-serif', '#6d8279', 'left');
}

function paintInvoice(context, width, height) {
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#154c3a';
  context.fillRect(0, 0, width, 10);
  paintText(context, 'INVOICE', 48, 86, 32, 'Arial, sans-serif', '#154c3a', 'left');
  paintText(context, 'PAPERBATCH STUDIO', width - 48, 78, 11, 'Arial, sans-serif', '#4d655c', 'right');
  paintText(context, 'hello@paperbatch.app', width - 48, 96, 10, 'Arial, sans-serif', '#7a8e85', 'right');
  paintText(context, 'BILLED TO', 48, 184, 9.5, 'Arial, sans-serif', '#7a8e85', 'left');
  paintText(context, 'DESCRIPTION', 48, 304, 9.5, 'Arial, sans-serif', '#7a8e85', 'left');
  paintText(context, 'TOTAL', width - 48, 304, 9.5, 'Arial, sans-serif', '#7a8e85', 'right');
  context.strokeStyle = '#e5ece8';
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(48, 316);
  context.lineTo(width - 48, 316);
  context.stroke();
}

function paintIdCard(context, width, height) {
  context.fillStyle = '#f8faf8';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#154c3a';
  context.fillRect(0, 0, width, 36);
  paintText(context, 'STAFF CREDENTIAL', 20, 19, 10, 'Arial, sans-serif', '#ffffff', 'left');
  context.strokeStyle = '#d3dfd7';
  context.lineWidth = 1;
  context.strokeRect(1, 1, width - 2, height - 2);
}

async function getQrImage(value, color) {
  const key = `${color}|${value}`;
  if (!qrCache.has(key)) {
    if (qrCache.size >= 80) qrCache.delete(qrCache.keys().next().value);
    qrCache.set(key, (async () => {
      const QRCode = await import('qrcode');
      const url = await QRCode.toDataURL(value, {
        width: 320,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: color || '#18332d', light: '#00000000' },
      });
      return readArtwork(url);
    })());
  }
  return qrCache.get(key);
}

function readArtwork(source) {
  if (!artworkCache.has(source)) {
    if (artworkCache.size >= 20) artworkCache.delete(artworkCache.keys().next().value);
    artworkCache.set(source, new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => {
        artworkCache.delete(source);
        reject(new Error('This artwork could not be read.'));
      };
      image.src = source;
    }));
  }
  return artworkCache.get(source);
}

async function loadFieldImages(template, record) {
  const loaded = new Map();
  const tasks = [];
  for (const field of template.fields) {
    if (field.kind === 'image') {
      const src = imageSrcFor(field, record);
      if (!src) continue;
      tasks.push(readArtwork(src).then(img => loaded.set(field.id, img)).catch(() => {}));
    } else if (field.kind === 'qr') {
      const val = qrValueFor(field, record);
      if (!val) continue;
      tasks.push(getQrImage(val, field.color).then(img => loaded.set(field.id, img)).catch(() => {}));
    }
  }
  await Promise.all(tasks);
  return loaded;
}

function paintShape(context, field) {
  const box = fieldBounds(field);
  context.save();
  context.globalAlpha = field.opacity ?? 1;
  const hasFill = field.fill && field.fill !== 'none';
  const hasStroke = field.stroke && field.stroke !== 'none' && (field.strokeWidth ?? 0) > 0;
  context.fillStyle = hasFill ? field.fill : 'transparent';
  context.strokeStyle = hasStroke ? field.stroke : 'transparent';
  context.lineWidth = field.strokeWidth ?? 1.5;

  if (field.shape === 'line') {
    const cy = box.top + box.height / 2;
    context.beginPath();
    context.moveTo(box.left, cy);
    context.lineTo(box.left + box.width, cy);
    if (hasStroke) context.stroke();
    context.restore();
    return;
  }

  context.beginPath();
  if (field.shape === 'circle') {
    context.ellipse(box.left + box.width / 2, box.top + box.height / 2, box.width / 2, box.height / 2, 0, 0, Math.PI * 2);
  } else {
    const r = Math.min(field.radius ?? 0, box.width / 2, box.height / 2);
    context.roundRect(box.left, box.top, box.width, box.height, r);
  }
  if (hasFill) context.fill();
  if (hasStroke) context.stroke();
  context.restore();
}

function paintImageBox(context, field, image) {
  const box = fieldBounds(field);
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;
  context.save();
  context.beginPath();
  context.rect(box.left, box.top, box.width, box.height);
  context.clip();
  const scale = field.imageFit === 'contain'
    ? Math.min(box.width / iw, box.height / ih)
    : Math.max(box.width / iw, box.height / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = box.left + (box.width - dw) / 2;
  const dy = box.top + (box.height - dh) / 2;
  context.drawImage(image, dx, dy, dw, dh);
  context.restore();
}

function paintBase(context, template, image) {
  const { width, height } = template;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  if (image) {
    context.drawImage(image, 0, 0, width, height);
  } else if (template.demo === 'certificate') {
    paintCertificate(context, width, height);
  } else if (template.demo === 'badge') {
    paintBadge(context, width, height);
  } else if (template.demo === 'event-pass') {
    paintEventPass(context, width, height);
  } else if (template.demo === 'invoice') {
    paintInvoice(context, width, height);
  } else if (template.demo === 'id-card') {
    paintIdCard(context, width, height);
  }
}

function drawHandles(context, box, templateWidth, isImage) {
  const r = Math.max(3.2, Math.min(5.2, templateWidth * 0.0058));
  const midY = box.top + box.height / 2;
  const midX = box.left + box.width / 2;
  const points = [
    [box.left, box.top],
    [box.left + box.width, box.top],
    [box.left, box.top + box.height],
    [box.left + box.width, box.top + box.height],
    [box.left, midY],
    [box.left + box.width, midY],
  ];
  if (isImage) points.push([midX, box.top], [midX, box.top + box.height]);

  context.save();
  context.fillStyle = '#ffffff';
  context.strokeStyle = '#144d3b';
  context.lineWidth = 1.4;
  for (const [hx, hy] of points) {
    context.beginPath();
    context.arc(hx, hy, r, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
  context.restore();
}

function drawBadgePill(context, box, template, text) {
  if (!text) return;
  context.save();
  const fontSize = Math.max(8, Math.min(11, template.width * 0.013));
  context.font = `600 ${fontSize}px Arial, sans-serif`;
  const padX = 6;
  const padY = 3;
  const w = context.measureText(text).width + padX * 2;
  const h = fontSize + padY * 2;
  const bx = Math.max(4, Math.min(template.width - w - 4, box.left));
  const by = box.top - h - 5 >= 4 ? box.top - h - 5 : Math.min(template.height - h - 4, box.top + box.height + 5);
  context.fillStyle = '#144d3b';
  context.beginPath();
  context.roundRect(bx, by, w, h, 4);
  context.fill();
  context.fillStyle = '#ffffff';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillText(text, bx + padX, by + h / 2);
  context.restore();
}

function paintFields(context, template, record, { guides = false, selected = null, hovered = null, highlightField = null, snapLines = [], badgeText = '', images = null, detectedBlocks = [], hoveredBlock = null } = {}) {
  if (guides && detectedBlocks.length) {
    for (const block of detectedBlocks) {
      const isHot = hoveredBlock === block.id;
      context.save();
      context.fillStyle = isHot ? 'rgba(14, 116, 144, 0.18)' : 'rgba(14, 116, 144, 0.04)';
      context.strokeStyle = isHot ? '#0e7490' : 'rgba(14, 116, 144, 0.25)';
      context.lineWidth = isHot ? 1.5 : 0.7;
      context.fillRect(block.left, block.top, block.width, block.height);
      context.strokeRect(block.left, block.top, block.width, block.height);
      context.restore();
    }
  }
  if (guides && snapLines.length) {
    context.save();
    context.strokeStyle = '#d94862';
    context.lineWidth = 0.9;
    context.setLineDash([4, 3]);
    for (const line of snapLines) {
      context.beginPath();
      if (line.axis === 'x') {
        context.moveTo(line.pos, 0);
        context.lineTo(line.pos, template.height);
      } else {
        context.moveTo(0, line.pos);
        context.lineTo(template.width, line.pos);
      }
      context.stroke();
    }
    context.restore();
  }

  let selectedBox = null;
  let selectedIsImage = false;

  for (const field of template.fields) {
    const isSelected = selected === field.id;
    const isHovered = hovered === field.id && !isSelected;
    const box = fieldBounds(field);
    if (isSelected) {
      selectedBox = box;
      selectedIsImage = field.kind === 'image' || field.kind === 'qr' || field.kind === 'shape';
    }

    if (field.kind === 'shape') {
      paintShape(context, field);
      if (guides && (isSelected || isHovered)) {
        context.save();
        context.strokeStyle = isSelected ? '#144d3b' : '#2d7a60';
        context.lineWidth = isSelected ? 1.4 : 1.1;
        context.strokeRect(box.left, box.top, box.width, box.height);
        context.restore();
      }
      continue;
    }

    if (field.kind === 'image' || field.kind === 'qr') {
      const img = images?.get(field.id);
      if (img) {
        if (field.kind === 'qr') {
          context.drawImage(img, box.left, box.top, box.width, box.height);
        } else {
          paintImageBox(context, field, img);
        }
      } else if (guides) {
        context.save();
        context.fillStyle = isSelected ? 'rgba(20, 77, 59, 0.08)' : 'rgba(20, 77, 59, 0.04)';
        context.fillRect(box.left, box.top, box.width, box.height);
        context.fillStyle = '#486157';
        context.font = '600 11px Arial, sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(field.kind === 'qr' ? 'QR' : field.label, box.left + box.width / 2, box.top + box.height / 2, box.width - 8);
        context.restore();
      }
      if ((guides && (isSelected || isHovered || !img)) || (!guides && highlightField === field.id)) {
        context.save();
        if (!guides && highlightField === field.id) {
          context.fillStyle = 'rgba(20, 77, 59, 0.1)';
          context.fillRect(box.left, box.top, box.width, box.height);
        }
        context.strokeStyle = !guides ? '#144d3b' : isSelected ? '#144d3b' : isHovered ? '#2d7a60' : '#8c9a8e';
        context.lineWidth = !guides ? 1.8 : isSelected ? 1.5 : isHovered ? 1.2 : 0.9;
        context.setLineDash(!guides || isSelected || isHovered ? [] : [4, 3]);
        context.strokeRect(box.left, box.top, box.width, box.height);
        context.restore();
      }
      continue;
    }

    const value = textFor(field, record);
    if ((guides && (isSelected || isHovered || !value)) || (!guides && highlightField === field.id)) {
      context.save();
      if (isSelected || isHovered || (!guides && highlightField === field.id)) {
        context.fillStyle = isSelected || (!guides && highlightField === field.id) ? 'rgba(20, 77, 59, 0.1)' : 'rgba(20, 77, 59, 0.025)';
        context.fillRect(box.left, box.top, box.width, box.height);
      }
      context.strokeStyle = !guides ? '#144d3b' : isSelected ? '#144d3b' : isHovered ? '#2d7a60' : '#8c9a8e';
      context.lineWidth = !guides ? 1.8 : isSelected ? 1.4 : isHovered ? 1.15 : 0.85;
      context.setLineDash(!guides || isSelected || isHovered ? [] : [4, 3]);
      context.strokeRect(box.left, box.top, box.width, box.height);
      context.restore();
    }
    if (!value && !guides) continue;
    context.textAlign = field.align;
    context.textBaseline = 'middle';
    context.fillStyle = value ? field.color : '#66776b';
    const offset = field.align === 'center' ? field.width / 2 : field.align === 'right' ? field.width : 0;
    const maxWidth = field.width;
    const text = value || field.label;
    const finalSize = fittedFontSize(context, field, text);
    context.font = typography(field, finalSize);
    context.fillText(text, field.x + offset, field.y, maxWidth);
  }

  if (guides && selectedBox) {
    drawHandles(context, selectedBox, template.width, selectedIsImage);
    if (badgeText) drawBadgePill(context, selectedBox, template, badgeText);
  }
}

function fitScale(width, height, requested = renderScale) {
  return Math.min(requested, Math.sqrt(maximumCanvasPixels / (width * height)), 4096 / Math.max(width, height));
}

function resetCanvas(canvas, width, height, scale) {
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not allocate a drawing surface.');
  context.scale(canvas.width / width, canvas.height / height);
  return context;
}

export async function drawDocument(canvas, template, record = {}, options = {}) {
  const revision = Symbol();
  previewRevision.set(canvas, revision);
  const [image, images] = await Promise.all([
    template.background ? readArtwork(template.background.data) : Promise.resolve(null),
    loadFieldImages(template, record),
  ]);
  if (previewRevision.get(canvas) !== revision) return;
  const { width, height } = template;
  const context = resetCanvas(canvas, width, height, fitScale(width, height, options.scale ?? 1));
  paintBase(context, template, image);
  paintFields(context, template, record, { ...options, images });
}

export async function preparePhoto(file) {
  if (!file || file.size > 25 * 1024 * 1024) throw new Error('Choose a photo under 25 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const maxSide = 720;
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    canvas.width = 1;
    canvas.height = 1;
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function imageToCanvas(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error('Choose an image below 40 megapixels.');
    const pointsPerPixel = 842 / Math.max(image.naturalWidth, image.naturalHeight);
    const width = Math.round(image.naturalWidth * pointsPerPixel);
    const height = Math.round(image.naturalHeight * pointsPerPixel);
    if (Math.min(width, height) < 16) throw new Error('The artwork is too narrow for a document page.');
    const canvas = document.createElement('canvas');
    const context = resetCanvas(canvas, width, height, fitScale(width, height));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return { width, height, canvas };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pdfToCanvas(file) {
  const [pdfjs, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const loading = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const dimensions = page.getViewport({ scale: 1 });
    const { width, height } = dimensions;
    if (Math.min(width, height) < 16 || Math.max(width, height) > 2880) {
      throw new Error('The PDF page measurements fall outside the supported range.');
    }
    const viewport = page.getViewport({ scale: fitScale(width, height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
    let detected = [];
    try {
      const textContent = await page.getTextContent();
      detected = extractPdfTextLines(textContent, page.getViewport({ scale: 1 }));
    } catch {
      detected = [];
    }
    return { width, height, canvas, detected };
  } finally {
    await loading.destroy();
  }
}

export async function prepareArtwork(file) {
  if (!file || file.size > 25 * 1024 * 1024) throw new Error('Choose one artwork file under 25 MB.');
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const pdf = type === 'application/pdf' || (!type && name.endsWith('.pdf'));
  const image = /^(image\/png|image\/jpeg)$/.test(type) || (!type && /\.(png|jpe?g)$/.test(name));
  if (!pdf && !image) throw new Error('Choose a PDF, PNG, or JPEG file.');
  const { width, height, canvas, detected } = await (pdf ? pdfToCanvas(file) : imageToCanvas(file));
  const jpeg = canvas.toDataURL('image/jpeg', 0.92);
  canvas.width = 1;
  canvas.height = 1;
  if (detected?.length) cacheDetectedBlocks(jpeg, detected);
  return { width, height, background: { type: 'image/jpeg', data: jpeg }, demo: null };
}

function encodeCanvas(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The browser could not encode the document artwork.'));
        return;
      }
      blob.arrayBuffer().then(resolve, reject);
    }, type, quality);
  });
}

function encodeCanvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('The browser could not encode the image.'));
      else resolve(blob);
    }, type, quality);
  });
}

function layerMetrics(template) {
  const { width, height, fields } = template;
  if (!fields.length) return null;
  const boxes = fields.map(fieldBounds);
  const margin = 6;
  const left = Math.max(0, Math.floor(Math.min(...boxes.map(box => box.left)) - margin));
  const top = Math.max(0, Math.floor(Math.min(...boxes.map(box => box.top)) - margin));
  const right = Math.min(width, Math.ceil(Math.max(...boxes.map(box => box.left + box.width)) + margin));
  const bottom = Math.min(height, Math.ceil(Math.max(...boxes.map(box => box.top + box.height)) + margin));
  return { left, top, width: right - left, height: bottom - top };
}

function hexToPdfRgb(hex, rgbFn) {
  const clean = String(hex || '#18332d').replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgbFn(r, g, b);
}

function isWinAnsiSafe(text) {
  return /^[\x20-\x7E\xA0-\xFF]*$/.test(text);
}

async function getPdfFonts(pdf, StandardFonts) {
  return {
    serif: {
      regular: await pdf.embedFont(StandardFonts.TimesRoman),
      bold: await pdf.embedFont(StandardFonts.TimesRomanBold),
      italic: await pdf.embedFont(StandardFonts.TimesRomanItalic),
      boldItalic: await pdf.embedFont(StandardFonts.TimesRomanBoldItalic),
    },
    sans: {
      regular: await pdf.embedFont(StandardFonts.Helvetica),
      bold: await pdf.embedFont(StandardFonts.HelveticaBold),
      italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
      boldItalic: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
    },
  };
}

function pickPdfFont(fonts, field) {
  const family = field.font === 'serif' ? fonts.serif : fonts.sans;
  if (field.weight === 'bold' && field.italic) return family.boldItalic;
  if (field.weight === 'bold') return family.bold;
  if (field.italic) return family.italic;
  return family.regular;
}

async function addPage(pdf, template, base, canvas, metrics, scale, record, pdfLib) {
  const { width, height } = template;
  const page = pdf.addPage([width, height]);
  if (base) page.drawImage(base, { x: 0, y: 0, width, height });
  if (!metrics) return;

  const canVector = template.fields.every(f => {
    if (f.kind === 'image' || f.kind === 'qr' || f.kind === 'shape') return true;
    const val = textFor(f, record);
    return !val || isWinAnsiSafe(val);
  });

  const images = await loadFieldImages(template, record);
  if (!canVector) {
    const context = resetCanvas(canvas, metrics.width, metrics.height, scale);
    context.translate(-metrics.left, -metrics.top);
    paintFields(context, template, record, { images });
    const layer = await pdf.embedPng(await encodeCanvas(canvas, 'image/png'));
    page.drawImage(layer, { x: metrics.left, y: height - metrics.top - metrics.height, width: metrics.width, height: metrics.height });
    return;
  }

  const { StandardFonts, rgb } = pdfLib;
  const fonts = await getPdfFonts(pdf, StandardFonts);
  const measureCtx = canvas.getContext('2d');

  for (const field of template.fields) {
    const box = fieldBounds(field);
    if (field.kind === 'shape') {
      const pdfY = height - box.top - box.height;
      const opacity = field.opacity ?? 1;
      const fillColor = field.fill && field.fill !== 'none' ? hexToPdfRgb(field.fill, rgb) : undefined;
      const borderColor = field.stroke && field.stroke !== 'none' && (field.strokeWidth ?? 0) > 0
        ? hexToPdfRgb(field.stroke, rgb)
        : undefined;
      const borderWidth = borderColor ? (field.strokeWidth ?? 1.5) : 0;

      if (field.shape === 'line') {
        if (borderColor) {
          const cy = height - (box.top + box.height / 2);
          page.drawLine({
            start: { x: box.left, y: cy },
            end: { x: box.left + box.width, y: cy },
            thickness: borderWidth,
            color: borderColor,
            opacity,
          });
        }
      } else if (field.shape === 'circle') {
        page.drawEllipse({
          x: box.left + box.width / 2,
          y: pdfY + box.height / 2,
          xScale: box.width / 2,
          yScale: box.height / 2,
          color: fillColor,
          borderColor,
          borderWidth,
          opacity,
          borderOpacity: opacity,
        });
      } else {
        page.drawRectangle({
          x: box.left,
          y: pdfY,
          width: box.width,
          height: box.height,
          color: fillColor,
          borderColor,
          borderWidth,
          opacity,
          borderOpacity: opacity,
        });
      }
      continue;
    }

    if (field.kind === 'image' || field.kind === 'qr') {
      const img = images.get(field.id);
      if (!img) continue;
      const imgCanvas = document.createElement('canvas');
      imgCanvas.width = Math.max(1, Math.round(box.width * scale));
      imgCanvas.height = Math.max(1, Math.round(box.height * scale));
      const ictx = imgCanvas.getContext('2d');
      ictx.scale(imgCanvas.width / box.width, imgCanvas.height / box.height);
      ictx.translate(-box.left, -box.top);
      if (field.kind === 'qr') {
        ictx.drawImage(img, box.left, box.top, box.width, box.height);
      } else {
        paintImageBox(ictx, field, img);
      }
      const pngBytes = await encodeCanvas(imgCanvas, 'image/png');
      imgCanvas.width = 1;
      imgCanvas.height = 1;
      const embedded = await pdf.embedPng(pngBytes);
      page.drawImage(embedded, {
        x: box.left,
        y: height - box.top - box.height,
        width: box.width,
        height: box.height,
      });
      continue;
    }

    const value = textFor(field, record);
    if (!value) continue;
    const pdfFont = pickPdfFont(fonts, field);
    let size = field.size;
    if (measureCtx) {
      size = fittedFontSize(measureCtx, field, value);
    }
    const textWidth = pdfFont.widthOfTextAtSize(value, size);
    const pdfSize = textWidth > field.width ? size * (field.width / textWidth) : size;
    const actualWidth = pdfFont.widthOfTextAtSize(value, pdfSize);
    const textX = field.align === 'center'
      ? field.x + (field.width - actualWidth) / 2
      : field.align === 'right'
        ? field.x + field.width - actualWidth
        : field.x;
    const textY = height - field.y - pdfSize * 0.34;
    page.drawText(value, {
      x: textX,
      y: textY,
      size: pdfSize,
      font: pdfFont,
      color: hexToPdfRgb(field.color, rgb),
    });
  }
}

export async function outputImage(template, record = {}, format = 'png') {
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const canvas = document.createElement('canvas');
  try {
    await drawDocument(canvas, template, record, { scale: fitScale(template.width, template.height) });
    const blob = await encodeCanvasBlob(canvas, mime, format === 'jpeg' ? 0.94 : undefined);
    const names = documentNames(template, [record], ext);
    return { blob, name: names[0] };
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}

export async function outputDocuments(template, records, mode, onProgress = () => {}) {
  if (!records.length) throw new Error('Add at least one record to export.');
  if (!['single', 'combined', 'zip', 'png', 'jpeg'].includes(mode)) throw new Error('Choose a valid export format.');
  if ((mode === 'single' || mode === 'png' || mode === 'jpeg') && records.length !== 1) {
    throw new Error('Select one record for single-document export.');
  }
  if (findIssues(template, records).some(({ type }) => type === 'required')) {
    throw new Error('Fill the required fields before exporting.');
  }
  if (mode === 'png' || mode === 'jpeg') {
    const imgResult = await outputImage(template, records[0], mode);
    onProgress(1);
    return imgResult;
  }
  const pdfLib = await import('pdf-lib');
  const { PDFDocument } = pdfLib;
  const { width, height } = template;
  const scale = fitScale(width, height);
  const metrics = layerMetrics(template);
  const canvas = document.createElement('canvas');
  const title = fileStem(template.title);
  const names = documentNames(template, records);
  try {
    let background = null;
    if (template.background || template.demo) {
      const image = template.background ? await readArtwork(template.background.data) : null;
      paintBase(resetCanvas(canvas, width, height, scale), template, image);
      background = await encodeCanvas(canvas, 'image/jpeg', 0.96);
    }
    const createPdf = async () => {
      const pdf = await PDFDocument.create({ updateMetadata: false });
      return { pdf, base: background ? await pdf.embedJpg(background) : null };
    };
    if (mode === 'zip') {
      const { zipSync } = await import('fflate');
      const files = Object.create(null);
      for (const [index, record] of records.entries()) {
        const { pdf, base } = await createPdf();
        await addPage(pdf, template, base, canvas, metrics, scale, record, pdfLib);
        files[names[index]] = await pdf.save();
        onProgress((index + 1) / records.length);
      }
      return { blob: new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), name: `${title}.zip` };
    }
    const { pdf, base } = await createPdf();
    for (const [index, record] of records.entries()) {
      await addPage(pdf, template, base, canvas, metrics, scale, record, pdfLib);
      onProgress((index + 1) / records.length);
    }
    const name = mode === 'single' ? names[0] : `${title}-batch.pdf`;
    return { blob: new Blob([await pdf.save()], { type: 'application/pdf' }), name };
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}
