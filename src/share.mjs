import { newTemplate, validateTemplate } from './model.mjs';

const prefix = '#fill=';
const maxLength = 6000;

export function editableCopy(template) {
  return { ...validateTemplate(template), id: newTemplate().id };
}

export function encodeLink(template, location) {
  if (template.background) throw new Error('Use an editable template file to share uploaded artwork.');
  const bytes = new TextEncoder().encode(JSON.stringify(validateTemplate(template)));
  const data = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  if (data.length > maxLength) throw new Error('This design is too large for a link. Share the template file instead.');
  const url = new URL(location);
  url.hash = prefix + data;
  return url.href;
}

export function decodeLink(hash) {
  if (!hash.startsWith(prefix)) return null;
  const data = hash.slice(prefix.length);
  if (data.length > maxLength || !/^[A-Za-z0-9_-]+$/.test(data)) throw new Error('Invalid fill-only link.');
  const decoded = atob(data.replaceAll('-', '+').replaceAll('_', '/'));
  const json = new TextDecoder().decode(Uint8Array.from(decoded, char => char.charCodeAt(0)));
  const template = validateTemplate(JSON.parse(json));
  if (template.background) throw new Error('Fill-only links cannot include uploaded artwork.');
  return template;
}
