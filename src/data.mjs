import Papa from 'papaparse';

const nameHeaders = new Set([
  'name', 'fullname', 'recipientname', 'studentname', 'participantname', 'attendeename',
]);

function normalizeHeader(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function cellText(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').trim();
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
  return Object.fromEntries(fields.map(field => {
    const label = normalizeHeader(field.label);
    const matches = normalizedHeaders.flatMap((header, index) =>
      header === label ? [index] : []);
    if (matches.length) return [field.id, matches.length === 1 ? matches[0] : -1];

    if (nameHeaders.has(label)) {
      const aliases = normalizedHeaders.flatMap((header, index) =>
        nameHeaders.has(header) ? [index] : []);
      if (aliases.length) return [field.id, aliases.length === 1 ? aliases[0] : -1];
    }

    return [field.id, headers.length === 1 && fields.length === 1 ? 0 : -1];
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
  if (!fields.length) throw new Error('Add a field to the template before entering records.');

  const firstLine = text.split(/\r\n|\n|\r/).find(line => line.trim()) ?? '';
  const result = parseDelimited(text, firstLine.includes('\t') ? '\t' : '');
  const headerRow = result.data.find(row => row.some(value => cellText(value))) ?? [];
  const hasHeaderMatch = headerRow.some(header => {
    const column = normalizeHeader(cellText(header));
    return fields.some(field => {
      const label = normalizeHeader(field.label);
      return column === label || (nameHeaders.has(label) && nameHeaders.has(column));
    });
  });
  const looksLikeTable = firstLine.includes('\t') ||
    (headerRow.length > 1 && (fields.length > 1 || hasHeaderMatch)) ||
    (fields.length > 1 && hasHeaderMatch);

  if (looksLikeTable) {
    checkQuotes(result);
    return { kind: 'table', table: toTable(result.data) };
  }
  if (fields.length > 1) {
    throw new Error('Paste spreadsheet rows with headers to fill this template’s multiple fields.');
  }

  return {
    kind: 'records',
    records: text.split(/\r\n|\n|\r/).map(cellText).filter(Boolean).map(value => ({
      [fields[0].id]: value,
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
