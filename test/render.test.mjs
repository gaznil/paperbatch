import assert from 'node:assert/strict';
import test from 'node:test';
import { documentNames, inspectRecords } from '../src/render.js';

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
