function newId() {
  const crypto = globalThis.crypto;
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

export function newField(overrides = {}) {
  const isImage = overrides.kind === 'image';
  const base = {
    id: newId(),
    label: isImage ? 'Photo' : 'Name',
    x: isImage ? 64 : 121,
    y: isImage ? 180 : 306,
    width: isImage ? 112 : 550,
    size: isImage ? 14 : 42,
    color: '#18332d',
    align: 'center',
    font: 'serif',
    required: !isImage,
    defaultValue: '',
    ...(isImage ? { kind: 'image', height: 142 } : {}),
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
    const kind = field.kind === 'image' ? 'image' : 'text';
    const x = number(field.x, 0, width - 1, 'horizontal position');
    const y = number(field.y, 0, kind === 'image' ? height - 1 : height, 'vertical position');
    if (typeof field.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(field.color)) {
      throw new Error('Invalid field color.');
    }
    let defaultValue = '';
    if (kind === 'image') {
      const raw = typeof field.defaultValue === 'string' ? field.defaultValue.trim() : '';
      defaultValue = raw ? validateDataUrl(raw, 6_000_000, 'default photo').data : '';
    } else {
      defaultValue = string(field.defaultValue, 1000, 'field default', true);
    }
    return {
      id: string(field.id, 128, 'field ID'),
      label: string(field.label, 100, 'field label'),
      x,
      y,
      width: number(field.width, 1, width - x + 0.001, 'field width'),
      size: number(field.size, 4, 240, 'font size'),
      color: field.color,
      align: choice(field.align, ['left', 'center', 'right'], 'field alignment'),
      font: choice(field.font, ['serif', 'sans'], 'field font'),
      required: field.required,
      defaultValue,
      ...(field.fixed === true ? { fixed: true } : {}),
      ...(field.weight === 'bold' ? { weight: 'bold' } : {}),
      ...(field.italic === true ? { italic: true } : {}),
      ...(kind === 'image' ? {
        kind: 'image',
        height: number(field.height ?? 120, 4, height - y + 0.001, 'field height'),
        ...(field.imageFit === 'contain' ? { imageFit: 'contain' } : {}),
      } : {}),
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
    demo: choice(template.demo ?? null, [null, 'certificate', 'badge'], 'sample design'),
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
