import './style.css';
import { demos, fileStem, newField, newTemplate, validateTemplate } from './model.mjs';
import { autoMap, incrementSequence, isSequenceField, mapRows, matchBatchPhotos, parsePasted, readDataFile } from './data.mjs';
import { decodeLink, encodeLink, exportBundle, parseImportPayload } from './share.mjs';
import { drawDocument, fieldBounds, findIssues, outputDocuments, outputImage, prepareArtwork, preparePhoto } from './render.js';
import { classifyDetectedBlock, eraseTextBoxAndSampleInk, eraseTextRegions, getCachedBlocks, scanTemplateImage } from './ocr.js';

const $ = id => document.getElementById(id);
const storageKey = 'paperbatch-templates-v1';
const inputs = ['single', 'paste', 'file'];
const maxFile = 25 * 1024 * 1024;
const drafts = new Map();
const mappings = new Map();
const undoStack = [];
const redoStack = [];
let single = Object.create(null);
let batchOverrides = Object.create(null);
let batchSeq = Object.create(null);
let batchPhotoFiles = [];
let templates = loadLibrary();
let template = templates[0];
let shared = false;
let mode = 'generate';
let source = 'single';
let activeField = null;
let hoveredField = null;
let detectedBlocks = [];
let hoveredBlock = null;
let scanOverlayActive = false;
let scanningText = false;
let designSample = false;
let records = [];
let rawRecords = [];
let selectedRecord = 0;
let mappingKey = '';
let mapping = Object.create(null);
let batchToolsKey = '';
let importTable = null;
let inputError = '';
let saving = false;
let previewSequence = 0;
let noticeTimer;
let deleteTimer;
let confirmDelete = false;
let dragState = null;
let dragRaf = 0;
let snapLines = [];
let badgeText = '';
let zoomMode = 'fit';
let photoTarget = null;
let focusedGenerateField = null;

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
    notice('Storage is full on this browser. Download a backup template file to keep your designs.', true);
  }
}

function updateHistoryButtons() {
  $('undo-btn').disabled = undoStack.length === 0;
  $('redo-btn').disabled = redoStack.length === 0;
}

function pushHistory(snapshot = template) {
  undoStack.push(structuredClone(snapshot));
  if (undoStack.length > 40) undoStack.shift();
  redoStack.length = 0;
  updateHistoryButtons();
}

function applySnapshot(snapshot) {
  template = validateTemplate(snapshot);
  templates = templates.map(item => item.id === template.id ? template : item);
  if (!template.fields.some(f => f.id === activeField)) {
    activeField = template.fields[0]?.id ?? null;
  }
  detectedBlocks = getCachedBlocks(template.background?.data) || [];
  persist();
  renderLibrary();
  renderDesign();
  updatePreview();
}

function undo() {
  if (!undoStack.length || shared || mode !== 'design') return;
  redoStack.push(structuredClone(template));
  applySnapshot(undoStack.pop());
  updateHistoryButtons();
  notice('Undid last change.');
}

function redo() {
  if (!redoStack.length || shared || mode !== 'design') return;
  undoStack.push(structuredClone(template));
  applySnapshot(redoStack.pop());
  updateHistoryButtons();
  notice('Redid change.');
}

function saveTemplate(next, { recordHistory = true, persistNow = true } = {}) {
  const prev = template;
  const validated = validateTemplate(next);
  if (recordHistory) pushHistory(prev);
  template = validated;
  templates = templates.map(item => item.id === template.id ? template : item);
  if (persistNow) persist();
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

function photoControl(label, currentSrc, onPick, onClear) {
  const wrap = document.createElement('div');
  wrap.className = 'photo-control';
  const title = document.createElement('span');
  title.textContent = label;
  const row = document.createElement('div');
  row.className = 'photo-row';

  let thumb;
  if (currentSrc) {
    thumb = document.createElement('img');
    thumb.className = 'photo-thumb';
    thumb.src = currentSrc;
    thumb.alt = label;
  } else {
    thumb = document.createElement('div');
    thumb.className = 'photo-thumb empty';
    thumb.textContent = 'None';
  }

  const btns = document.createElement('div');
  btns.className = 'photo-btns';
  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = 'button';
  pickBtn.textContent = currentSrc ? 'Change photo' : 'Choose photo';
  pickBtn.addEventListener('click', onPick);
  btns.append(pickBtn);

  if (currentSrc) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'text-button remove';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', onClear);
    btns.append(clearBtn);
  }

  row.append(thumb, btns);
  wrap.append(title, row);
  return wrap;
}

function renderLibrary() {
  $('library').replaceChildren(...templates.map(item => option(item.id, item.title, item.id === template.id)));
}

function clearInputs() {
  single = Object.create(null);
  batchOverrides = Object.create(null);
  batchSeq = Object.create(null);
  batchPhotoFiles = [];
  focusedGenerateField = null;
  batchToolsKey = '';
  $('paste').value = '';
  $('file-name').textContent = '';
  importTable = null;
  mappingKey = '';
  mapping = Object.create(null);
  selectedRecord = 0;
  source = 'single';
  $('output-type').value = 'single';
}

function resetDeleteConfirm() {
  confirmDelete = false;
  clearTimeout(deleteTimer);
  const btn = $('delete-template');
  if (btn) btn.textContent = 'Delete template';
}

function openTemplate(next, nextMode = mode) {
  if (!shared && next.id !== template.id) {
    drafts.set(template.id, {
      single, batchOverrides, batchSeq, source, importTable,
      paste: $('paste').value, filename: $('file-name').textContent,
      output: $('output-type').value, selectedRecord,
    });
  }
  undoStack.length = 0;
  redoStack.length = 0;
  updateHistoryButtons();
  resetDeleteConfirm();
  template = next;
  activeField = next.fields[0]?.id ?? null;
  hoveredField = null;
  detectedBlocks = getCachedBlocks(next.background?.data) || [];
  hoveredBlock = null;
  scanOverlayActive = false;
  clearInputs();
  const draft = !shared && drafts.get(next.id);
  if (draft) {
    ({ single, batchOverrides, batchSeq, source, importTable, selectedRecord } = draft);
    $('paste').value = draft.paste;
    $('file-name').textContent = draft.filename;
    $('output-type').value = draft.output;
  }
  renderLibrary();
  renderSingle();
  renderDesign();
  showMode(nextMode);
}

function addTemplate(next, targetMode = 'design') {
  templates = [...templates, validateTemplate(next)];
  openTemplate(templates.at(-1), targetMode);
  persist();
}

function addTemplatesBundle(list) {
  const validated = list.map(validateTemplate);
  templates = [...templates, ...validated];
  openTemplate(validated[0], 'generate');
  persist();
}

function showMode(next) {
  mode = shared ? 'generate' : next;
  const isDesign = mode === 'design';
  $('generate-panel').hidden = isDesign;
  $('design-panel').hidden = !isDesign;
  $('design-hint').hidden = !isDesign;
  $('canvas-toolbar').hidden = !isDesign;
  $('paper').classList.toggle('design-active', isDesign);
  $('generate-tab').setAttribute('aria-pressed', String(!isDesign));
  $('design-tab').setAttribute('aria-pressed', String(isDesign));
  if (!isDesign) renderSingle();
  else renderDesign();
  updateGenerated();
}

function showInput(next) {
  source = next;
  selectedRecord = 0;
  $('output-type').value = next === 'single' ? 'single' : 'zip';
  updateGenerated();
}

function pickPhotoFor(handler) {
  photoTarget = handler;
  $('photo-file-input').click();
}

function renderSingle() {
  const editableFields = template.fields.filter(field => !field.fixed);
  const container = $('data-single');
  container.replaceChildren(...editableFields.map(field => {
    if (field.kind === 'image') {
      const ctrl = photoControl(
        field.label + (field.required && !field.defaultValue ? ' *' : ''),
        single[field.id] || '',
        () => {
          focusedGenerateField = field.id;
          updatePreview();
          pickPhotoFor(dataUrl => {
            single[field.id] = dataUrl;
            renderSingle();
            updateGenerated();
          });
        },
        () => {
          delete single[field.id];
          renderSingle();
          updateGenerated();
        },
      );
      ctrl.addEventListener('focusin', () => { focusedGenerateField = field.id; updatePreview(); });
      ctrl.addEventListener('focusout', () => {
        if (focusedGenerateField === field.id) { focusedGenerateField = null; updatePreview(); }
      });
      return ctrl;
    }
    const ctrl = control(
      field.label + (field.required && !field.defaultValue ? ' *' : ''), 'text', single[field.id] ?? '',
      value => {
        single[field.id] = value;
        updateGenerated();
      },
      { placeholder: field.defaultValue || `Enter ${field.label.toLowerCase()}`, maxLength: 1000 }
    );
    const input = ctrl.querySelector('input');
    input.addEventListener('focus', () => { focusedGenerateField = field.id; updatePreview(); });
    input.addEventListener('blur', () => {
      if (focusedGenerateField === field.id) { focusedGenerateField = null; updatePreview(); }
    });
    return ctrl;
  }));
  if (!editableFields.length) container.textContent = 'This template has no variable fields.';
}

function displayMapping(table) {
  if (!table) {
    $('mapping').hidden = true;
    return;
  }
  const editableFields = template.fields.filter(field => !field.fixed && field.kind !== 'image' && field.kind !== 'shape');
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

function applyBatchAdjustments(baseRows) {
  if (source === 'single') return baseRows;
  const editableFields = template.fields.filter(f => !f.fixed);
  const imageField = template.fields.find(f => f.kind === 'image' && !f.fixed);
  const nameField = template.fields.find(f => !f.fixed && f.kind !== 'image' && f.kind !== 'shape');
  const photoMatches = imageField && batchPhotoFiles.length
    ? matchBatchPhotos(batchPhotoFiles.map(p => p.name), baseRows, nameField?.id)
    : null;

  return baseRows.map((row, index) => {
    const next = { ...row };
    for (const field of editableFields) {
      const seq = batchSeq[field.id];
      if (seq?.enabled && !next[field.id]) {
        next[field.id] = incrementSequence(seq.seed || field.defaultValue || '001', index);
      } else if (batchOverrides[field.id] && !next[field.id]) {
        next[field.id] = batchOverrides[field.id];
      }
    }
    if (imageField && photoMatches && !next[imageField.id]) {
      const matchedIdx = photoMatches[index];
      if (matchedIdx !== null && batchPhotoFiles[matchedIdx]) {
        next[imageField.id] = batchPhotoFiles[matchedIdx].dataUrl;
      }
    }
    return next;
  });
}

function renderBatchTools() {
  const container = $('batch-tools');
  const allVariable = template.fields.filter(f => !f.fixed && f.kind !== 'shape');
  const editableFields = allVariable.filter(f => f.kind !== 'image');
  const photoField = allVariable.find(f => f.kind === 'image');
  const shouldShow = source !== 'single';
  if (!shouldShow) {
    container.hidden = true;
    batchToolsKey = '';
    return;
  }
  const extraFields = editableFields.slice(1);
  const key = JSON.stringify([template.id, source, allVariable.map(f => [f.id, f.label]), batchPhotoFiles.length]);
  container.hidden = false;
  if (key === batchToolsKey) return;
  batchToolsKey = key;

  const heading = document.createElement('h3');
  heading.textContent = 'Fields & batch photos';
  const pillList = document.createElement('div');
  pillList.className = 'field-list';
  for (const field of allVariable) {
    const pill = document.createElement('button');
    pill.type = 'button';
    const badge = document.createElement('span');
    badge.className = 'field-badge';
    badge.textContent = field.kind === 'image' ? 'IMG' : field.kind === 'qr' ? 'QR' : 'TXT';
    const label = document.createElement('span');
    label.textContent = field.label;
    pill.append(badge, label);
    pill.title = `Click to highlight ${field.label} on the preview`;
    pill.addEventListener('click', () => {
      focusedGenerateField = focusedGenerateField === field.id ? null : field.id;
      updatePreview();
    });
    pillList.append(pill);
  }
  const items = allVariable.length ? [pillList] : [];
  items.push(...extraFields.map(field => {
    if (isSequenceField(field)) {
      const row = document.createElement('div');
      row.className = 'batch-row';
      const lbl = document.createElement('label');
      lbl.textContent = `${field.label} (in order)`;
      const seqWrap = document.createElement('div');
      seqWrap.className = 'batch-seq';

      const checkLabel = document.createElement('label');
      checkLabel.className = 'batch-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(batchSeq[field.id]?.enabled);
      const span = document.createElement('span');
      span.textContent = 'Auto';
      checkLabel.append(cb, span);

      const seedInput = document.createElement('input');
      seedInput.type = 'text';
      seedInput.placeholder = field.defaultValue || 'Start (e.g. MTC-001)';
      seedInput.value = batchSeq[field.id]?.seed ?? '';

      const syncSeq = () => {
        batchSeq[field.id] = { enabled: cb.checked, seed: seedInput.value.trim() };
        records = applyBatchAdjustments(rawRecords);
        refreshOutput();
        updatePreview();
      };
      cb.addEventListener('change', syncSeq);
      seedInput.addEventListener('input', () => {
        if (seedInput.value.trim() && !cb.checked) cb.checked = true;
        syncSeq();
      });
      seqWrap.append(checkLabel, seedInput);
      row.append(lbl, seqWrap);
      return row;
    }
    return control(
      `${field.label} (shared for batch)`,
      'text',
      batchOverrides[field.id] ?? '',
      val => {
        batchOverrides[field.id] = val;
        records = applyBatchAdjustments(rawRecords);
        refreshOutput();
        updatePreview();
      },
      { placeholder: field.defaultValue || 'Apply to all rows', maxLength: 500 }
    );
  }));

  const photoRow = document.createElement('div');
  photoRow.className = 'batch-row';
  const lbl = document.createElement('label');
  lbl.textContent = photoField ? `${photoField.label} (batch images)` : 'Batch photos (optional)';
  const controls = document.createElement('div');
  controls.className = 'photo-btns';
  const uploadBtn = document.createElement('button');
  uploadBtn.type = 'button';
  uploadBtn.className = 'button';
  uploadBtn.textContent = batchPhotoFiles.length
    ? `${batchPhotoFiles.length} photo${batchPhotoFiles.length === 1 ? '' : 's'} matched`
    : 'Upload batch photos';
  uploadBtn.addEventListener('click', () => {
    if (!template.fields.some(f => f.kind === 'image' && !f.fixed) && template.fields.length < 100) {
      const { width, height } = template;
      const autoPhoto = newField({
        kind: 'image',
        label: 'Photo',
        x: Math.round(width * 0.08),
        y: Math.round(height * 0.3),
        width: Math.round(Math.min(120, width * 0.18)),
        height: Math.round(Math.min(150, height * 0.25)),
        required: false,
      });
      saveTemplate({ ...template, fields: [...template.fields, autoPhoto] });
      renderDesign();
      renderSingle();
    }
    $('batch-photos-input').click();
  });
  controls.append(uploadBtn);
  if (batchPhotoFiles.length) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'text-button';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      batchPhotoFiles = [];
      records = applyBatchAdjustments(rawRecords);
      renderBatchTools();
      refreshOutput();
      updatePreview();
    });
    controls.append(clearBtn);
  }
  const hint = document.createElement('small');
  hint.className = 'muted';
  hint.textContent = 'Auto-matches by name or 1, 2, 3 order.';
  photoRow.append(lbl, controls, hint);
  items.push(photoRow);

  container.replaceChildren(heading, ...items);
}

function updateGenerated() {
  for (const input of inputs) {
    $(`data-${input}`).hidden = input !== source;
    document.querySelector(`[data-input="${input}"]`).setAttribute('aria-pressed', String(input === source));
  }
  const editableFields = template.fields.filter(field => !field.fixed && field.kind !== 'image' && field.kind !== 'shape');
  $('paste-help').textContent = editableFields.length <= 1
    ? 'One name per line, or paste a table.'
    : 'Paste names, a table, or type: names: Ali, Sara / date: 11 April 2026 / cert: MTC-001';
  $('paste').placeholder = editableFields.length < 2
    ? 'One value per line'
    : 'names: shukoor, shuhaib, dj\ndate: 27/11/2026\ncert: MTC-HJM-2026-001';
  let table;
  inputError = '';
  try {
    if (source === 'single') {
      rawRecords = !editableFields.some(field => field.required && !field.defaultValue)
        || Object.values(single).some(value => value.trim()) ? [single] : [];
    }
    if (source === 'paste') {
      const text = $('paste').value;
      const result = text.trim() ? parsePasted(text, template.fields.filter(f => !f.fixed)) : null;
      table = result?.kind === 'table' ? result.table : null;
      rawRecords = result?.records ?? [];
    }
    if (source === 'file') {
      table = importTable;
      rawRecords = [];
    }
    displayMapping(table);
    if (table) rawRecords = mapRows(table, mapping);
  } catch (error) {
    rawRecords = [];
    displayMapping(null);
    inputError = error.message;
  }
  records = applyBatchAdjustments(rawRecords);
  renderBatchTools();
  selectedRecord = Math.min(selectedRecord, Math.max(0, records.length - 1));
  refreshOutput();
  updatePreview();
}

function canWebShareFiles() {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
}

function refreshOutput() {
  const output = $('output-type');
  const multiOnlyDisabled = records.length > 1;
  for (const opt of ['single', 'png', 'jpeg']) {
    const el = output.querySelector(`option[value="${opt}"]`);
    if (el) el.disabled = multiOnlyDisabled;
  }
  if (multiOnlyDisabled && ['single', 'png', 'jpeg'].includes(output.value)) output.value = 'zip';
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
  const blocked = saving || required || !records.length || Boolean(inputError);
  $('download').disabled = blocked;
  $('share-file').hidden = !canWebShareFiles() || blocked;
  if (!saving) {
    const labels = {
      single: 'Download PDF',
      combined: 'Download PDF',
      zip: 'Download ZIP',
      png: 'Download PNG',
      jpeg: 'Download JPEG',
    };
    $('download').textContent = labels[output.value] ?? 'Download PDF';
  }
}

function sampleRecordFor(tpl) {
  return Object.fromEntries(tpl.fields.map(field => {
    if (field.kind === 'image') return [field.id, field.defaultValue || ''];
    return [field.id, field.defaultValue || (field.label === 'Name' ? 'Avery Morgan' : field.label)];
  }));
}

function updatePreview() {
  const sequence = ++previewSequence;
  const isDesign = mode === 'design';
  const blank = !isDesign && (!records.length || !Object.values(records[selectedRecord] ?? {}).some(Boolean));
  const record = isDesign
    ? (designSample ? sampleRecordFor(template) : {})
    : blank && template.demo
      ? sampleRecordFor(template)
      : records[selectedRecord] ?? {};
  $('document-size').textContent = `${Math.round(template.width)} × ${Math.round(template.height)} pt`;
  $('preview-note').textContent = isDesign
    ? (scanOverlayActive ? 'Click any highlighted text on the document to edit it.' : 'Drag to move, drag corners to resize, or double-click to edit.')
    : blank && template.demo ? 'Fictional sample preview' : records.length ? 'Preview of the current document' : 'Add data to preview a document.';
  $('paper').classList.toggle('placing', isDesign && !!activeField && !dragState && !hoveredField && !hoveredBlock);
  const canvas = document.createElement('canvas');
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const scale = Math.min(2.5, (1200 * dpr) / Math.max(template.width, template.height));
  drawDocument(canvas, template, record, {
    scale,
    guides: isDesign,
    selected: activeField,
    hovered: isDesign && !dragState ? hoveredField : null,
    highlightField: !isDesign ? focusedGenerateField : null,
    snapLines: isDesign ? snapLines : [],
    badgeText: isDesign ? badgeText : '',
    detectedBlocks: isDesign && scanOverlayActive ? detectedBlocks : [],
    hoveredBlock: isDesign && scanOverlayActive && !dragState ? hoveredBlock : null,
  })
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

function editField(values, { refresh = false, recordHistory = true, persistNow = true } = {}) {
  try {
    saveTemplate({
      ...template,
      fields: template.fields.map(field => field.id === activeField ? { ...field, ...values } : field),
    }, { recordHistory, persistNow });
    if (refresh) renderDesign();
    updatePreview();
  } catch (error) {
    notice(error.message);
    if (!('label' in values)) renderDesign();
  }
}

function moveFieldLayer(delta) {
  const idx = template.fields.findIndex(f => f.id === activeField);
  if (idx < 0) return;
  const target = idx + delta;
  if (target < 0 || target >= template.fields.length) return;
  const next = [...template.fields];
  const [item] = next.splice(idx, 1);
  next.splice(target, 0, item);
  saveTemplate({ ...template, fields: next });
  renderDesign();
  updatePreview();
}

function isBoxField(field) {
  return field?.kind === 'image' || field?.kind === 'qr' || field?.kind === 'shape';
}

function duplicateActiveField() {
  const field = template.fields.find(f => f.id === activeField);
  if (!field || template.fields.length >= 100) return;
  const isBox = isBoxField(field);
  const copy = newField({
    ...field,
    id: newField().id,
    label: `${field.label} copy`.slice(0, 100),
    y: Math.min(template.height - (isBox ? (field.height ?? 120) : 0), Math.round(field.y + Math.max(18, field.size * 0.9))),
  });
  activeField = copy.id;
  saveTemplate({ ...template, fields: [...template.fields, copy] });
  renderDesign();
  updatePreview();
}

function removeActiveField() {
  if (!activeField) return;
  saveTemplate({ ...template, fields: template.fields.filter(item => item.id !== activeField) });
  activeField = template.fields[0]?.id ?? null;
  renderDesign();
  updatePreview();
}

function syncCanvasToolbar() {
  const field = template.fields.find(item => item.id === activeField);
  const idx = template.fields.findIndex(item => item.id === activeField);
  const hasField = Boolean(field);
  const isBox = isBoxField(field);

  const setDisabled = (id, val) => { const el = $(id); if (el) el.disabled = val; };
  const setPressed = (id, val) => { const el = $(id); if (el) el.setAttribute('aria-pressed', String(val)); };

  setDisabled('tb-center-h', !hasField);
  setDisabled('tb-center-v', !hasField);
  setDisabled('tb-size-down', !hasField || isBox);
  setDisabled('tb-size-up', !hasField || isBox);
  setDisabled('tb-bold', !hasField || isBox);
  setDisabled('tb-italic', !hasField || isBox);
  setPressed('tb-bold', !isBox && field?.weight === 'bold');
  setPressed('tb-italic', !isBox && field?.italic === true);
  if ($('tb-text-tools')) $('tb-text-tools').hidden = isBox;
  setDisabled('tb-layer-up', !hasField || idx >= template.fields.length - 1);
  setDisabled('tb-layer-down', !hasField || idx <= 0);
  setDisabled('tb-dup', !hasField || template.fields.length >= 100);
  setDisabled('tb-del', !hasField);
  setPressed('design-sample-toggle', designSample);
  const scanBtn = $('scan-text-btn');
  scanBtn.disabled = !template.background || scanningText;
  scanBtn.setAttribute('aria-pressed', String(scanOverlayActive));
  const magicBtn = $('magic-convert-btn');
  magicBtn.disabled = !template.background || scanningText;
  if (!scanningText) {
    scanBtn.textContent = scanOverlayActive ? 'Hide clickable text' : 'Pick text';
    magicBtn.textContent = 'Magic Convert';
  }
}

function syncPageSizeSelect() {
  const select = $('page-size');
  if (!select) return;
  const key = `${Math.round(template.width)}x${Math.round(template.height)}`;
  const hasPreset = Array.from(select.options).some(opt => opt.value === key);
  select.value = hasPreset ? key : 'custom';
}

function renderDesign() {
  $('title').value = template.title;
  syncPageSizeSelect();
  $('clear-art').hidden = !template.background && !template.demo;
  $('delete-template').hidden = shared || templates.length <= 1;
  for (const id of ['add-field', 'add-text', 'add-photo', 'add-qr', 'add-shape']) {
    if ($(id)) $(id).disabled = template.fields.length >= 100;
  }

  $('fields').replaceChildren(...template.fields.map(field => {
    const button = document.createElement('button');
    button.type = 'button';
    const badge = document.createElement('span');
    badge.className = 'field-badge';
    badge.textContent = field.kind === 'image' ? 'IMG' : field.kind === 'qr' ? 'QR' : field.kind === 'shape' ? 'SHP' : field.fixed ? 'FIX' : 'TXT';
    const text = document.createElement('span');
    text.textContent = field.label;
    button.append(badge, text);
    button.setAttribute('aria-pressed', String(field.id === activeField));
    button.addEventListener('click', () => {
      activeField = field.id;
      renderDesign();
      updatePreview();
    });
    return button;
  }));

  syncCanvasToolbar();

  const editor = $('field-editor');
  editor.replaceChildren();
  const field = template.fields.find(item => item.id === activeField);
  if (!field) return;

  const isImage = field.kind === 'image';
  const isQr = field.kind === 'qr';
  const isShape = field.kind === 'shape';
  const grid = document.createElement('div');
  grid.className = 'field-grid';

  if (isImage) {
    grid.append(
      control('Left position (pt)', 'number', Math.round(field.x), x => editField({ x }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.width - field.width)), step: 'any' }),
      control('Top position (pt)', 'number', Math.round(field.y), y => editField({ y }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.height - (field.height ?? 120))), step: 'any' }),
      control('Width (pt)', 'number', Math.round(field.width), width => editField({ width }, { refresh: true }), { min: 4, max: Math.max(4, Math.round(template.width - field.x)), step: 'any' }),
      control('Height (pt)', 'number', Math.round(field.height ?? 120), height => editField({ height }, { refresh: true }), { min: 4, max: Math.max(4, Math.round(template.height - field.y)), step: 'any' }),
      selectControl('Photo fit', [['cover', 'Fill frame (crop)'], ['contain', 'Fit inside']], field.imageFit ?? 'cover', fit => editField({ imageFit: fit === 'contain' ? 'contain' : undefined })),
      control('Required', 'checkbox', field.required, required => editField({ required })),
    );
  } else if (isQr) {
    grid.append(
      control('Left position (pt)', 'number', Math.round(field.x), x => editField({ x }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.width - field.width)), step: 'any' }),
      control('Top position (pt)', 'number', Math.round(field.y), y => editField({ y }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.height - (field.height ?? 96))), step: 'any' }),
      control('Width (pt)', 'number', Math.round(field.width), width => editField({ width }, { refresh: true }), { min: 16, max: Math.max(16, Math.round(template.width - field.x)), step: 'any' }),
      control('Height (pt)', 'number', Math.round(field.height ?? 96), height => editField({ height }, { refresh: true }), { min: 16, max: Math.max(16, Math.round(template.height - field.y)), step: 'any' }),
      control('QR color', 'color', field.color, color => editField({ color })),
      control('Required', 'checkbox', field.required, required => editField({ required })),
    );
  } else if (isShape) {
    grid.append(
      selectControl('Shape', [['rect', 'Rectangle'], ['circle', 'Circle / Oval'], ['line', 'Line']], field.shape ?? 'rect', shape => editField({ shape }, { refresh: true })),
      control('Left position (pt)', 'number', Math.round(field.x), x => editField({ x }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.width - field.width)), step: 'any' }),
      control('Top position (pt)', 'number', Math.round(field.y), y => editField({ y }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.height - (field.height ?? 80))), step: 'any' }),
      control('Width (pt)', 'number', Math.round(field.width), width => editField({ width }, { refresh: true }), { min: 4, max: Math.max(4, Math.round(template.width - field.x)), step: 'any' }),
      control('Height (pt)', 'number', Math.round(field.height ?? 80), height => editField({ height }, { refresh: true }), { min: 1, max: Math.max(1, Math.round(template.height - field.y)), step: 'any' }),
      control('Fill color', 'color', field.fill && field.fill !== 'none' ? field.fill : '#e8f0ec', fill => editField({ fill })),
      control('Stroke color', 'color', field.stroke && field.stroke !== 'none' ? field.stroke : '#154c3a', stroke => editField({ stroke })),
      control('Stroke width', 'number', field.strokeWidth ?? 1.5, strokeWidth => editField({ strokeWidth }), { min: 0, max: 40, step: 0.5 }),
      control('Corner radius', 'number', field.radius ?? 8, radius => editField({ radius }), { min: 0, max: 200, step: 1 }),
      control('Opacity', 'number', field.opacity ?? 1, opacity => editField({ opacity }), { min: 0.05, max: 1, step: 0.05 }),
    );
  } else {
    grid.append(
      control('Left position (pt)', 'number', Math.round(field.x), x => editField({ x }, { refresh: true }), { min: 0, max: Math.max(0, Math.round(template.width - field.width)), step: 'any' }),
      control('Vertical center (pt)', 'number', Math.round(field.y), y => editField({ y }, { refresh: true }), { min: 0, max: Math.round(template.height), step: 'any' }),
      control('Field width (pt)', 'number', Math.round(field.width), width => editField({ width }, { refresh: true }), { min: 1, max: Math.max(1, Math.round(template.width - field.x)), step: 'any' }),
      control('Text size (pt)', 'number', Math.round(field.size), size => editField({ size }, { refresh: true }), { min: 4, max: 240, step: 'any' }),
      selectControl('Typeface', [['serif', 'Serif'], ['sans', 'Sans serif']], field.font, font => editField({ font })),
      control('Text color', 'color', field.color, color => editField({ color })),
      control('Auto-fit text', 'checkbox', Boolean(field.autoFit), autoFit => editField({ autoFit: autoFit || undefined })),
      control('Uppercase', 'checkbox', Boolean(field.uppercase), uppercase => editField({ uppercase: uppercase || undefined })),
    );
    if (!field.fixed) grid.append(control('Required', 'checkbox', field.required, required => editField({ required })));
  }

  const footerActions = document.createElement('div');
  footerActions.className = 'field-footer-actions';

  const duplicateBtn = document.createElement('button');
  duplicateBtn.type = 'button';
  duplicateBtn.className = 'text-button';
  duplicateBtn.textContent = 'Duplicate field';
  duplicateBtn.disabled = template.fields.length >= 100;
  duplicateBtn.addEventListener('click', duplicateActiveField);

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'text-button remove';
  remove.textContent = 'Remove field';
  remove.addEventListener('click', removeActiveField);

  footerActions.append(duplicateBtn, remove);

  const labelInput = control('Field label', 'text', field.label, (label) => {
    if (!label.trim()) return;
    editField({ label }, { recordHistory: false });
    const current = $('fields').querySelector('[aria-pressed="true"] span:last-child');
    if (current) current.textContent = label;
  }, { maxLength: 100 });

  if (isImage) {
    editor.append(
      labelInput,
      photoControl(
        'Default photo (optional)',
        field.defaultValue,
        () => pickPhotoFor(dataUrl => editField({ defaultValue: dataUrl }, { refresh: true })),
        () => editField({ defaultValue: '' }, { refresh: true }),
      ),
      grid,
      footerActions,
    );
  } else if (isQr) {
    const qrInput = control('Default QR URL or text', 'text', field.defaultValue, defaultValue => editField({ defaultValue }, { recordHistory: false }), { maxLength: 1000 });
    qrInput.querySelector('input').dataset.fieldValue = '1';
    const batchBtn = document.createElement('button');
    batchBtn.type = 'button';
    batchBtn.className = 'chip-btn';
    batchBtn.textContent = 'Use in batch';
    batchBtn.setAttribute('aria-pressed', String(!field.fixed));
    batchBtn.addEventListener('click', () => editField({ fixed: field.fixed ? undefined : true }, { refresh: true }));
    const chipRow = document.createElement('div');
    chipRow.className = 'toggle-chip-row';
    chipRow.append(batchBtn);
    editor.append(labelInput, qrInput, chipRow, grid, footerActions);
  } else if (isShape) {
    editor.append(labelInput, grid, footerActions);
  } else {
    const valueInput = control(field.fixed ? 'Text' : 'Default value', 'text', field.defaultValue, defaultValue => editField({ defaultValue }, { recordHistory: false }), { maxLength: 1000 });
    valueInput.querySelector('input').dataset.fieldValue = '1';

    const styleBar = document.createElement('div');
    styleBar.className = 'style-toggles';

    const alignGroup = document.createElement('div');
    alignGroup.className = 'align-seg';
    alignGroup.setAttribute('role', 'group');
    alignGroup.setAttribute('aria-label', 'Alignment');
    for (const [val, text] of [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      btn.setAttribute('aria-pressed', String(field.align === val));
      btn.addEventListener('click', () => editField({ align: val }, { refresh: true }));
      alignGroup.append(btn);
    }

    const chipRow = document.createElement('div');
    chipRow.className = 'toggle-chip-row';

    const boldBtn = document.createElement('button');
    boldBtn.type = 'button';
    boldBtn.className = 'chip-btn';
    boldBtn.textContent = 'Bold';
    boldBtn.setAttribute('aria-pressed', String(field.weight === 'bold'));
    boldBtn.addEventListener('click', () => editField({ weight: field.weight === 'bold' ? undefined : 'bold' }, { refresh: true }));

    const italicBtn = document.createElement('button');
    italicBtn.type = 'button';
    italicBtn.className = 'chip-btn';
    italicBtn.textContent = 'Italic';
    italicBtn.setAttribute('aria-pressed', String(field.italic === true));
    italicBtn.addEventListener('click', () => editField({ italic: field.italic ? undefined : true }, { refresh: true }));

    const batchBtn = document.createElement('button');
    batchBtn.type = 'button';
    batchBtn.className = 'chip-btn';
    batchBtn.textContent = 'Use in batch';
    batchBtn.setAttribute('aria-pressed', String(!field.fixed));
    batchBtn.addEventListener('click', () => editField({ fixed: field.fixed ? undefined : true }, { refresh: true }));

    chipRow.append(boldBtn, italicBtn, batchBtn);
    styleBar.append(alignGroup, chipRow);

    editor.append(labelInput, valueInput, styleBar, grid, footerActions);
  }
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

$('photo-file-input').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  const target = photoTarget;
  photoTarget = null;
  if (!file || !target) return;
  try {
    const dataUrl = await preparePhoto(file);
    target(dataUrl);
    notice('Photo added.');
  } catch (error) {
    notice(error.message, true);
  }
});

$('batch-photos-input').addEventListener('change', async event => {
  const files = Array.from(event.target.files ?? []);
  event.target.value = '';
  if (!files.length) return;
  try {
    notice(`Loading ${files.length} photo${files.length === 1 ? '' : 's'}…`);
    const loaded = [];
    for (const file of files) {
      const dataUrl = await preparePhoto(file);
      loaded.push({ name: file.name, dataUrl });
    }
    batchPhotoFiles = loaded;
    records = applyBatchAdjustments(rawRecords);
    renderBatchTools();
    refreshOutput();
    updatePreview();
    notice(`Matched ${loaded.length} photo${loaded.length === 1 ? '' : 's'} to batch records.`);
  } catch (error) {
    notice(error.message, true);
  }
});

async function enableClickToEditOverlay() {
  if (!template.background?.data || scanningText) return;
  scanningText = true;
  syncCanvasToolbar();
  try {
    const blocks = detectedBlocks.length
      ? detectedBlocks
      : await scanTemplateImage(template, pct => {
        const scanBtn = $('scan-text-btn');
        if (scanBtn) scanBtn.textContent = `Scanning… ${Math.round(pct * 100)}%`;
      });

    if (blocks.length && template.fields.length === 0) {
      const existingLabels = [];
      const classified = blocks.map(block => {
        const info = classifyDetectedBlock(block, template.width, template.height, existingLabels);
        existingLabels.push(info.label);
        return { block, info };
      });
      let dynamicItems = classified.filter(item => !item.info.fixed).slice(0, 8);
      if (!dynamicItems.length) {
        const middle = classified
          .filter(item => item.block.top > template.height * 0.2 && item.block.top < template.height * 0.8)
          .sort((a, b) => b.block.size - a.block.size)[0] || classified[0];
        if (middle) {
          middle.info = { ...middle.info, fixed: false, label: 'Name' };
          dynamicItems = [middle];
        }
      }

      if (dynamicItems.length) {
        const targetBlocks = dynamicItems.map(item => item.block);
        const { backgroundDataUrl, colors } = await eraseTextRegions(
          template.background.data,
          template.width,
          template.height,
          targetBlocks,
        );
        const convertedFields = dynamicItems.map(({ block, info }, index) => {
          const padX = Math.max(12, block.width * 0.16);
          const x = Math.max(0, Math.min(Math.floor(template.width - 2), Math.floor(block.left - padX * 0.5)));
          const width = Math.max(1, Math.min(Math.floor(template.width - x), Math.max(40, Math.round(block.width + padX))));
          const y = Math.max(0, Math.min(Math.floor(template.height), Math.round(block.top + block.height / 2)));
          return newField({
            label: String(info.label || 'Field').slice(0, 100),
            x,
            y,
            width,
            size: Math.max(6, Math.min(200, Math.round(block.size))),
            color: colors[index] || block.color || '#18332d',
            align: info.align,
            font: block.font === 'serif' ? 'serif' : 'sans',
            weight: block.bold ? 'bold' : undefined,
            italic: block.italic ? true : undefined,
            required: false,
            defaultValue: String(block.text ?? '').slice(0, 1000),
          });
        });

        const convertedSet = new Set(targetBlocks.map(b => b.id));
        detectedBlocks = blocks.filter(b => !convertedSet.has(b.id));
        scanOverlayActive = false;
        activeField = convertedFields[0]?.id ?? null;

        saveTemplate({
          ...template,
          background: { type: 'image/jpeg', data: backgroundDataUrl },
          fields: convertedFields,
        });
        renderDesign();
        renderSingle();
        updateGenerated();
        const namesList = convertedFields.map(f => f.label).join(', ');
        notice(`Ready! Auto-detected editable fields: ${namesList}. Switch to Generate or click Pick text to add more.`);
        return;
      }
    }

    detectedBlocks = blocks;
    scanOverlayActive = blocks.length > 0;
    if (blocks.length) {
      notice(`Found ${blocks.length} text regions. Click any text on the page to edit it, or click Magic Convert.`);
    } else {
      notice('Document ready. Click Magic Convert or Pick text to detect text.');
    }
  } catch (error) {
    notice(error?.message || 'Could not scan document text.', true);
  } finally {
    scanningText = false;
    syncCanvasToolbar();
    updatePreview();
  }
}

async function handleArtworkFile(file) {
  if (!file) return;
  if (file.size > maxFile) throw new Error('This file is too large. Use a smaller file.');
  const original = template.id;
  notice('Preparing artwork…');
  const artwork = await prepareArtwork(file);
  if (template.id !== original) return;
  const scaleX = artwork.width / template.width;
  const scaleY = artwork.height / template.height;
  const fields = template.fields.map(field => ({
    ...field,
    x: Math.min(artwork.width - 1, field.x * scaleX),
    y: Math.min(field.kind === 'image' ? artwork.height - 1 : artwork.height, field.y * scaleY),
    width: Math.min(artwork.width - Math.min(artwork.width - 1, field.x * scaleX), Math.max(1, field.width * scaleX)),
    size: Math.max(4, Math.min(240, field.size * Math.min(scaleX, scaleY))),
    ...(field.kind === 'image' ? {
      height: Math.min(artwork.height - Math.min(artwork.height - 1, field.y * scaleY), Math.max(4, (field.height ?? 120) * scaleY)),
    } : {}),
  }));
  saveTemplate({ ...template, ...artwork, fields });
  detectedBlocks = getCachedBlocks(artwork.background.data) || [];
  hoveredBlock = null;
  scanOverlayActive = false;
  renderDesign();
  updatePreview();
  await enableClickToEditOverlay();
}

async function handleImageToTemplate(file) {
  if (!file) return;
  notice('Opening document…');
  const artwork = await prepareArtwork(file);
  const stem = file.name.replace(/\.[^.]+$/, '').trim() || 'Document template';
  const starter = newTemplate({
    title: stem.slice(0, 120),
    ...artwork,
    fields: [],
  });
  addTemplate(starter, 'design');
  await enableClickToEditOverlay();
}

async function handleSpreadsheetFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) throw new Error('This file is too large. Use a smaller file.');
  const parsed = await readDataFile(file);
  importTable = parsed;
  $('file-name').textContent = file.name;
  showInput('file');
  notice(`Loaded ${parsed.rows.length} rows from ${file.name}.`);
}

function canvasPoint(event) {
  const box = $('paper').getBoundingClientRect();
  return {
    ptX: ((event.clientX - box.left) / box.width) * template.width,
    ptY: ((event.clientY - box.top) / box.height) * template.height,
    ptPerPx: template.width / box.width,
  };
}

function hitTestCanvas(ptX, ptY, ptPerPx, pointerType = 'mouse') {
  const pxRadius = pointerType === 'touch' ? 16 : 9;
  const tol = Math.max(7, pxRadius * ptPerPx);
  const selected = template.fields.find(f => f.id === activeField);
  if (selected) {
    const box = fieldBounds(selected);
    const L = box.left;
    const R = box.left + box.width;
    const T = box.top;
    const B = box.top + box.height;
    const midY = (T + B) / 2;
    const midX = (L + R) / 2;
    const isImage = isBoxField(selected);

    if (Math.hypot(ptX - L, ptY - T) <= tol) return { kind: 'corner-tl', field: selected };
    if (Math.hypot(ptX - R, ptY - T) <= tol) return { kind: 'corner-tr', field: selected };
    if (Math.hypot(ptX - L, ptY - B) <= tol) return { kind: 'corner-bl', field: selected };
    if (Math.hypot(ptX - R, ptY - B) <= tol) return { kind: 'corner-br', field: selected };

    const inY = ptY >= T - tol * 0.4 && ptY <= B + tol * 0.4;
    const inX = ptX >= L - tol * 0.4 && ptX <= R + tol * 0.4;
    if (inY && (Math.abs(ptX - L) <= tol || Math.hypot(ptX - L, ptY - midY) <= tol)) return { kind: 'resize-left', field: selected };
    if (inY && (Math.abs(ptX - R) <= tol || Math.hypot(ptX - R, ptY - midY) <= tol)) return { kind: 'resize-right', field: selected };
    if (isImage && inX && (Math.abs(ptY - T) <= tol || Math.hypot(ptX - midX, ptY - T) <= tol)) return { kind: 'resize-top', field: selected };
    if (isImage && inX && (Math.abs(ptY - B) <= tol || Math.hypot(ptX - midX, ptY - B) <= tol)) return { kind: 'resize-bottom', field: selected };
  }
  const pad = Math.max(4, 4 * ptPerPx);
  for (let i = template.fields.length - 1; i >= 0; i--) {
    const f = template.fields[i];
    const box = fieldBounds(f);
    if (ptX >= box.left - pad && ptX <= box.left + box.width + pad && ptY >= box.top - pad && ptY <= box.top + box.height + pad) {
      return { kind: 'move', field: f };
    }
  }
  return null;
}

function collectSnapTargets(excludeId) {
  const xs = [template.width / 2, 24, template.width - 24];
  const ys = [template.height / 2, 24, template.height - 24];
  for (const f of template.fields) {
    if (f.id === excludeId) continue;
    const b = fieldBounds(f);
    xs.push(b.left, b.left + b.width / 2, b.left + b.width);
    ys.push(b.top + b.height / 2);
    if (isBoxField(f)) ys.push(b.top, b.top + b.height);
  }
  return { xs, ys };
}

function findBestSnap(candidates, targets, threshold = 4.5) {
  let bestDist = threshold;
  let delta = 0;
  let targetPos = null;
  for (const c of candidates) {
    for (const t of targets) {
      const d = Math.abs(c - t);
      if (d <= bestDist) {
        bestDist = d;
        delta = t - c;
        targetPos = t;
      }
    }
  }
  return targetPos !== null ? { delta, targetPos } : null;
}

function setHoverCursor(hit, blockHit = null) {
  const p = $('paper');
  const k = hit?.kind;
  p.classList.toggle('can-nwse', k === 'corner-tl' || k === 'corner-br');
  p.classList.toggle('can-nesw', k === 'corner-tr' || k === 'corner-bl');
  p.classList.toggle('can-resize', k === 'resize-left' || k === 'resize-right');
  p.classList.toggle('can-ns', k === 'resize-top' || k === 'resize-bottom');
  p.classList.toggle('can-grab', k === 'move');
  p.classList.toggle('can-click-text', !hit && Boolean(blockHit));
}

function hitTestDetectedBlock(ptX, ptY) {
  if (!scanOverlayActive || !detectedBlocks.length) return null;
  for (let i = detectedBlocks.length - 1; i >= 0; i--) {
    const b = detectedBlocks[i];
    if (ptX >= b.left - 3 && ptX <= b.left + b.width + 3 && ptY >= b.top - 3 && ptY <= b.top + b.height + 3) {
      return b;
    }
  }
  return null;
}

function inferFieldLabel(text, existingFields) {
  if (/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b/i.test(text)) {
    return 'Date';
  }
  if (/^[A-Z]{2,6}[-/]\w+[-/]\d+/i.test(text.trim())) {
    return 'Certificate No.';
  }
  if (!existingFields.some(f => !f.fixed && f.kind !== 'image' && /^name$/i.test(f.label))) {
    return 'Name';
  }
  return `Text ${existingFields.length + 1}`.slice(0, 100);
}

async function convertDetectedBlockToField(block) {
  if (!template.background?.data || template.fields.length >= 100) return;
  try {
    notice('Converting text to editable field…');
    const { backgroundDataUrl, color } = await eraseTextBoxAndSampleInk(
      template.background.data,
      template.width,
      template.height,
      block,
    );
    const padX = Math.max(12, block.width * 0.15);
    const x = Math.max(0, Math.min(Math.floor(template.width - 2), Math.floor(block.left - padX * 0.5)));
    const width = Math.max(1, Math.min(Math.floor(template.width - x), Math.max(40, Math.round(block.width + padX))));
    const y = Math.max(0, Math.min(Math.floor(template.height), Math.round(block.top + block.height / 2)));
    const field = newField({
      label: inferFieldLabel(block.text, template.fields).slice(0, 100),
      x,
      y,
      width,
      size: Math.max(6, Math.min(200, Math.round(block.size))),
      color,
      align: 'left',
      font: block.font === 'sans' ? 'sans' : 'serif',
      required: false,
      defaultValue: String(block.text ?? '').slice(0, 1000),
    });
    detectedBlocks = detectedBlocks.filter(b => b.id !== block.id);
    hoveredBlock = null;
    activeField = field.id;
    const isOnlyBlankStarter = template.fields.length === 1
      && template.fields[0].label === 'Name'
      && !template.fields[0].defaultValue
      && !template.fields[0].fixed;
    const nextFields = isOnlyBlankStarter ? [field] : [...template.fields, field];
    saveTemplate({
      ...template,
      background: { type: 'image/jpeg', data: backgroundDataUrl },
      fields: nextFields,
    });
    renderDesign();
    updatePreview();
    notice(`"${block.text}" is now editable.`);
    const valueInput = $('field-editor').querySelector('[data-field-value]');
    if (valueInput) {
      valueInput.focus();
      valueInput.select();
    }
  } catch (error) {
    notice(error.message, true);
  }
}

async function magicConvertAll() {
  if (!template.background?.data || scanningText) return;
  scanningText = true;
  const magicBtn = $('magic-convert-btn');
  magicBtn.textContent = 'Converting…';
  syncCanvasToolbar();
  try {
    let blocks = detectedBlocks.length ? detectedBlocks : await scanTemplateImage(template, pct => {
      magicBtn.textContent = `Converting… ${Math.round(pct * 100)}%`;
    });
    if (!blocks.length) {
      notice('No readable text detected on this image.');
      return;
    }

    const isOnlyBlankStarter = template.fields.length === 1
      && template.fields[0].label === 'Name'
      && !template.fields[0].defaultValue
      && !template.fields[0].fixed;
    const baseFields = isOnlyBlankStarter ? [] : template.fields;
    const room = Math.max(0, 100 - baseFields.length);
    const targetBlocks = blocks.slice(0, room);
    if (!targetBlocks.length) {
      notice('Field limit reached (100 fields max).', true);
      return;
    }

    magicBtn.textContent = 'Lifting layers…';
    const { backgroundDataUrl, colors } = await eraseTextRegions(
      template.background.data,
      template.width,
      template.height,
      targetBlocks,
    );

    const existingLabels = baseFields.map(f => f.label);
    const convertedFields = targetBlocks.map((block, index) => {
      const info = classifyDetectedBlock(block, template.width, template.height, existingLabels);
      existingLabels.push(info.label);
      const padX = Math.max(12, block.width * 0.16);
      const x = Math.max(0, Math.min(Math.floor(template.width - 2), Math.floor(block.left - padX * 0.5)));
      const width = Math.max(1, Math.min(Math.floor(template.width - x), Math.max(40, Math.round(block.width + padX))));
      const y = Math.max(0, Math.min(Math.floor(template.height), Math.round(block.top + block.height / 2)));
      return newField({
        label: String(info.label || 'Text').slice(0, 100),
        x,
        y,
        width,
        size: Math.max(6, Math.min(200, Math.round(block.size))),
        color: colors[index] || block.color || '#18332d',
        align: info.align,
        font: block.font === 'serif' ? 'serif' : 'sans',
        weight: block.bold ? 'bold' : undefined,
        italic: block.italic ? true : undefined,
        fixed: info.fixed ? true : undefined,
        required: false,
        defaultValue: String(block.text ?? '').slice(0, 1000),
      });
    });

    detectedBlocks = [];
    hoveredBlock = null;
    scanOverlayActive = false;
    activeField = convertedFields[0]?.id ?? null;

    saveTemplate({
      ...template,
      background: { type: 'image/jpeg', data: backgroundDataUrl },
      fields: [...baseFields, ...convertedFields],
    });
    renderDesign();
    updatePreview();
    notice(`Converted ${convertedFields.length} text block${convertedFields.length === 1 ? '' : 's'} into editable layers. Press Ctrl+Z to undo.`);
  } catch (error) {
    console.error('Magic Convert error:', error);
    notice(error?.message || 'Magic Convert failed.', true);
  } finally {
    scanningText = false;
    syncCanvasToolbar();
    updatePreview();
  }
}

$('paper').addEventListener('pointerdown', event => {
  if (mode !== 'design' || event.button !== 0) return;
  const { ptX, ptY, ptPerPx } = canvasPoint(event);
  const hit = hitTestCanvas(ptX, ptY, ptPerPx, event.pointerType);
  if (!hit) {
    const blockHit = hitTestDetectedBlock(ptX, ptY);
    if (blockHit) {
      event.preventDefault();
      convertDetectedBlockToField(blockHit);
      return;
    }
    if (!activeField) return;
    const field = template.fields.find(item => item.id === activeField);
    if (!field) return;
    const isImage = isBoxField(field);
    editField({
      x: Math.max(0, Math.min(template.width - field.width, Math.round(ptX - field.width / 2))),
      y: Math.max(0, Math.min(isImage ? template.height - (field.height ?? 120) : template.height, Math.round(isImage ? ptY - (field.height ?? 120) / 2 : ptY))),
    }, { refresh: true });
    return;
  }
  event.preventDefault();
  $('paper').setPointerCapture(event.pointerId);
  if (hit.field.id !== activeField) {
    activeField = hit.field.id;
    renderDesign();
  }
  dragState = {
    pointerId: event.pointerId,
    kind: hit.kind,
    fieldId: hit.field.id,
    startPtX: ptX,
    startPtY: ptY,
    origX: hit.field.x,
    origY: hit.field.y,
    origWidth: hit.field.width,
    origHeight: hit.field.height ?? 120,
    origSize: hit.field.size,
    isImage: isBoxField(hit.field),
    targets: collectSnapTargets(hit.field.id),
    snapshot: structuredClone(template),
    moved: false,
  };
  $('paper').classList.add('grabbing');
});

$('paper').addEventListener('pointermove', event => {
  if (mode !== 'design') return;
  const { ptX, ptY, ptPerPx } = canvasPoint(event);
  if (!dragState) {
    const hit = hitTestCanvas(ptX, ptY, ptPerPx, event.pointerType);
    const blockHit = hit ? null : hitTestDetectedBlock(ptX, ptY);
    const nextHover = hit?.field?.id ?? null;
    const nextBlockHover = blockHit?.id ?? null;
    setHoverCursor(hit, blockHit);
    if (nextHover !== hoveredField || nextBlockHover !== hoveredBlock) {
      hoveredField = nextHover;
      hoveredBlock = nextBlockHover;
      updatePreview();
    }
    return;
  }
  if (event.pointerId !== dragState.pointerId) return;
  const dx = ptX - dragState.startPtX;
  const dy = ptY - dragState.startPtY;
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) dragState.moved = true;

  let next = {};
  snapLines = [];
  const k = dragState.kind;

  if (k === 'move') {
    const maxY = dragState.isImage ? template.height - dragState.origHeight : template.height;
    let nx = Math.max(0, Math.min(template.width - dragState.origWidth, dragState.origX + dx));
    let ny = Math.max(0, Math.min(maxY, dragState.origY + dy));
    const sx = findBestSnap([nx, nx + dragState.origWidth / 2, nx + dragState.origWidth], dragState.targets.xs);
    if (sx) {
      nx = Math.max(0, Math.min(template.width - dragState.origWidth, nx + sx.delta));
      snapLines.push({ axis: 'x', pos: sx.targetPos });
    }
    const centerY = dragState.isImage ? ny + dragState.origHeight / 2 : ny;
    const syCandidates = dragState.isImage ? [ny, centerY, ny + dragState.origHeight] : [ny];
    const sy = findBestSnap(syCandidates, dragState.targets.ys);
    if (sy) {
      ny = Math.max(0, Math.min(maxY, ny + sy.delta));
      snapLines.push({ axis: 'y', pos: sy.targetPos });
    }
    next = { x: Math.round(nx), y: Math.round(ny) };
    badgeText = `${next.x}, ${next.y} pt`;
  } else if (k === 'resize-right') {
    const nw = Math.max(24, Math.min(template.width - dragState.origX, dragState.origWidth + dx));
    next = { width: Math.round(nw) };
    badgeText = `W ${next.width} pt`;
  } else if (k === 'resize-left') {
    const right = dragState.origX + dragState.origWidth;
    const nx = Math.max(0, Math.min(right - 24, dragState.origX + dx));
    next = { x: Math.round(nx), width: Math.round(right - nx) };
    badgeText = `W ${next.width} pt`;
  } else if (k === 'resize-bottom') {
    const nh = Math.max(16, Math.min(template.height - dragState.origY, dragState.origHeight + dy));
    next = { height: Math.round(nh) };
    badgeText = `H ${next.height} pt`;
  } else if (k === 'resize-top') {
    const bottom = dragState.origY + dragState.origHeight;
    const ny = Math.max(0, Math.min(bottom - 16, dragState.origY + dy));
    next = { y: Math.round(ny), height: Math.round(bottom - ny) };
    badgeText = `H ${next.height} pt`;
  } else if (k.startsWith('corner-')) {
    const isLeft = k.endsWith('tl') || k.endsWith('bl');
    const isTop = k.endsWith('tl') || k.endsWith('tr');
    if (dragState.isImage) {
      const right = dragState.origX + dragState.origWidth;
      const bottom = dragState.origY + dragState.origHeight;
      const nx = isLeft ? Math.max(0, Math.min(right - 16, dragState.origX + dx)) : dragState.origX;
      const ny = isTop ? Math.max(0, Math.min(bottom - 16, dragState.origY + dy)) : dragState.origY;
      const nw = isLeft ? right - nx : Math.max(16, Math.min(template.width - nx, dragState.origWidth + dx));
      const nh = isTop ? bottom - ny : Math.max(16, Math.min(template.height - ny, dragState.origHeight + dy));
      next = { x: Math.round(nx), y: Math.round(ny), width: Math.round(nw), height: Math.round(nh) };
      badgeText = `${next.width} × ${next.height} pt`;
    } else {
      // Text corner resize scales font size + width smoothly
      const signedDy = isTop ? -dy : dy;
      const newSize = Math.max(6, Math.min(200, Math.round(dragState.origSize + signedDy * 0.77)));
      const right = dragState.origX + dragState.origWidth;
      const nx = isLeft ? Math.max(0, Math.min(right - 24, dragState.origX + dx)) : dragState.origX;
      const nw = isLeft ? right - nx : Math.max(24, Math.min(template.width - nx, dragState.origWidth + dx));
      next = { x: Math.round(nx), width: Math.round(nw), size: newSize };
      badgeText = `${newSize} pt · W ${next.width}`;
    }
  }

  template = validateTemplate({
    ...template,
    fields: template.fields.map(f => f.id === dragState.fieldId ? { ...f, ...next } : f),
  });
  templates = templates.map(item => item.id === template.id ? template : item);
  if (!dragRaf) {
    dragRaf = requestAnimationFrame(() => {
      dragRaf = 0;
      updatePreview();
    });
  }
});

function finishDrag(event) {
  if (!dragState || (event && event.pointerId !== dragState.pointerId)) return;
  const wasMoved = dragState.moved;
  const before = dragState.snapshot;
  dragState = null;
  snapLines = [];
  badgeText = '';
  $('paper').classList.remove('grabbing');
  if (wasMoved) {
    pushHistory(before);
    persist();
    renderDesign();
  }
  updatePreview();
}

$('paper').addEventListener('pointerup', finishDrag);
$('paper').addEventListener('pointercancel', finishDrag);
$('paper').addEventListener('pointerleave', () => {
  if (!dragState && hoveredField) {
    hoveredField = null;
    setHoverCursor(null);
    updatePreview();
  }
});

let inlineEditingFieldId = null;

function closeInlineEditor(commit = true) {
  const input = $('inline-text-editor');
  if (!input || input.hidden) return;
  const fieldId = inlineEditingFieldId;
  const nextVal = input.value;
  inlineEditingFieldId = null;
  input.hidden = true;
  if (commit && fieldId) {
    const field = template.fields.find(f => f.id === fieldId);
    if (field && nextVal !== (field.defaultValue ?? '')) {
      activeField = fieldId;
      editField({ defaultValue: nextVal }, { refresh: true });
    }
  }
}

function openInlineEditor(field) {
  const input = $('inline-text-editor');
  const canvas = $('paper');
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const scaleX = rect.width / template.width;
  const scaleY = rect.height / template.height;
  const box = fieldBounds(field);
  inlineEditingFieldId = field.id;
  input.value = field.defaultValue ?? '';
  input.style.left = `${Math.max(0, box.left * scaleX)}px`;
  input.style.top = `${Math.max(0, box.top * scaleY)}px`;
  input.style.width = `${Math.max(48, box.width * scaleX)}px`;
  input.style.height = `${Math.max(24, box.height * scaleY)}px`;
  input.style.fontFamily = field.font === 'serif' ? 'Georgia, serif' : 'Arial, sans-serif';
  input.style.fontSize = `${Math.max(11, field.size * scaleY)}px`;
  input.style.fontWeight = field.weight === 'bold' ? '700' : '400';
  input.style.fontStyle = field.italic ? 'italic' : 'normal';
  input.style.textAlign = field.align || 'center';
  input.style.color = field.color || '#18332d';
  input.hidden = false;
  input.focus();
  input.select();
}

const inlineInputEl = $('inline-text-editor');
inlineInputEl.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    closeInlineEditor(true);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeInlineEditor(false);
  }
});
inlineInputEl.addEventListener('blur', () => closeInlineEditor(true));

$('paper').addEventListener('dblclick', event => {
  if (mode !== 'design') return;
  const { ptX, ptY, ptPerPx } = canvasPoint(event);
  const hit = hitTestCanvas(ptX, ptY, ptPerPx);
  if (!hit) return;
  activeField = hit.field.id;
  renderDesign();
  updatePreview();
  if (!isBoxField(hit.field)) {
    openInlineEditor(hit.field);
    return;
  }
  const valueInput = $('field-editor').querySelector('[data-field-value]') ?? $('field-editor').querySelector('input[type="text"]');
  if (valueInput) {
    valueInput.focus();
    valueInput.select();
  }
});

window.addEventListener('keydown', event => {
  if (mode !== 'design' || shared) return;
  const tag = document.activeElement?.tagName;
  const editingText = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !editingText) {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y' && !editingText) {
    event.preventDefault();
    redo();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && !editingText && activeField) {
    event.preventDefault();
    duplicateActiveField();
    return;
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && !editingText && activeField) {
    event.preventDefault();
    removeActiveField();
    return;
  }
  if (editingText || !activeField) return;
  const field = template.fields.find(f => f.id === activeField);
  if (!field) return;
  const step = event.shiftKey ? 10 : 1;
  const maxY = isBoxField(field) ? template.height - (field.height ?? 120) : template.height;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    editField({ x: Math.max(0, Math.round(field.x - step)) }, { refresh: true });
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    editField({ x: Math.min(Math.round(template.width - field.width), Math.round(field.x + step)) }, { refresh: true });
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    editField({ y: Math.max(0, Math.round(field.y - step)) }, { refresh: true });
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    editField({ y: Math.min(Math.round(maxY), Math.round(field.y + step)) }, { refresh: true });
  }
});

// Canvas toolbar bindings
$('tb-center-h')?.addEventListener('click', () => {
  const f = template.fields.find(item => item.id === activeField);
  if (f) editField({ x: Math.max(0, Math.round((template.width - f.width) / 2)) }, { refresh: true });
});
$('tb-center-v')?.addEventListener('click', () => {
  const f = template.fields.find(item => item.id === activeField);
  if (!f) return;
  const ny = isBoxField(f) ? Math.round((template.height - (f.height ?? 120)) / 2) : Math.round(template.height / 2);
  editField({ y: Math.max(0, ny) }, { refresh: true });
});
$('tb-size-down')?.addEventListener('click', () => {
  const f = template.fields.find(item => item.id === activeField);
  if (f && !isBoxField(f)) editField({ size: Math.max(4, Math.round(f.size - 2)) }, { refresh: true });
});
$('tb-size-up')?.addEventListener('click', () => {
  const f = template.fields.find(item => item.id === activeField);
  if (f && !isBoxField(f)) editField({ size: Math.min(240, Math.round(f.size + 2)) }, { refresh: true });
});
$('tb-bold')?.addEventListener('click', () => {
  const f = template.fields.find(item => item.id === activeField);
  if (f && !isBoxField(f)) editField({ weight: f.weight === 'bold' ? undefined : 'bold' }, { refresh: true });
});
$('tb-italic')?.addEventListener('click', () => {
  const f = template.fields.find(item => item.id === activeField);
  if (f && !isBoxField(f)) editField({ italic: f.italic ? undefined : true }, { refresh: true });
});
$('tb-layer-up')?.addEventListener('click', () => moveFieldLayer(1));
$('tb-layer-down')?.addEventListener('click', () => moveFieldLayer(-1));
$('tb-dup')?.addEventListener('click', duplicateActiveField);
$('tb-del')?.addEventListener('click', removeActiveField);
$('design-sample-toggle')?.addEventListener('click', () => {
  designSample = !designSample;
  syncCanvasToolbar();
  updatePreview();
});
$('magic-convert-btn').addEventListener('click', magicConvertAll);
$('scan-text-btn').addEventListener('click', async () => {
  if (!template.background || scanningText) return;
  if (scanOverlayActive) {
    scanOverlayActive = false;
    hoveredBlock = null;
    syncCanvasToolbar();
    updatePreview();
    return;
  }
  if (detectedBlocks.length) {
    scanOverlayActive = true;
    syncCanvasToolbar();
    updatePreview();
    return;
  }
  scanningText = true;
  $('scan-text-btn').textContent = 'Scanning…';
  syncCanvasToolbar();
  try {
    const blocks = await scanTemplateImage(template, pct => {
      $('scan-text-btn').textContent = `Scanning… ${Math.round(pct * 100)}%`;
    });
    detectedBlocks = blocks;
    scanOverlayActive = blocks.length > 0;
    if (blocks.length) {
      notice(`Found ${blocks.length} clickable text lines. Click any text to edit it.`);
    } else {
      notice('No readable text detected on this image.');
    }
  } catch (error) {
    notice(error.message, true);
  } finally {
    scanningText = false;
    syncCanvasToolbar();
    updatePreview();
  }
});

for (const btn of document.querySelectorAll('[data-zoom]')) {
  btn.addEventListener('click', () => {
    zoomMode = btn.dataset.zoom;
    for (const other of document.querySelectorAll('[data-zoom]')) {
      other.setAttribute('aria-pressed', String(other === btn));
    }
    const scale = zoomMode === 'fit' ? '1' : zoomMode;
    $('paper').style.setProperty('--zoom-scale', scale);
  });
}

$('undo-btn').addEventListener('click', undo);
$('redo-btn').addEventListener('click', redo);

$('page-size')?.addEventListener('change', () => {
  const val = $('page-size').value;
  if (val === 'custom') return;
  const [w, h] = val.split('x').map(Number);
  if (!w || !h) return;
  const scaleX = w / template.width;
  const scaleY = h / template.height;
  const fields = template.fields.map(field => {
    const nx = Math.max(0, Math.min(w - 1, Math.round(field.x * scaleX)));
    const nw = Math.max(1, Math.min(w - nx, Math.round(field.width * scaleX)));
    const ny = Math.max(0, Math.min(field.kind === 'image' ? h - 4 : h, Math.round(field.y * scaleY)));
    return {
      ...field,
      x: nx,
      y: ny,
      width: nw,
      size: Math.max(4, Math.min(240, Math.round(field.size * Math.min(scaleX, scaleY)))),
      ...(field.kind === 'image' ? {
        height: Math.max(4, Math.min(h - ny, Math.round((field.height ?? 120) * scaleY))),
      } : {}),
    };
  });
  saveTemplate({ ...template, width: w, height: h, fields });
  renderDesign();
  updatePreview();
});

$('delete-template').addEventListener('click', () => {
  if (templates.length <= 1) return;
  if (!confirmDelete) {
    confirmDelete = true;
    $('delete-template').textContent = 'Click again to delete';
    deleteTimer = setTimeout(resetDeleteConfirm, 3200);
    return;
  }
  resetDeleteConfirm();
  templates = templates.filter(item => item.id !== template.id);
  persist();
  openTemplate(templates[0], 'design');
  notice('Template deleted.');
});

// Drag & Drop files onto spreadsheet dropzone & stage
const dropBtn = $('pick-data');
for (const ev of ['dragenter', 'dragover']) {
  dropBtn.addEventListener(ev, event => {
    event.preventDefault();
    dropBtn.classList.add('drag-over');
  });
}
dropBtn.addEventListener('dragleave', () => dropBtn.classList.remove('drag-over'));
dropBtn.addEventListener('drop', async event => {
  event.preventDefault();
  dropBtn.classList.remove('drag-over');
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  try {
    await handleSpreadsheetFile(file);
  } catch (error) {
    notice(error.message, true);
  }
});

const stageEl = $('canvas-stage');
for (const ev of ['dragenter', 'dragover']) {
  stageEl.addEventListener(ev, event => {
    if (shared) return;
    event.preventDefault();
    stageEl.classList.add('drag-over');
    $('art-drop-cue').hidden = false;
  });
}
stageEl.addEventListener('dragleave', event => {
  if (!stageEl.contains(event.relatedTarget)) {
    stageEl.classList.remove('drag-over');
    $('art-drop-cue').hidden = true;
  }
});
stageEl.addEventListener('drop', async event => {
  stageEl.classList.remove('drag-over');
  $('art-drop-cue').hidden = true;
  if (shared) return;
  event.preventDefault();
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  try {
    if (mode === 'design') await handleArtworkFile(file);
    else await handleImageToTemplate(file);
  } catch (error) {
    notice(error.message, true);
  }
});

$('generate-tab').addEventListener('click', () => showMode('generate'));
$('design-tab').addEventListener('click', () => showMode('design'));
$('library').addEventListener('change', () => openTemplate(templates.find(item => item.id === $('library').value)));
$('new-template').addEventListener('click', () => addTemplate(newTemplate()));
$('paste').addEventListener('input', updateGenerated);
for (const button of document.querySelectorAll('[data-input]')) button.addEventListener('click', () => showInput(button.dataset.input));
$('sample').addEventListener('click', () => {
  const editableFields = template.fields.filter(field => !field.fixed && field.kind !== 'image' && field.kind !== 'shape');
  if (editableFields.length <= 1) {
    $('paste').value = 'Avery Morgan\nJamie Rivera\nRiley Chen';
  } else {
    const seqField = editableFields.find(isSequenceField);
    const lines = ['names: Avery Morgan, Jamie Rivera, Riley Chen'];
    for (const f of editableFields.slice(1)) {
      if (f.id === seqField?.id) lines.push(`${f.label}: ${f.defaultValue || 'MTC-001'}`);
      else if (f.defaultValue) lines.push(`${f.label}: ${f.defaultValue}`);
    }
    $('paste').value = lines.join('\n');
  }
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

async function runExport(shareDirectly = false) {
  saving = true;
  $('download').textContent = 'Preparing files…';
  refreshOutput();
  try {
    const result = await outputDocuments(template, records.map(record => ({ ...record })), $('output-type').value, fraction => {
      $('download').textContent = `Preparing files… ${Math.round(fraction * 100)}%`;
    });
    if (shareDirectly && canWebShareFiles()) {
      const file = new File([result.blob], result.name, { type: result.blob.type });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: template.title });
        notice('Shared.');
        return;
      }
    }
    download(result.blob, result.name);
    notice('Download ready.');
  } catch (error) {
    if (error?.name !== 'AbortError') notice(error.message, true);
  } finally {
    saving = false;
    refreshOutput();
  }
}

$('download').addEventListener('click', () => runExport(false));
$('share-file').addEventListener('click', () => runExport(true));

connectFile('pick-data', 'data-file-input', handleSpreadsheetFile, 10 * 1024 * 1024);
connectFile('import-template', 'template-file', async file => {
  const json = JSON.parse(await file.text());
  const parsed = parseImportPayload(json);
  if (parsed.kind === 'bundle') {
    addTemplatesBundle(parsed.templates);
    notice(`Imported ${parsed.templates.length} templates.`);
    return;
  }
  if (parsed.kind === 'fill') {
    openFillOnly(parsed.template);
    notice('Fill-only template opened.');
    return;
  }
  addTemplate(parsed.template);
  notice('Editable template imported.');
});
connectFile('pick-art', 'art-file', handleArtworkFile);
connectFile('from-image', 'image-template-input', handleImageToTemplate);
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
function addField(kind) {
  const { width, height } = template;
  const isImage = kind === 'image';
  const isQr = kind === 'qr';
  const isShape = kind === 'shape';
  const fixed = kind === 'fixed';
  const qrSize = Math.round(Math.max(48, Math.min(110, Math.min(width, height) * 0.22)));
  const field = newField({
    label: isImage ? 'Photo' : isQr ? 'QR Code' : isShape ? 'Shape' : fixed ? 'Fixed text' : template.fields.some(item => !item.fixed && !isBoxField(item)) ? `Field ${template.fields.length + 1}` : 'Name',
    x: isImage ? Math.round(width * 0.08) : isQr ? Math.round(width * 0.72) : isShape ? Math.round(width * 0.1) : Math.round(width * .15),
    y: isImage ? Math.round(height * 0.3) : isQr ? Math.round(height * 0.65) : isShape ? Math.round(height * 0.15) : Math.round(height * .5),
    width: isImage ? Math.round(Math.min(120, width * 0.18)) : isQr ? qrSize : isShape ? Math.round(width * 0.35) : Math.round(width * .7),
    size: Math.round(Math.max(4, Math.min(42, height * .07))),
    ...(isImage ? { kind: 'image', height: Math.round(Math.min(150, height * 0.25)), required: false } : {}),
    ...(isQr ? { kind: 'qr', height: qrSize, required: false, defaultValue: 'https://paperbatch.app' } : {}),
    ...(isShape ? { kind: 'shape', shape: 'rect', height: Math.round(Math.min(90, height * 0.15)), required: false } : {}),
    ...(fixed ? { fixed: true, required: false, defaultValue: 'Your text' } : {}),
  });
  activeField = field.id;
  saveTemplate({ ...template, fields: [...template.fields, field] });
  renderDesign();
  updatePreview();
}
$('add-field')?.addEventListener('click', () => addField('field'));
$('add-text')?.addEventListener('click', () => addField('fixed'));
$('add-photo')?.addEventListener('click', () => addField('image'));
$('add-qr')?.addEventListener('click', () => addField('qr'));
$('add-shape')?.addEventListener('click', () => addField('shape'));
$('gen-add-field')?.addEventListener('click', () => {
  addField('field');
  focusedGenerateField = activeField;
  renderSingle();
  updateGenerated();
});
$('gen-add-photo')?.addEventListener('click', () => {
  addField('image');
  focusedGenerateField = activeField;
  renderSingle();
  updateGenerated();
});

$('share').addEventListener('click', () => {
  $('share-status').textContent = '';
  $('share-link-box').hidden = true;
  $('share-template-file').hidden = !canWebShareFiles();
  $('share-dialog').showModal();
});
$('share-template-file').addEventListener('click', async () => {
  try {
    const filename = `${fileStem(template.title)}.paperbatch.json`;
    const file = new File([JSON.stringify(validateTemplate(template), null, 2)], filename, { type: 'application/json' });
    if (canWebShareFiles() && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: `${template.title} template` });
      $('share-status').textContent = 'Template shared.';
    } else {
      download(file, filename);
      $('share-status').textContent = 'Template file downloaded.';
    }
  } catch (error) {
    if (error?.name !== 'AbortError') $('share-status').textContent = error.message;
  }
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
$('export-blank-png').addEventListener('click', async () => {
  try {
    const img = await outputImage(template, {}, 'png');
    download(img.blob, `${fileStem(template.title)}-template.png`);
    $('share-status').textContent = 'Template PNG downloaded.';
  } catch (error) {
    $('share-status').textContent = error.message;
  }
});
$('export-bundle').addEventListener('click', () => {
  const json = exportBundle(templates);
  download(new Blob([JSON.stringify(json)], { type: 'application/json' }),
    'paperbatch-templates-backup.paperbatch.json');
  $('share-status').textContent = `Exported ${templates.length} templates.`;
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

$('help-btn').addEventListener('click', () => $('help-dialog').showModal());

let mobileOnStage = false;
$('mobile-jump').addEventListener('click', () => {
  mobileOnStage = !mobileOnStage;
  const target = mobileOnStage ? $('stage-section') : $('panel-section');
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('mobile-jump').textContent = mobileOnStage ? 'Back to form' : 'Preview';
});

function openFillOnly(linked) {
  shared = true;
  for (const id of ['design-tab', 'new-template', 'from-image', 'import-template', 'share', 'library']) $(id).hidden = true;
  $('shared-title').textContent = linked.title;
  $('shared-title').hidden = false;
  document.body.classList.add('fill-only');
  openTemplate(linked, 'generate');
}

openTemplate(template, 'generate');
function loadHashLink() {
  try {
    const linked = decodeLink(location.hash);
    if (linked) openFillOnly(linked);
  } catch {
    notice('This fill-only link could not be opened. You can still use a sample template.', true);
  }
}
loadHashLink();
window.addEventListener('hashchange', loadHashLink);
