import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { autoMap, mapRows, matchBatchPhotos, parsePasted, readDataFile } from '../src/data.mjs';

const NAME = { id: 'name', label: 'Name' };
const COURSE = { id: 'course', label: 'Course' };

test('one-field name lists keep commas, duplicate names and order', () => {
  assert.deepEqual(parsePasted(' Firstname, Example\r\n\r\n Secondname\n Secondname ', [NAME]), {
    kind: 'records',
    records: [{ name: 'Firstname, Example' }, { name: 'Secondname' }, { name: 'Secondname' }],
  });
});

test('spreadsheet paste keeps empty cells and maps columns by header', () => {
  const { kind, table } = parsePasted('Course\tFull Name\nSample course\tExample One\n\tExample Two', [NAME, COURSE]);
  assert.equal(kind, 'table');
  assert.deepEqual(table.headers, ['Course', 'Full Name']);
  assert.deepEqual(mapRows(table, autoMap(table.headers, [NAME, COURSE])), [
    { name: 'Example One', course: 'Sample course' },
    { name: 'Example Two', course: '' },
  ]);
});

test('a names-only template can select a column from pasted CSV', () => {
  assert.deepEqual(parsePasted('Group,Name\nA,"Example, One"', [NAME]), {
    kind: 'table',
    table: { headers: ['Group', 'Name'], rows: [['A', 'Example, One']] },
  });
});

test('ambiguous duplicate headers remain unmapped', () => {
  assert.deepEqual(autoMap(['Name', 'Name', 'Course'], [NAME, COURSE]), {
    name: -1,
    course: 2,
  });
});

test('unmapped fields are absent so template defaults can apply', () => {
  assert.deepEqual(mapRows({ headers: ['Name'], rows: [['Example One']] }, { name: 0, course: -1 }), [
    { name: 'Example One' },
  ]);
});

test('file input parses quoted rows and ignores wholly blank rows', async () => {
  const file = new File(['\uFEFFFull Name,Note\r\n"Example, One","first line\nsecond line"\r\n,\r\nExample Two,'], 'sample.csv');
  assert.deepEqual(await readDataFile(file), {
    headers: ['Full Name', 'Note'],
    rows: [['Example, One', 'first line\nsecond line'], ['Example Two', '']],
  });
});

test('CSV file input catches broken quoted cells', async () => {
  const file = new File(['Name,Course\n"Example One,Example Course'], 'sample.csv');
  await assert.rejects(readDataFile(file), /quote/i);
});

test('spreadsheet input rejects a file with headers alone', async () => {
  const file = new File(['Name,Course\n,\n'], 'sample.csv');
  await assert.rejects(readDataFile(file), /no data rows/i);
});

test('Excel imports the selected worksheet and leaves empty cells available for mapping', async () => {
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const documentRelations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRelations = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const types = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const worksheet = (name, courseCell) => `<worksheet xmlns="${spreadsheet}"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Course</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>${name}</t></is></c>${courseCell}</row>
  </sheetData></worksheet>`;
  const entries = {
    '[Content_Types].xml': `<Types xmlns="${types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${packageRelations}"><Relationship Id="rId1" Type="${documentRelations}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${documentRelations}"><sheets><sheet name="First" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageRelations}"><Relationship Id="rId1" Type="${documentRelations}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${documentRelations}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': worksheet('Example One', '<c r="B2" t="inlineStr"><is><t>Course A</t></is></c>'),
    'xl/worksheets/sheet2.xml': worksheet('Example Two', ''),
  };
  const zipped = zipSync(Object.fromEntries(Object.entries(entries).map(([path, xml]) => [path, strToU8(xml)])));
  const file = new File([zipped], 'sample.xlsx');

  assert.deepEqual(await readDataFile(file), { headers: ['Name', 'Course'], rows: [['Example One', 'Course A']] });
  const secondSheet = await readDataFile(file, 'Second');
  assert.deepEqual(mapRows(secondSheet, { name: 0, course: 1 }), [{ name: 'Example Two', course: '' }]);
});

test('casual prompt paste splits names, applies shared date, and auto-increments certificate numbers', () => {
  const fields = [
    { id: 'name', label: 'Name' },
    { id: 'date', label: 'Date of Issue' },
    { id: 'cert', label: 'Certificate No.', defaultValue: 'MTC-HJM-2026-001' },
  ];
  const parsed = parsePasted('names: shukoor, shuhaib, dj, fuger, harry\ndate: 27/11/2026\ncert: MTC-HJM-2026-001', fields);
  assert.equal(parsed.kind, 'records');
  assert.deepEqual(parsed.records, [
    { name: 'shukoor', date: '27/11/2026', cert: 'MTC-HJM-2026-001' },
    { name: 'shuhaib', date: '27/11/2026', cert: 'MTC-HJM-2026-002' },
    { name: 'dj', date: '27/11/2026', cert: 'MTC-HJM-2026-003' },
    { name: 'fuger', date: '27/11/2026', cert: 'MTC-HJM-2026-004' },
    { name: 'harry', date: '27/11/2026', cert: 'MTC-HJM-2026-005' },
  ]);
});

test('casual order directive auto-increments from default certificate number and multi-field plain lines work', () => {
  const fields = [
    { id: 'name', label: 'Name' },
    { id: 'cert', label: 'Certificate No.', defaultValue: 'MTC-HJM-2026-010' },
  ];
  const casual = parsePasted('names: Ali, Sara\ncertificate number add in order', fields);
  assert.deepEqual(casual.records, [
    { name: 'Ali', cert: 'MTC-HJM-2026-010' },
    { name: 'Sara', cert: 'MTC-HJM-2026-011' },
  ]);

  const plain = parsePasted('Ali\nSara', fields);
  assert.deepEqual(plain.records, [{ name: 'Ali' }, { name: 'Sara' }]);
});

test('matchBatchPhotos matches by name, explicit number, and natural file order', () => {
  const files = ['10.jpg', '2.jpg', '1.jpg', 'sara.png'];
  const rows = [
    { name: '1. shafeer' },
    { name: '2. rahul' },
    { name: 'Sara Khan' },
    { name: '10. anu' },
  ];
  const matched = matchBatchPhotos(files, rows, 'name');
  assert.deepEqual(matched, [2, 1, 3, 0]);
});

test('parsePasted zips multi-field raw lists like names, token, and family name', () => {
  const fields = [
    { id: 'f-name', label: 'Name' },
    { id: 'f-token', label: 'Token' },
    { id: 'f-fam', label: 'Familyname' },
  ];
  const parsed = parsePasted(
    'names: dafa, suhail, shokoor, dapi\ntoken: 34, 43, 544, 53\nfamily name: ber, noob, hotty, dop',
    fields,
  );
  assert.equal(parsed.kind, 'records');
  assert.deepEqual(parsed.records, [
    { 'f-name': 'dafa', 'f-token': '34', 'f-fam': 'ber' },
    { 'f-name': 'suhail', 'f-token': '43', 'f-fam': 'noob' },
    { 'f-name': 'shokoor', 'f-token': '544', 'f-fam': 'hotty' },
    { 'f-name': 'dapi', 'f-token': '53', 'f-fam': 'dop' },
  ]);
});
