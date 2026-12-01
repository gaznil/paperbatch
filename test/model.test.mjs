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

test('optional bold and italic field styling round-trips without altering default fields', () => {
  const draft = model.newTemplate({
    fields: [
      model.newField({ id: 'bold-italic', weight: 'bold', italic: true }),
      model.newField({ id: 'plain', weight: 'normal', italic: false }),
    ],
  });
  const validated = model.validateTemplate(draft);
  assert.equal(validated.fields[0].weight, 'bold');
  assert.equal(validated.fields[0].italic, true);
  assert.equal('weight' in validated.fields[1], false);
  assert.equal('italic' in validated.fields[1], false);
});

test('image photo fields validate dimensions, fit mode, and embedded photo data', () => {
  const draft = model.newTemplate({
    fields: [
      model.newField({ id: 'photo', kind: 'image', width: 112, height: 142, imageFit: 'contain' }),
    ],
  });
  const validated = model.validateTemplate(draft);
  assert.equal(validated.fields[0].kind, 'image');
  assert.equal(validated.fields[0].height, 142);
  assert.equal(validated.fields[0].imageFit, 'contain');
  assert.throws(() => model.validateTemplate({
    ...draft,
    fields: [{ ...draft.fields[0], defaultValue: 'https://example.invalid/photo.jpg' }],
  }), /artwork/i);
});
