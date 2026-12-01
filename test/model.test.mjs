import assert from 'node:assert/strict';
import test from 'node:test';
import * as model from '../src/model.mjs';

test('demonstration templates round-trip through the public format', () => {
  assert.ok(model.demos.length >= 2);
  for (const template of model.demos) {
    assert.deepEqual(model.validateTemplate(JSON.parse(JSON.stringify(template))), template);
  }
});

test('a template import discards records and arbitrary extra metadata', () => {
  const draft = model.newTemplate();
  draft.fields.push({ ...model.newField(), records: ['Private entry'] });
  const safe = model.validateTemplate({ ...draft, records: ['Private entry'], author: 'Private author' });
  assert.doesNotMatch(JSON.stringify(safe), /Private/);
});

test('template artwork accepts embedded image data only', () => {
  const draft = model.newTemplate();
  assert.throws(() => model.validateTemplate({ ...draft, background: { type: 'image/png', data: 'https://example.invalid/file.png' } }), /artwork/i);
  assert.throws(() => model.validateTemplate({ ...draft, background: { type: 'image/png', data: 'data:image/svg+xml;base64,PHN2Zz4=' } }), /artwork/i);
});

test('template import rejects invalid coordinates and duplicate field IDs', () => {
  const draft = model.newTemplate();
  const field = model.newField();
  assert.throws(() => model.validateTemplate({ ...draft, fields: [{ ...field, x: -1 }] }), /horizontal/i);
  assert.throws(() => model.validateTemplate({ ...draft, fields: [field, field] }), /unique/i);
});

test('output names retain Unicode and avoid platform-reserved characters', () => {
  assert.equal(model.fileStem(' Anu / മേനോൻ: test. '), 'Anu-മേനോൻ-test');
  assert.equal(model.fileStem('CON'), 'document-CON');
  assert.equal(model.fileStem('///'), 'document');
});
