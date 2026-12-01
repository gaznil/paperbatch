import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demos } from '../src/model.mjs';
import { encodeLink, decodeLink, editableCopy, exportBundle, parseImportPayload } from '../src/share.mjs';

test('fill-only link carries design details without recipient rows', () => {
  const template = { ...demos[0], title: 'Épreuve', records: [{ private: 'secret fixture' }] };
  const link = encodeLink(template, 'https://example.test/app/#old');
  assert.equal(new URL(link).pathname, '/app/');
  assert.equal(decodeLink(new URL(link).hash).title, 'Épreuve');
  assert.equal(decodeLink(new URL(link).hash).records, undefined);
});

test('editing a copied design produces a new template identity', () => {
  const copy = editableCopy(demos[0]);
  assert.notEqual(copy.id, demos[0].id);
  assert.deepEqual(copy.fields, demos[0].fields);
});

test('fill links reject embedded artwork', () => {
  assert.throws(() => encodeLink({ ...demos[0], background: {} }, 'https://example.test'), /artwork/i);
});

test('template bundle export and import assigns fresh identities to all templates', () => {
  const bundle = exportBundle(demos);
  const imported = parseImportPayload(bundle);
  assert.equal(imported.kind, 'bundle');
  assert.equal(imported.templates.length, demos.length);
  assert.notEqual(imported.templates[0].id, demos[0].id);
  assert.notEqual(imported.templates[1].id, demos[1].id);
});
