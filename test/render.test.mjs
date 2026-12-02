import assert from 'node:assert/strict';
import test from 'node:test';
import { documentNames, inspectRecords } from '../src/render.js';
import { classifyDetectedBlock, extractPdfTextLines } from '../src/ocr.js';

const template = {
  title: 'Sample',
  fields: [
    { id: 'fullName', label: 'Full name', required: true },
    { id: 'department', label: 'Department', defaultValue: 'Operations', required: true },
  ],
};

test('duplicate recipient names yield distinct, case-insensitive download filenames', () => {
  const names = documentNames(template, [
    { fullName: 'Example A' }, { fullName: 'example A' }, { fullName: 'Example A-2' }, {},
  ]);
  assert.deepEqual(names, ['Example-A.pdf', 'example-A-2.pdf', 'Example-A-2-2.pdf', 'Sample-4.pdf']);
});

test('validation reports missing values and fitting warnings on their source rows', () => {
  const records = [{ fullName: '  ' }, { fullName: 'Example B' }];
  const issues = inspectRecords(template, records, (field, value) => value !== 'Example B');
  assert.deepEqual(issues.map(({ row, type }) => [row, type]), [[0, 'required'], [1, 'overflow']]);
});

test('an absent field whose ID matches an inherited property is still required', () => {
  const imported = { title: 'Sample', fields: [{ id: 'constructor', label: 'Name', required: true }] };
  const issues = inspectRecords(imported, [{}], () => true);
  assert.equal(issues[0]?.type, 'required');
});

test('fixed blocks use their template value and do not require recipient input', () => {
  const fixed = {
    title: 'Sample',
    fields: [
      { id: 'title', label: 'Heading', fixed: true, defaultValue: 'Workshop' },
      { id: 'empty', label: 'Optional text', fixed: true, required: true },
    ],
  };
  const values = [];
  const issues = inspectRecords(fixed, [{ title: 'Recipient override' }], (_field, value) => {
    values.push(value);
    return true;
  });
  assert.deepEqual(values, ['Workshop']);
  assert.deepEqual(issues, []);
});

test('the first variable field supplies the filename when fixed blocks come first', () => {
  const withHeading = {
    ...template,
    fields: [{ id: 'heading', fixed: true, defaultValue: 'Workshop' }, ...template.fields],
  };
  assert.deepEqual(documentNames(withHeading, [{ fullName: 'Example A' }]), ['Example-A.pdf']);
});

test('PDF text spans on the same baseline merge into clickable line blocks', () => {
  const viewport = { convertToViewportPoint: (x, y) => [x, 600 - y] };
  const lines = extractPdfTextLines({
    items: [
      { str: 'ACU. PR.', transform: [1, 0, 0, 18, 100, 400], width: 70, height: 18, fontName: 'Times-Bold' },
      { str: 'RAMSEENA. K', transform: [1, 0, 0, 18, 178, 400], width: 110, height: 18, fontName: 'Times-Bold' },
      { str: '11 APRIL 2026', transform: [1, 0, 0, 12, 100, 200], width: 85, height: 12, fontName: 'Helvetica' },
    ],
  }, viewport);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'ACU. PR. RAMSEENA. K');
  assert.equal(lines[0].font, 'serif');
  assert.equal(lines[1].text, '11 APRIL 2026');
  assert.equal(lines[1].font, 'sans');
});

test('classifyDetectedBlock separates dynamic placeholders/dates/names from static headings', () => {
  const heading = classifyDetectedBlock({ text: 'CERTIFICATE OF COMPLETION', left: 180, width: 430, top: 80, size: 18 }, 792, 612);
  assert.equal(heading.fixed, true);

  const name = classifyDetectedBlock({ text: 'Alex Morgan', left: 260, width: 272, top: 280, size: 36 }, 792, 612);
  assert.equal(name.fixed, false);
  assert.equal(name.label, 'Name');

  const date = classifyDetectedBlock({ text: '11/04/2026', left: 100, width: 90, top: 480, size: 12 }, 792, 612);
  assert.equal(date.fixed, false);
  assert.equal(date.label, 'Date');

  const token = classifyDetectedBlock({ text: '{{Student Email}}', left: 120, width: 160, top: 340, size: 14 }, 792, 612);
  assert.equal(token.fixed, false);
  assert.equal(token.label, 'Student Email');

  const capsName = classifyDetectedBlock({ text: 'ACU. PR. RAMSEENA. K', left: 190, width: 200, top: 245, size: 14 }, 842, 595);
  assert.equal(capsName.fixed, false);
  assert.equal(capsName.label, 'Name');

  const monthYear = classifyDetectedBlock({ text: 'APRIL 2026', left: 260, width: 90, top: 455, size: 10 }, 842, 595);
  assert.equal(monthYear.fixed, false);
  assert.equal(monthYear.label, 'Date');

  const ddMonthYear = classifyDetectedBlock({ text: '11 APRIL 2026', left: 420, width: 100, top: 455, size: 10 }, 842, 595);
  assert.equal(ddMonthYear.fixed, false);
  assert.equal(ddMonthYear.label, 'Date');

  const certId = classifyDetectedBlock({ text: 'MTC-HJM-2026-001', left: 110, width: 120, top: 455, size: 10 }, 842, 595);
  assert.equal(certId.fixed, false);
  assert.equal(certId.label, 'Certificate No.');

  const title = classifyDetectedBlock({ text: 'CERTIFICATE OF PROFESSIONAL TRAINING', left: 180, width: 460, top: 150, size: 22 }, 842, 595);
  assert.equal(title.fixed, true);
});
