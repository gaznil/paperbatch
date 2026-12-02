import Papa from 'papaparse';

const nameHeaders = new Set([
  'name', 'names', 'fullname', 'recipient', 'recipients', 'recipientname',
  'student', 'students', 'studentname', 'participant', 'participants',
  'participantname', 'attendee', 'attendeename', 'person', 'people',
]);

const certHeaders = new Set([
  'cert', 'certno', 'certificate', 'certificateno', 'certificatenumber',
  'certnumber', 'serial', 'serialno', 'docno', 'documentno', 'id', 'no', 'number',
]);

const dateHeaders = new Set([
  'date', 'issuedate', 'dateofissue', 'issued', 'issuedon', 'on',
]);

function normalizeHeader(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function cellText(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').trim();
}

export function incrementSequence(seed, index) {
  const raw = String(seed ?? '').trim();
  if (!raw) return String(index + 1).padStart(3, '0');
  const match = /^(.*?)(\d+)([^\d]*)$/.exec(raw);
  if (!match) return `${raw}${index + 1}`;
  const [, prefix, digits, suffix] = match;
  const next = String(Number(digits) + index).padStart(digits.length, '0');
  return `${prefix}${next}${suffix}`;
}

export function isSequenceField(field) {
  const norm = normalizeHeader(field.label);
  return certHeaders.has(norm) || /(?:cert|serial|number|reg|no$|id$)/i.test(norm);
}

function findPrimaryTextField(fields) {
  const textFields = fields.filter(f => f.kind !== 'image');
  return textFields.find(f => nameHeaders.has(normalizeHeader(f.label))) ?? textFields[0] ?? null;
}

function matchCasualField(rawKey, fields) {
  const key = normalizeHeader(rawKey);
  if (!key) return null;
  const singular = key.replace(/s$/, '');
  const textFields = fields.filter(f => f.kind !== 'image' && f.kind !== 'shape');
  const exact = textFields.find(f => {
    const label = normalizeHeader(f.label);
    return label === key || label === singular || label.replace(/s$/, '') === singular;
  });
  if (exact) return exact;
  if (nameHeaders.has(key)) return findPrimaryTextField(textFields);
  if (dateHeaders.has(key)) {
    return textFields.find(f => dateHeaders.has(normalizeHeader(f.label)) || /date|issue/i.test(f.label)) ?? null;
  }
  if (certHeaders.has(key) || /^start(?:no|number|cert)?$/.test(key)) {
    return textFields.find(isSequenceField) ?? null;
  }
  return textFields.find(f => {
    const label = normalizeHeader(f.label);
    return label.includes(key) || key.includes(label) || (singular.length >= 3 && label.includes(singular));
  }) ?? null;
}

function looksLikeOrderInstruction(val) {
  return /\b(?:order|auto|sequence|increment|serial|numbered)\b/i.test(val);
}

function parseCasualLines(text, fields) {
  const lines = text.split(/\r\n|\n|\r/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const textFields = fields.filter(f => f.kind !== 'image');
  if (!textFields.length) return null;

  const kvRegex = /^([a-zA-Z][a-zA-Z0-9 ._-]{0,40})\s*[:=]\s*(.+)$/;
  const hasDirective = lines.some(l => {
    const m = kvRegex.exec(l);
    return m && (nameHeaders.has(normalizeHeader(m[1])) || matchCasualField(m[1], textFields));
  });
  if (!hasDirective) return null;

  const primary = findPrimaryTextField(textFields);
  let names = [];
  const fieldLists = new Map();
  const shared = Object.create(null);
  let sequenceField = null;
  let sequenceSeed = '';

  for (const line of lines) {
    const match = kvRegex.exec(line);
    if (!match) {
      if (/cert|serial|number|no\b/i.test(line) && looksLikeOrderInstruction(line)) {
        sequenceField = sequenceField || textFields.find(isSequenceField) || null;
        if (sequenceField && !sequenceSeed) {
          sequenceSeed = sequenceField.defaultValue || '001';
        }
        continue;
      }
      // Continuation line of names
      const parts = line.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
      names.push(...parts);
      continue;
    }

    const [, rawKey, rawVal] = match;
    const key = normalizeHeader(rawKey);
    const val = rawVal.trim();
    const target = matchCasualField(rawKey, textFields);

    if (nameHeaders.has(key) || (primary && target?.id === primary.id)) {
      const items = val.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
      names.push(...items);
      continue;
    }

    if (!target) continue;

    if (/[,;]/.test(val)) {
      const items = val.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
      if (items.length) {
        const existing = fieldLists.get(target.id) ?? [];
        fieldLists.set(target.id, [...existing, ...items]);
        continue;
      }
    }

    if (isSequenceField(target)) {
      if (looksLikeOrderInstruction(val)) {
        sequenceField = target;
        const digitMatch = val.match(/[A-Za-z0-9-]*\d+[A-Za-z0-9-]*/);
        sequenceSeed = digitMatch ? digitMatch[0] : (target.defaultValue || '001');
      } else if (/\d/.test(val)) {
        sequenceField = target;
        sequenceSeed = val;
      } else {
        shared[target.id] = val;
      }
    } else {
      shared[target.id] = val;
    }
  }

  const maxListLen = Math.max(names.length, ...Array.from(fieldLists.values(), arr => arr.length), 0);
  if (!maxListLen) return null;

  const records = Array.from({ length: maxListLen }, (_, index) => {
    const row = { ...shared };
    if (primary && index < names.length) {
      row[primary.id] = names[index];
    }
    for (const [fieldId, items] of fieldLists.entries()) {
      if (index < items.length) row[fieldId] = items[index];
    }
    if (sequenceField && row[sequenceField.id] === undefined) {
      row[sequenceField.id] = incrementSequence(sequenceSeed, index);
    }
    return row;
  });

  return { kind: 'records', records };
}

function parseDelimited(text, delimiter = '') {
  return Papa.parse(text.replace(/^\uFEFF/, ''), {
    delimiter,
    delimitersToGuess: [',', '\t', ';'],
  });
}

function toTable(parsedRows) {
  const nonemptyRows = parsedRows.map(row => row.map(cellText)).filter(row => row.some(Boolean));
  if (nonemptyRows.length < 2) {
    throw new Error('No data rows found. Include a header row followed by at least one record.');
  }

  const [headerRow, ...rows] = nonemptyRows;
  const width = rows.reduce((max, row) => Math.max(max, row.length), headerRow.length);
  return {
    headers: Array.from({ length: width }, (_, index) => headerRow[index] || `Column ${index + 1}`),
    rows,
  };
}

function checkQuotes(result) {
  if (result.errors.some(error => error.type === 'Quotes')) {
    throw new Error('A quoted cell is incomplete. Check the quotes in the first few rows and try again.');
  }
}

export function autoMap(headers, fields) {
  const normalizedHeaders = headers.map(normalizeHeader);
  const textFields = fields.filter(f => f.kind !== 'image');
  return Object.fromEntries(fields.map(field => {
    if (field.kind === 'image') return [field.id, -1];
    const label = normalizeHeader(field.label);
    const matches = normalizedHeaders.flatMap((header, index) =>
      header === label ? [index] : []);
    if (matches.length) return [field.id, matches.length === 1 ? matches[0] : -1];

    if (nameHeaders.has(label)) {
      const aliases = normalizedHeaders.flatMap((header, index) =>
        nameHeaders.has(header) ? [index] : []);
      if (aliases.length) return [field.id, aliases.length === 1 ? aliases[0] : -1];
    }

    return [field.id, headers.length === 1 && textFields.length === 1 ? 0 : -1];
  }));
}

export function mapRows(table, mapping) {
  const selected = Object.entries(mapping).filter(([, index]) =>
    Number.isInteger(index) && index >= 0 && index < table.headers.length);
  return table.rows.map(row => Object.fromEntries(selected.map(([id, index]) =>
    [id, row[index] ?? ''])));
}

export function parsePasted(text, fields) {
  if (!text.trim()) throw new Error('Paste at least one record.');
  const textFields = fields.filter(f => f.kind !== 'image');
  if (!textFields.length) throw new Error('Add a text field to the template before entering records.');

  const casual = parseCasualLines(text, textFields);
  if (casual) return casual;

  const firstLine = text.split(/\r\n|\n|\r/).find(line => line.trim()) ?? '';
  const result = parseDelimited(text, firstLine.includes('\t') ? '\t' : '');
  const headerRow = result.data.find(row => row.some(value => cellText(value))) ?? [];
  const hasHeaderMatch = headerRow.some(header => {
    const column = normalizeHeader(cellText(header));
    return textFields.some(field => {
      const label = normalizeHeader(field.label);
      return column === label || (nameHeaders.has(label) && nameHeaders.has(column));
    });
  });
  const looksLikeTable = firstLine.includes('\t') ||
    (headerRow.length > 1 && hasHeaderMatch) ||
    (headerRow.length > 1 && textFields.length > 1 && result.data.filter(r => r.some(cellText)).length >= 2);

  if (looksLikeTable) {
    checkQuotes(result);
    return { kind: 'table', table: toTable(result.data) };
  }

  const lines = text.split(/\r\n|\n|\r/).map(cellText).filter(Boolean);
  if (textFields.length > 1) {
    const primary = findPrimaryTextField(textFields);
    if (lines.length === 1 && lines[0].includes(',')) {
      const items = lines[0].split(',').map(cellText).filter(Boolean);
      if (items.length >= 2) {
        return {
          kind: 'records',
          records: items.map(value => ({ [primary.id]: value })),
        };
      }
    }
    return {
      kind: 'records',
      records: lines.map(value => ({ [primary.id]: value })),
    };
  }

  return {
    kind: 'records',
    records: lines.map(value => ({
      [textFields[0].id]: value,
    })),
  };
}

export async function readDataFile(file, sheet = 1) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'xlsx') {
    const { readSheet } = await import('read-excel-file/browser');
    let rows;
    try {
      rows = await readSheet(file, sheet);
    } catch {
      throw new Error('Could not read that Excel worksheet. Try saving it again as .xlsx or exporting it as CSV.');
    }
    return toTable(rows);
  }

  if (extension !== 'csv' && extension !== 'tsv') {
    throw new Error('Choose a CSV, TSV, or Excel (.xlsx) file.');
  }
  const result = parseDelimited(await file.text(), extension === 'tsv' ? '\t' : '');
  checkQuotes(result);
  return toTable(result.data);
}

function extractLeadingIndex(value) {
  const match = String(value ?? '').trim().match(/^(\d+)(?:[\.\)\-_:\s]+|$)/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

function cleanPhotoToken(value, stripExt = false) {
  let s = String(value ?? '').trim();
  if (stripExt) s = s.replace(/\.[^.]+$/, '');
  s = s.replace(/^\s*\d+[\.\)\-_:\s]+/, '');
  return s.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function matchBatchPhotos(fileNames, rows, nameFieldId) {
  if (!Array.isArray(fileNames) || !fileNames.length || !Array.isArray(rows) || !rows.length) {
    return rows.map(() => null);
  }
  const sorted = fileNames
    .map((name, originalIndex) => ({
      originalIndex,
      name: String(name ?? ''),
      num: extractLeadingIndex(String(name ?? '').replace(/\.[^.]+$/, '')),
      clean: cleanPhotoToken(name, true),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const used = new Set();
  const assignments = new Array(rows.length).fill(null);

  // Pass 1: Match by name (exact or strong substring)
  if (nameFieldId) {
    rows.forEach((row, idx) => {
      const raw = String(row?.[nameFieldId] ?? '').trim();
      const target = cleanPhotoToken(raw, false);
      if (!target || target.length < 2) return;
      const exact = sorted.find(f => !used.has(f.originalIndex) && f.clean && f.clean === target);
      if (exact) {
        used.add(exact.originalIndex);
        assignments[idx] = exact.originalIndex;
        return;
      }
      if (target.length >= 3) {
        const partial = sorted.find(f =>
          !used.has(f.originalIndex) && f.clean.length >= 3 && (f.clean.includes(target) || target.includes(f.clean))
        );
        if (partial) {
          used.add(partial.originalIndex);
          assignments[idx] = partial.originalIndex;
        }
      }
    });
  }

  // Pass 2: Match by explicit leading number (e.g. "1. shafeer" -> "1.jpg")
  rows.forEach((row, idx) => {
    if (assignments[idx] !== null) return;
    const raw = nameFieldId ? String(row?.[nameFieldId] ?? '') : '';
    const rowNum = extractLeadingIndex(raw);
    if (!rowNum) return;
    const byNum = sorted.find(f => !used.has(f.originalIndex) && f.num === rowNum);
    if (byNum) {
      used.add(byNum.originalIndex);
      assignments[idx] = byNum.originalIndex;
    }
  });

  // Pass 3: Positional order fallback (remaining naturally-sorted files -> remaining rows)
  const remaining = sorted.filter(f => !used.has(f.originalIndex));
  let cursor = 0;
  for (let idx = 0; idx < rows.length; idx++) {
    if (assignments[idx] !== null) continue;
    if (cursor >= remaining.length) break;
    assignments[idx] = remaining[cursor].originalIndex;
    used.add(remaining[cursor].originalIndex);
    cursor++;
  }

  return assignments;
}
