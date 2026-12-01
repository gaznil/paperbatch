import { fileStem } from './model.mjs';

const renderScale = 2.5;
const maximumCanvasPixels = 12_000_000;
const artworkCache = new Map();
const previewRevision = new WeakMap();

function textFor(field, record) {
  if (field.kind === 'image') return '';
  const value = !field.fixed && Object.prototype.hasOwnProperty.call(record, field.id)
    ? record[field.id]
    : undefined;
  return String(value ?? field.defaultValue ?? '').trim().replace(/\s+/g, ' ');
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
  if (field.kind === 'image') {
    return { left: field.x, top: field.y, width: field.width, height: field.height ?? 120 };
  }
  return { left: field.x, top: field.y - field.size * 0.65, width: field.width, height: field.size * 1.3 };
}

function fits(context, template, field, value) {
  context.font = typography(field, field.size);
  const { top, width, height } = fieldBounds(field);
  return context.measureText(value).width <= width && top >= 0 && top + height <= template.height;
}

export function inspectRecords(template, records, canFit) {
  return records.flatMap((record, row) => template.fields.flatMap((field) => {
    if (field.kind === 'image') {
      const src = imageSrcFor(field, record);
      if (!src && field.required && !field.fixed) {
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
  const firstField = template.fields.find(field => !field.fixed && field.kind !== 'image');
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
    if (field.kind !== 'image') continue;
    const src = imageSrcFor(field, record);
    if (!src) continue;
    tasks.push(readArtwork(src).then(img => loaded.set(field.id, img)).catch(() => {}));
  }
  await Promise.all(tasks);
  return loaded;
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

function paintFields(context, template, record, { guides = false, selected = null, hovered = null, snapLines = [], badgeText = '', images = null } = {}) {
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
      selectedIsImage = field.kind === 'image';
    }

    if (field.kind === 'image') {
      const img = images?.get(field.id);
      if (img) {
        paintImageBox(context, field, img);
      } else if (guides) {
        context.save();
        context.fillStyle = isSelected ? 'rgba(20, 77, 59, 0.08)' : 'rgba(20, 77, 59, 0.04)';
        context.fillRect(box.left, box.top, box.width, box.height);
        context.fillStyle = '#486157';
        context.font = '600 11px Arial, sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(field.label, box.left + box.width / 2, box.top + box.height / 2, box.width - 8);
        context.restore();
      }
      if (guides) {
        context.save();
        context.strokeStyle = isSelected ? '#144d3b' : isHovered ? '#2d7a60' : '#8c9a8e';
        context.lineWidth = isSelected ? 1.5 : isHovered ? 1.2 : 0.9;
        context.setLineDash(isSelected || isHovered ? [] : [4, 3]);
        context.strokeRect(box.left, box.top, box.width, box.height);
        context.restore();
      }
      continue;
    }

    const value = textFor(field, record);
    if (guides) {
      context.save();
      if (isSelected || isHovered) {
        context.fillStyle = isSelected ? 'rgba(20, 77, 59, 0.05)' : 'rgba(20, 77, 59, 0.025)';
        context.fillRect(box.left, box.top, box.width, box.height);
      }
      context.strokeStyle = isSelected ? '#144d3b' : isHovered ? '#2d7a60' : '#8c9a8e';
      context.lineWidth = isSelected ? 1.4 : isHovered ? 1.15 : 0.85;
      context.setLineDash(isSelected || isHovered ? [] : [4, 3]);
      context.strokeRect(box.left, box.top, box.width, box.height);
      context.restore();
    }
    if (!value && !guides) continue;
    context.font = typography(field, field.size);
    context.textAlign = field.align;
    context.textBaseline = 'middle';
    context.fillStyle = value ? field.color : '#66776b';
    const offset = field.align === 'center' ? field.width / 2 : field.align === 'right' ? field.width : 0;
    const maxWidth = field.width;
    const text = value || field.label;
    const measured = context.measureText(text).width;
    if (measured > maxWidth) context.font = typography(field, field.size * maxWidth / measured);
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
    return { width, height, canvas };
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
  const { width, height, canvas } = await (pdf ? pdfToCanvas(file) : imageToCanvas(file));
  const jpeg = canvas.toDataURL('image/jpeg', 0.92);
  canvas.width = 1;
  canvas.height = 1;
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

async function addPage(pdf, template, base, canvas, metrics, scale, record) {
  const { width, height } = template;
  const page = pdf.addPage([width, height]);
  if (base) page.drawImage(base, { x: 0, y: 0, width, height });
  if (!metrics) return;
  const images = await loadFieldImages(template, record);
  const context = resetCanvas(canvas, metrics.width, metrics.height, scale);
  context.translate(-metrics.left, -metrics.top);
  paintFields(context, template, record, { images });
  const layer = await pdf.embedPng(await encodeCanvas(canvas, 'image/png'));
  page.drawImage(layer, { x: metrics.left, y: height - metrics.top - metrics.height, width: metrics.width, height: metrics.height });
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
  const { PDFDocument } = await import('pdf-lib');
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
        await addPage(pdf, template, base, canvas, metrics, scale, record);
        files[names[index]] = await pdf.save();
        onProgress((index + 1) / records.length);
      }
      return { blob: new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), name: `${title}.zip` };
    }
    const { pdf, base } = await createPdf();
    for (const [index, record] of records.entries()) {
      await addPage(pdf, template, base, canvas, metrics, scale, record);
      onProgress((index + 1) / records.length);
    }
    const name = mode === 'single' ? names[0] : `${title}-batch.pdf`;
    return { blob: new Blob([await pdf.save()], { type: 'application/pdf' }), name };
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}
