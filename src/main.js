import './style.css';
import { demos, fileStem, newField, newTemplate, validateTemplate } from './model.mjs';
import { autoMap, mapRows, parsePasted, readDataFile } from './data.mjs';
import { decodeLink, editableCopy, encodeLink } from './share.mjs';
import { drawDocument, findIssues, outputDocuments, prepareArtwork } from './render.js';

const $ = id => document.getElementById(id);
const storageKey = 'paperbatch-templates-v1';
const inputs = ['single', 'paste', 'file'];
const maxFile = 25 * 1024 * 1024;
const drafts = new Map();
const mappings = new Map();
let single = Object.create(null);
let templates = loadLibrary();
let template = templates[0];
let shared = false;
let mode = 'generate';
let source = 'single';
let activeField = null;
let records = [];
let selectedRecord = 0;
let mappingKey = '';
let mapping = Object.create(null);
let importTable = null;
let inputError = '';
let saving = false;
let previewSequence = 0;
let noticeTimer;

function notice(message, sticky = false) {
  $('status').textContent = message;
  $('status').hidden = !message;
  clearTimeout(noticeTimer);
  if (!sticky && message) noticeTimer = setTimeout(() => notice(''), 4500);
}

function loadLibrary() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (Array.isArray(saved) && saved.length) return saved.map(validateTemplate);
  } catch {
    queueMicrotask(() => notice('Saved templates could not be opened. The sample templates are available.', true));
  }
  return structuredClone(demos);
}

function persist() {
  if (shared) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(templates));
  } catch {
    notice('This browser could not save the template. Download an editable copy to keep it.', true);
  }
}

function saveTemplate(next) {
  template = validateTemplate(next);
  templates = templates.map(item => item.id === template.id ? template : item);
  persist();
}

function option(value, label, selected) {
  return new Option(label, value, false, selected);
}

function control(label, kind, value, onChange, attrs = {}) {
  const wrapper = document.createElement('label');
  wrapper.textContent = label;
  const input = document.createElement('input');
  input.type = kind;
  Object.assign(input, attrs);
  if (kind === 'checkbox') input.checked = value;
  else input.value = value;
  input.addEventListener(kind === 'text' ? 'input' : 'change', () => {
    const next = kind === 'checkbox' ? input.checked : kind === 'number' ? input.valueAsNumber : input.value;
    onChange(next, input);
  });
  wrapper.append(input);
  return wrapper;
}

function selectControl(label, choices, value, onChange) {
  const wrapper = document.createElement('label');
  wrapper.textContent = label;
  const input = document.createElement('select');
  input.setAttribute('aria-label', label);
  input.replaceChildren(...choices.map(([key, title]) => option(key, title, String(value) === String(key))));
  input.addEventListener('change', () => onChange(input.value));
  wrapper.append(input);
  return wrapper;
}

function renderLibrary() {
  $('library').replaceChildren(...templates.map(item => option(item.id, item.title, item.id === template.id)));
}

function clearInputs() {
  single = Object.create(null);
  $('paste').value = '';
  $('file-name').textContent = '';
  importTable = null;
  mappingKey = '';
  mapping = Object.create(null);
  selectedRecord = 0;
  source = 'single';
  $('output-type').value = 'single';
}

function openTemplate(next, nextMode = mode) {
  if (!shared && next.id !== template.id) {
    drafts.set(template.id, {
      single, source, importTable,
      paste: $('paste').value, filename: $('file-name').textContent,
      output: $('output-type').value, selectedRecord,
    });
  }
  template = next;
  activeField = next.fields[0]?.id ?? null;
  clearInputs();
  const draft = !shared && drafts.get(next.id);
  if (draft) {
    ({ single, source, importTable, selectedRecord } = draft);
    $('paste').value = draft.paste;
    $('file-name').textContent = draft.filename;
    $('output-type').value = draft.output;
  }
  renderLibrary();
  renderSingle();
  renderDesign();
  showMode(nextMode);
}

function addTemplate(next) {
  templates = [...templates, validateTemplate(next)];
  openTemplate(templates.at(-1), 'design');
  persist();
}

function showMode(next) {
  mode = shared ? 'generate' : next;
  $('generate-panel').hidden = mode !== 'generate';
  $('design-panel').hidden = mode !== 'design';
  $('generate-tab').setAttribute('aria-pressed', String(mode === 'generate'));
  $('design-tab').setAttribute('aria-pressed', String(mode === 'design'));
  if (mode === 'generate') renderSingle();
  else renderDesign();
  updateGenerated();
}

function showInput(next) {
  source = next;
  selectedRecord = 0;
  $('output-type').value = next === 'single' ? 'single' : 'zip';
  updateGenerated();
}

function renderSingle() {
  const editableFields = template.fields.filter(field => !field.fixed);
  $('data-single').replaceChildren(...editableFields.map(field => control(
    field.label + (field.required && !field.defaultValue ? ' *' : ''), 'text', single[field.id] ?? '',
    value => {
      single[field.id] = value;
      updateGenerated();
    },
    { placeholder: field.defaultValue || `Enter ${field.label.toLowerCase()}`, maxLength: 1000 }
  )));
  if (!editableFields.length) $('data-single').textContent = 'This template has no variable fields.';
}

function displayMapping(table) {
  if (!table) {
    $('mapping').hidden = true;
    return;
  }
  const editableFields = template.fields.filter(field => !field.fixed);
  const key = JSON.stringify([template.id, source, table.headers, editableFields.map(({ id, label }) => [id, label])]);
  if (key === mappingKey) {
    $('mapping').hidden = false;
    return;
  }
  mappingKey = key;
  if (!mappings.has(key)) mappings.set(key, autoMap(table.headers, editableFields));
  mapping = mappings.get(key);
  $('mapping').hidden = false;
  const title = document.createElement('h3');
  title.textContent = 'Match spreadsheet columns';
  $('mapping').replaceChildren(title, ...editableFields.map(field => selectControl(
    field.label,
    [[-1, 'Use default or leave blank'], ...table.headers.map((header, index) => [index, header])],
    mapping[field.id], value => {
      mapping[field.id] = Number(value);
      selectedRecord = 0;
      updateGenerated();
    }
  )));
}

function updateGenerated() {
  for (const input of inputs) {
    $(`data-${input}`).hidden = input !== source;
    document.querySelector(`[data-input="${input}"]`).setAttribute('aria-pressed', String(input === source));
  }
  const editableFields = template.fields.filter(field => !field.fixed);
  $('paste-help').textContent = editableFields.length === 1
    ? 'Enter one value per line or paste a table.'
    : 'Paste spreadsheet rows with column headings.';
  $('paste').placeholder = editableFields.length < 2 ? 'One value per line' : 'Paste a table from your spreadsheet';
  let table;
  inputError = '';
  try {
    if (source === 'single') {
      records = !editableFields.some(field => field.required && !field.defaultValue)
        || Object.values(single).some(value => value.trim()) ? [single] : [];
    }
    if (source === 'paste') {
      const text = $('paste').value;
      const result = text.trim() ? parsePasted(text, editableFields) : null;
      table = result?.kind === 'table' ? result.table : null;
      records = result?.records ?? [];
    }
    if (source === 'file') {
      table = importTable;
      records = [];
    }
    displayMapping(table);
    if (table) records = mapRows(table, mapping);
  } catch (error) {
    records = [];
    displayMapping(null);
    inputError = error.message;
  }
  selectedRecord = Math.min(selectedRecord, Math.max(0, records.length - 1));
  refreshOutput();
  updatePreview();
}

function refreshOutput() {
  const output = $('output-type');
  output.querySelector('option[value="single"]').disabled = records.length > 1;
  if (records.length > 1 && output.value === 'single') output.value = 'zip';
  $('pager').hidden = records.length < 2 || mode !== 'generate';
  $('page-count').textContent = `${selectedRecord + 1} / ${records.length}`;
  $('prev').disabled = selectedRecord === 0;
  $('next').disabled = selectedRecord >= records.length - 1;
  $('record-count').textContent = records.length ? `${records.length} ${records.length === 1 ? 'document' : 'documents'}` : '';
  const issues = records.length ? findIssues(template, records) : [];
  const required = issues.some(issue => issue.type === 'required');
  const first = issues[0];
  $('issues').textContent = inputError || (first
    ? `${records.length > 1 ? `Row ${first.row + 1} · ` : ''}${first.message}${issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}`
    : '');
  $('issues').hidden = !($('issues').textContent);
  $('download').disabled = saving || required || !records.length || Boolean(inputError);
  if (!saving) $('download').textContent = output.value === 'zip' ? 'Download ZIP' : 'Download PDF';
}

function updatePreview() {
  const sequence = ++previewSequence;
  const isDesign = mode === 'design';
  const blank = !isDesign && (!records.length || !Object.values(records[selectedRecord] ?? {}).some(Boolean));
  const record = blank && template.demo
    ? Object.fromEntries(template.fields.map(field => [field.id, field.defaultValue || (field.label === 'Name' ? 'Avery Morgan' : field.label)]))
    : records[selectedRecord] ?? {};
  $('document-size').textContent = `${Math.round(template.width)} × ${Math.round(template.height)} pt`;
  $('preview-note').textContent = isDesign ? 'Select a field, then tap the page to move it.'
    : blank && template.demo ? 'Fictional sample preview' : records.length ? 'Preview of the current document' : 'Add data to preview a document.';
  $('paper').classList.toggle('placing', isDesign && !!activeField);
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, 1400 / Math.max(template.width, template.height));
  drawDocument(canvas, template, isDesign ? {} : record, { scale, guides: isDesign, selected: activeField })
    .then(() => {
      if (sequence !== previewSequence) return;
      const paper = $('paper');
      paper.width = canvas.width;
      paper.height = canvas.height;
      paper.style.setProperty('--paper-ratio', String(canvas.width / canvas.height));
      paper.getContext('2d').drawImage(canvas, 0, 0);
    })
    .catch(error => {
      if (sequence === previewSequence) notice(error.message, true);
    });
}

function editField(values, refresh = false) {
  try {
    saveTemplate({
      ...template,
      fields: template.fields.map(field => field.id === activeField ? { ...field, ...values } : field),
    });
    if (refresh) renderDesign();
    updatePreview();
  } catch (error) {
    notice(error.message);
    if (!('label' in values)) renderDesign();
  }
}

function renderDesign() {
  $('title').value = template.title;
  $('clear-art').hidden = !template.background && !template.demo;
  $('add-field').disabled = template.fields.length >= 100;
  $('add-text').disabled = template.fields.length >= 100;
  $('fields').replaceChildren(...template.fields.map(field => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = field.label;
    button.setAttribute('aria-pressed', String(field.id === activeField));
    button.addEventListener('click', () => {
      activeField = field.id;
      renderDesign();
      updatePreview();
    });
    return button;
  }));
  const editor = $('field-editor');
  editor.replaceChildren();
  const field = template.fields.find(item => item.id === activeField);
  if (!field) return;
  const grid = document.createElement('div');
  grid.className = 'field-grid';
  grid.append(
    control('Left position (pt)', 'number', field.x, x => editField({ x }, true), { min: 0, max: template.width - field.width, step: 'any' }),
    control('Vertical center (pt)', 'number', field.y, y => editField({ y }, true), { min: 0, max: template.height, step: 'any' }),
    control('Field width (pt)', 'number', field.width, width => editField({ width }, true), { min: 1, max: template.width - field.x, step: 'any' }),
    control('Text size (pt)', 'number', field.size, size => editField({ size }, true), { min: 4, max: 240, step: 'any' }),
    selectControl('Alignment', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], field.align, align => editField({ align })),
    selectControl('Typeface', [['serif', 'Serif'], ['sans', 'Sans serif']], field.font, font => editField({ font })),
    control('Text color', 'color', field.color, color => editField({ color })),
  );
  if (!field.fixed) grid.append(control('Required', 'checkbox', field.required, required => editField({ required })));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'text-button remove';
  remove.textContent = 'Remove field';
  remove.addEventListener('click', () => {
    saveTemplate({ ...template, fields: template.fields.filter(item => item.id !== field.id) });
    activeField = template.fields[0]?.id ?? null;
    renderDesign();
    updatePreview();
  });
  editor.append(
    control('Field label', 'text', field.label, (label) => {
      if (!label.trim()) return;
      editField({ label });
      const current = $('fields').querySelector('[aria-pressed="true"]');
      if (current) current.textContent = label;
    }, { maxLength: 100 }),
    control(field.fixed ? 'Text' : 'Default value', 'text', field.defaultValue, defaultValue => editField({ defaultValue }), { maxLength: 1000 }),
    grid, remove,
  );
}

function download(blob, name) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

function connectFile(button, input, handler, limit = maxFile) {
  $(button).addEventListener('click', () => $(input).click());
  $(input).addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > limit) throw new Error('This file is too large. Use a smaller file.');
      await handler(file);
    } catch (error) {
      notice(error.message, true);
    }
  });
}

$('generate-tab').addEventListener('click', () => showMode('generate'));
$('design-tab').addEventListener('click', () => showMode('design'));
$('library').addEventListener('change', () => openTemplate(templates.find(item => item.id === $('library').value)));
$('new-template').addEventListener('click', () => addTemplate(newTemplate()));
$('paste').addEventListener('input', updateGenerated);
for (const button of document.querySelectorAll('[data-input]')) button.addEventListener('click', () => showInput(button.dataset.input));
$('sample').addEventListener('click', () => {
  const editableFields = template.fields.filter(field => !field.fixed);
  $('paste').value = editableFields.length <= 1 ? 'Avery Morgan\nJamie Rivera\nRiley Chen' :
    [editableFields.map(field => field.label), ...['Avery Morgan', 'Jamie Rivera', 'Riley Chen'].map(name =>
      editableFields.map((field, index) => index === 0 ? name : field.defaultValue || 'Sample'))].map(row => row.join('\t')).join('\n');
  selectedRecord = 0;
  updateGenerated();
});
for (const [id, move] of [['prev', -1], ['next', 1]]) {
  $(id).addEventListener('click', () => {
    selectedRecord += move;
    refreshOutput();
    updatePreview();
  });
}
$('output-type').addEventListener('change', refreshOutput);
$('download').addEventListener('click', async () => {
  saving = true;
  $('download').textContent = 'Preparing files…';
  refreshOutput();
  try {
    const result = await outputDocuments(template, records.map(record => ({ ...record })), $('output-type').value, fraction => {
      $('download').textContent = `Preparing files… ${Math.round(fraction * 100)}%`;
    });
    download(result.blob, result.name);
    notice('Download ready.');
  } catch (error) {
    notice(error.message, true);
  } finally {
    saving = false;
    refreshOutput();
  }
});
connectFile('pick-data', 'data-file-input', async file => {
  const parsed = await readDataFile(file);
  importTable = parsed;
  $('file-name').textContent = file.name;
  showInput('file');
}, 10 * 1024 * 1024);
connectFile('import-template', 'template-file', async file => {
  const json = JSON.parse(await file.text());
  if (json?.kind === 'paperbatch-fill' && json.version === 1) {
    openFillOnly(validateTemplate(json.template));
    notice('Fill-only template opened.');
    return;
  }
  addTemplate(editableCopy(json));
  notice('Editable template imported.');
});
connectFile('pick-art', 'art-file', async file => {
  const original = template.id;
  notice('Preparing artwork…');
  const artwork = await prepareArtwork(file);
  if (template.id !== original) return;
  const scaleX = artwork.width / template.width;
  const scaleY = artwork.height / template.height;
  const fields = template.fields.map(field => ({
    ...field,
    x: Math.min(artwork.width - 1, field.x * scaleX),
    y: Math.min(artwork.height, field.y * scaleY),
    width: Math.min(artwork.width - Math.min(artwork.width - 1, field.x * scaleX), Math.max(1, field.width * scaleX)),
    size: Math.max(4, Math.min(240, field.size * Math.min(scaleX, scaleY))),
  }));
  saveTemplate({ ...template, ...artwork, fields });
  renderDesign();
  updatePreview();
  notice('Artwork added.');
});
$('clear-art').addEventListener('click', () => {
  saveTemplate({ ...template, background: null, demo: null });
  renderDesign();
  updatePreview();
});
$('title').addEventListener('change', () => {
  const title = $('title').value.trim();
  if (title) {
    saveTemplate({ ...template, title });
    renderLibrary();
  }
  $('title').value = template.title;
});
function addField(fixed) {
  const { width, height } = template;
  const field = newField({
    label: fixed ? 'Fixed text' : template.fields.some(item => !item.fixed) ? `Field ${template.fields.length + 1}` : 'Name',
    x: width * .15, y: height * .5, width: width * .7, size: Math.max(4, Math.min(42, height * .07)),
    ...(fixed ? { fixed: true, required: false, defaultValue: 'Your text' } : {}),
  });
  activeField = field.id;
  saveTemplate({ ...template, fields: [...template.fields, field] });
  renderDesign();
  updatePreview();
}
$('add-field').addEventListener('click', () => addField(false));
$('add-text').addEventListener('click', () => addField(true));
$('paper').addEventListener('click', event => {
  if (!activeField || mode !== 'design') return;
  const field = template.fields.find(item => item.id === activeField);
  if (!field) return;
  const box = $('paper').getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width * template.width - field.width / 2;
  const y = (event.clientY - box.top) / box.height * template.height;
  editField({
    x: Math.max(0, Math.min(template.width - field.width, Math.round(x))),
    y: Math.max(0, Math.min(template.height, Math.round(y))),
  }, true);
});
$('share').addEventListener('click', () => {
  $('share-status').textContent = '';
  $('share-link-box').hidden = true;
  $('share-dialog').showModal();
});
$('export-template').addEventListener('click', () => {
  download(new Blob([JSON.stringify(validateTemplate(template), null, 2)], { type: 'application/json' }),
    `${fileStem(template.title)}.paperbatch.json`);
});
$('export-fill').addEventListener('click', () => {
  const json = { kind: 'paperbatch-fill', version: 1, template: validateTemplate(template) };
  download(new Blob([JSON.stringify(json)], { type: 'application/json' }),
    `${fileStem(template.title)}.fill.paperbatch.json`);
});
$('make-link').addEventListener('click', () => {
  try {
    $('share-link').value = encodeLink(template, location.href);
    $('share-link-box').hidden = false;
    $('share-link').select();
    $('share-status').textContent = 'This link works wherever this app address is reachable.';
  } catch (error) {
    $('share-status').textContent = error.message;
  }
});
$('copy-link').addEventListener('click', async () => {
  const input = $('share-link');
  input.select();
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
    else if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
    $('share-status').textContent = 'Link copied.';
  } catch {
    $('share-status').textContent = 'Copy the selected link using your device’s copy command.';
  }
});

function openFillOnly(linked) {
  shared = true;
  for (const id of ['design-tab', 'new-template', 'import-template', 'share', 'library']) $(id).hidden = true;
  $('shared-title').textContent = linked.title;
  $('shared-title').hidden = false;
  document.body.classList.add('fill-only');
  openTemplate(linked, 'generate');
}

openTemplate(template, 'generate');
try {
  const linked = decodeLink(location.hash);
  if (linked) openFillOnly(linked);
} catch {
  notice('This fill-only link could not be opened. You can still use a sample template.', true);
}
