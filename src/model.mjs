function newId() {
  const crypto = globalThis.crypto;
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

export function newField(overrides = {}) {
  const kind = overrides.kind;
  const isImage = kind === 'image';
  const isQr = kind === 'qr';
  const isShape = kind === 'shape';
  const base = {
    id: newId(),
    label: isImage ? 'Photo' : isQr ? 'QR Code' : isShape ? 'Shape' : 'Name',
    x: isImage || isQr ? 64 : isShape ? 60 : 121,
    y: isImage || isQr ? 180 : isShape ? 60 : 306,
    width: isImage ? 112 : isQr ? 96 : isShape ? 180 : 550,
    size: isImage || isQr || isShape ? 14 : 42,
    color: '#18332d',
    align: 'center',
    font: 'serif',
    required: !isImage && !isQr && !isShape,
    defaultValue: isQr ? 'https://paperbatch.app' : '',
    ...(isImage ? { kind: 'image', height: 142 } : {}),
    ...(isQr ? { kind: 'qr', height: 96 } : {}),
    ...(isShape ? {
      kind: 'shape',
      shape: 'rect',
      height: 80,
      fill: '#e8f0ec',
      stroke: '#154c3a',
      strokeWidth: 1.5,
      radius: 8,
      opacity: 1,
      fixed: true,
    } : {}),
  };
  return { ...base, ...overrides };
}

export function newTemplate(overrides = {}) {
  return {
    version: 1, id: newId(), title: 'Untitled template', width: 792, height: 612,
    background: null, demo: null, fields: [], ...overrides,
  };
}

export const demos = [
  {
    version: 1, id: 'demo-certificate', title: 'Certificate of Completion',
    width: 792, height: 612, background: null, demo: 'certificate',
    fields: [newField({ id: 'certificate-name' })],
  },
  {
    version: 1, id: 'demo-badge', title: 'Event Badge',
    width: 288, height: 216, background: null, demo: 'badge',
    fields: [
      newField({ id: 'badge-name', x: 20, y: 113, width: 248, size: 29, font: 'sans' }),
      newField({ id: 'badge-role', label: 'Role', x: 20, y: 144, width: 248, size: 15,
        font: 'sans', required: false, defaultValue: 'Attendee' }),
    ],
  },
  {
    version: 1, id: 'demo-event-pass', title: 'VIP Event Pass',
    width: 360, height: 540, background: null, demo: 'event-pass',
    fields: [
      newField({ id: 'pass-badge-bg', kind: 'shape', label: 'Accent Pill', shape: 'rect', x: 28, y: 118, width: 108, height: 26, fill: '#154c3a', stroke: 'none', strokeWidth: 0, radius: 13, opacity: 1, fixed: true }),
      newField({ id: 'pass-tier', label: 'Pass Tier', x: 28, y: 131, width: 108, size: 11, color: '#ffffff', font: 'sans', weight: 'bold', uppercase: true, fixed: true, required: false, defaultValue: 'ALL ACCESS' }),
      newField({ id: 'pass-name', label: 'Name', x: 28, y: 215, width: 304, size: 32, color: '#112921', align: 'left', font: 'sans', weight: 'bold', autoFit: true, required: true, defaultValue: 'Jordan Taylor' }),
      newField({ id: 'pass-role', label: 'Company / Role', x: 28, y: 254, width: 304, size: 15, color: '#4d655c', align: 'left', font: 'sans', required: false, defaultValue: 'Product Design Lead' }),
      newField({ id: 'pass-divider', kind: 'shape', label: 'Divider', shape: 'line', x: 28, y: 318, width: 304, height: 4, fill: 'none', stroke: '#d6dfd8', strokeWidth: 1, radius: 0, opacity: 1, fixed: true }),
      newField({ id: 'pass-ticket', label: 'Ticket ID', x: 28, y: 425, width: 175, size: 14, color: '#154c3a', align: 'left', font: 'sans', weight: 'bold', required: false, defaultValue: 'PASS-2026-041' }),
      newField({ id: 'pass-qr', kind: 'qr', label: 'Verification QR', x: 222, y: 368, width: 110, height: 110, color: '#154c3a', required: false, defaultValue: 'https://paperbatch.app/verify/PASS-2026-041' }),
    ],
  },
  {
    version: 1, id: 'demo-invoice', title: 'Minimal Invoice',
    width: 595, height: 842, background: null, demo: 'invoice',
    fields: [
      newField({ id: 'inv-band', kind: 'shape', label: 'Header Accent', shape: 'rect', x: 48, y: 148, width: 499, height: 2, fill: '#154c3a', stroke: 'none', strokeWidth: 0, radius: 0, opacity: 1, fixed: true }),
      newField({ id: 'inv-client', label: 'Client Name', x: 48, y: 212, width: 290, size: 18, color: '#18332d', align: 'left', font: 'sans', weight: 'bold', autoFit: true, required: true, defaultValue: 'Northstar Studio' }),
      newField({ id: 'inv-no', label: 'Invoice No.', x: 375, y: 204, width: 172, size: 14, color: '#154c3a', align: 'right', font: 'sans', weight: 'bold', required: true, defaultValue: 'INV-2026-108' }),
      newField({ id: 'inv-date', label: 'Date', x: 375, y: 228, width: 172, size: 12, color: '#586e65', align: 'right', font: 'sans', required: false, defaultValue: 'Dec 02, 2026' }),
      newField({ id: 'inv-item', label: 'Service Description', x: 48, y: 342, width: 350, size: 14, color: '#22362f', align: 'left', font: 'sans', required: false, defaultValue: 'Brand Identity & Document System' }),
      newField({ id: 'inv-amount', label: 'Amount Due', x: 395, y: 342, width: 152, size: 18, color: '#154c3a', align: 'right', font: 'sans', weight: 'bold', required: true, defaultValue: '$2,450.00' }),
    ],
  },
  {
    version: 1, id: 'demo-id-card', title: 'Staff ID Card',
    width: 324, height: 204, background: null, demo: 'id-card',
    fields: [
      newField({ id: 'id-photo', kind: 'image', label: 'Photo', x: 20, y: 54, width: 76, height: 96, required: false }),
      newField({ id: 'id-name', label: 'Name', x: 112, y: 78, width: 136, size: 18, color: '#152922', align: 'left', font: 'sans', weight: 'bold', autoFit: true, required: true, defaultValue: 'Elena Vance' }),
      newField({ id: 'id-dept', label: 'Department', x: 112, y: 103, width: 136, size: 11, color: '#4d655c', align: 'left', font: 'sans', uppercase: true, required: false, defaultValue: 'Engineering' }),
      newField({ id: 'id-num', label: 'ID Number', x: 112, y: 140, width: 126, size: 11, color: '#154c3a', align: 'left', font: 'sans', weight: 'bold', required: false, defaultValue: 'EMP-0942' }),
      newField({ id: 'id-qr', kind: 'qr', label: 'Badge QR', x: 250, y: 120, width: 56, height: 56, color: '#154c3a', required: false, defaultValue: 'EMP-0942' }),
    ],
  },
];

function string(value, maxLength, label, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > maxLength || (!allowEmpty && !value.trim())) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim();
}

function number(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function choice(value, choices, label) {
  if (!choices.includes(value)) throw new Error(`Invalid ${label}.`);
  return value;
}

function hexOrNone(value, label, fallback = '#18332d') {
  if (value === undefined) return fallback;
  if (value === 'none') return 'none';
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return value;
  throw new Error(`Invalid ${label}.`);
}

export function validateDataUrl(data, maxLength = 24_000_000, label = 'artwork data') {
  if (typeof data !== 'string' || data.length > maxLength) {
    throw new Error(`Invalid ${label}.`);
  }
  const match = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(data);
  if (!match) {
    throw new Error('Artwork must be embedded PNG or JPEG data.');
  }
  const [, type, bits] = match;
  const signature = type === 'image/png' ? 'iVBORw0KGgo' : '/9j/';
  if (!bits.startsWith(signature) || bits.length % 4 !== 0 || !/^[\w+/]+={0,2}$/.test(bits) || bits.includes('_')) {
    throw new Error(`Invalid ${label}.`);
  }
  return { type, data };
}

function validateBackground(image) {
  if (image == null) return null;
  choice(image.type, ['image/png', 'image/jpeg'], 'artwork type');
  const parsed = validateDataUrl(image.data, 24_000_000, 'artwork data');
  if (parsed.type !== image.type) {
    throw new Error('Artwork must be embedded PNG or JPEG data.');
  }
  return { type: image.type, data: image.data };
}

export function validateTemplate(template) {
  if (template?.version !== 1 || !Array.isArray(template.fields) || template.fields.length > 100) {
    throw new Error('This file is not a supported template.');
  }
  const width = number(template.width, 16, 2880, 'page width');
  const height = number(template.height, 16, 2880, 'page height');
  const fields = template.fields.map(field => {
    if (!field || typeof field.required !== 'boolean') throw new Error('Invalid field settings.');
    const kind = choice(field.kind ?? 'text', ['text', 'image', 'qr', 'shape'], 'field kind');
    const isBox = kind === 'image' || kind === 'qr' || kind === 'shape';
    const x = number(field.x, 0, width - 1, 'horizontal position');
    const y = number(field.y, 0, isBox ? height - 1 : height, 'vertical position');
    if (typeof field.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(field.color)) {
      throw new Error('Invalid field color.');
    }
    let defaultValue = '';
    if (kind === 'image') {
      const raw = typeof field.defaultValue === 'string' ? field.defaultValue.trim() : '';
      defaultValue = raw ? validateDataUrl(raw, 6_000_000, 'default photo').data : '';
    } else if (kind !== 'shape') {
      defaultValue = string(field.defaultValue, 1000, 'field default', true);
    }
    const base = {
      id: string(field.id, 128, 'field ID'),
      label: string(field.label, 100, 'field label'),
      x,
      y,
      width: number(field.width, 1, width - x + 0.001, 'field width'),
      size: number(field.size, 4, 240, 'font size'),
      color: field.color,
      align: choice(field.align, ['left', 'center', 'right'], 'field alignment'),
      font: choice(field.font, ['serif', 'sans'], 'field font'),
      required: kind === 'shape' ? false : field.required,
      defaultValue,
    };

    if (kind === 'image') {
      return {
        ...base,
        kind: 'image',
        height: number(field.height ?? 120, 4, height - y + 0.001, 'field height'),
        ...(field.imageFit === 'contain' ? { imageFit: 'contain' } : {}),
      };
    }
    if (kind === 'qr') {
      return {
        ...base,
        kind: 'qr',
        height: number(field.height ?? 96, 16, height - y + 0.001, 'field height'),
        ...(field.fixed === true ? { fixed: true } : {}),
      };
    }
    if (kind === 'shape') {
      return {
        ...base,
        kind: 'shape',
        fixed: true,
        shape: choice(field.shape ?? 'rect', ['rect', 'circle', 'line'], 'shape kind'),
        height: number(field.height ?? 80, 1, height - y + 0.001, 'field height'),
        fill: hexOrNone(field.fill, 'shape fill', '#e8f0ec'),
        stroke: hexOrNone(field.stroke, 'shape stroke', '#154c3a'),
        strokeWidth: number(field.strokeWidth ?? 1.5, 0, 40, 'stroke width'),
        radius: number(field.radius ?? 8, 0, 200, 'corner radius'),
        opacity: number(field.opacity ?? 1, 0.05, 1, 'opacity'),
      };
    }
    return {
      ...base,
      ...(field.fixed === true ? { fixed: true } : {}),
      ...(field.weight === 'bold' ? { weight: 'bold' } : {}),
      ...(field.italic === true ? { italic: true } : {}),
      ...(field.autoFit === true ? { autoFit: true } : {}),
      ...(field.uppercase === true ? { uppercase: true } : {}),
    };
  });
  if (new Set(fields.map(field => field.id)).size !== fields.length) {
    throw new Error('Each field must have a unique ID.');
  }
  return {
    version: 1,
    id: string(template.id, 128, 'template ID'),
    title: string(template.title, 160, 'template title'),
    width,
    height,
    background: validateBackground(template.background),
    demo: choice(template.demo ?? null, [null, 'certificate', 'badge', 'event-pass', 'invoice', 'id-card'], 'sample design'),
    fields,
  };
}

export function fileStem(name) {
  let result = String(name ?? '').normalize('NFC')
    .replace(/[<>:"/\\|?*\p{C}]/gu, ' ')
    .trim().replace(/\s+/gu, '-').replace(/^[.-]+|[.-]+$/gu, '');
  result = Array.from(result).slice(0, 55).join('').replace(/[.-]+$/gu, '');
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(result)) {
    result = `document-${result}`;
  }
  return result || 'document';
}
