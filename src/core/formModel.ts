// ─── Form models ─────────────────────────────────────────────
//
// A form model describes a document type produced by software: section
// titles, repeated blocks and the labels of their fields, and what each
// value becomes in the graph. Models are user configuration, imported as
// JSON (docs/lecture-formulaires.md, section 3); none is built in.

import { findDates } from './dates.ts';

export interface FormField {
  /** Label and its alternative wordings. */
  labels: string[];
  /** The value becomes this property of the block's element. */
  property?: string;
  /** Property type; 'text' when absent. */
  type?: 'text' | 'date' | 'number' | 'boolean';
  /** The value is a date or a period: an event of the element, named by this template. */
  event?: string;
  /** The value is added to the note of the element (text sections of the document). */
  note?: true;
  /** Read, not offered: a value used by names and composed fields only. */
  offer?: false;
  /** Composed from other fields: "{Jour}/{Mois}/{Année}". */
  value?: string;
  /** Positional forms: the options checked by a cross in the section. */
  checks?: true;
  /** The printed label itself is the value: a role on a line of its own ("Président") that opens a block. */
  labelIsValue?: true;
  /** A field of the document: its value goes to the block of this section instead (the person a sheet describes). */
  addTo?: string;
  /** Offered unchecked: a label of the form the user did not keep, shown for them to take or leave. */
  unchecked?: true;
}

export interface FormBlockDef {
  /** Label that opens a new block; '*' opens one at each line starting with a bullet. */
  startsWith: string[];
  element: { tag: string | null; label: string | null };
  fields: FormField[];
  /** No labels: the block's text is offered as is. */
  free: boolean;
  /** Links to the blocks of another section; the label may hold values of the block: "{Qualité} de". */
  links: { to: string; label: string }[];
}

export interface FormSection {
  id: string;
  /** Empty for the section that opens with the document (`fromStart`). */
  titles: string[];
  /** The section runs from the start of the document to the first title: a document without titles is one such section. */
  fromStart?: true;
  /** Absent: a section of free text, left to the usual highlighting. */
  block?: FormBlockDef;
  /** Free text section whose whole text goes to the document: a property, or its note. */
  textField?: FormField;
}

export interface FormModel {
  id: string;
  name: string;
  /** Labels that must all be on the first page for the model to be offered. */
  signature: string[];
  /** Values read as empty. */
  empty: string[];
  /** Beginnings of lines the model editor does not report as unread (a footer, a date of issue). */
  ignore?: string[];
  /** Fields outside blocks: properties of the element carrying the document. */
  documentFields: FormField[];
  sections: FormSection[];
  /** Label of a link from each block's element to the element carrying the document. */
  documentLink?: string;
  /**
   * Absent: read line by line. 'positional': values in boxes, labels printed
   * under them. 'fields': the fields of a PDF form, matched by name.
   * 'columns': each label left of its value (on one or two lines), or a
   * column heading above it. The last three give one block per section.
   */
  layout?: FormLayout;
}

export type FormLayout = 'positional' | 'fields' | 'columns';
const LAYOUTS: FormLayout[] = ['positional', 'fields', 'columns'];

export const BULLET = '*';

/** Part of an imported model left out, for the import message. */
export interface ModelIssue {
  reason: 'no_name' | 'no_signature' | 'no_title' | 'duplicate_id' | 'no_start' | 'no_label' | 'no_target' | 'unknown_link' | 'unknown_add_to';
  /** Title of the section concerned; absent for the document's fields and the model itself. */
  section?: string;
  /** Field label, or link target. */
  subject?: string;
}

/** Case, accents, spaces, the kind of apostrophe and a trailing colon do not count. */
export function foldLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘ʼ]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*:\s*$/, '')
    .trim();
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function textList(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const item of list) {
    const s = text(item);
    if (s && !out.some((o) => foldLabel(o) === foldLabel(s))) out.push(s);
  }
  return out;
}

const TYPES = ['text', 'date', 'number', 'boolean'] as const;

function field(raw: unknown, section: string | undefined, dropped: ModelIssue[]): FormField | null {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const property = text(f.property);
  const value = text(f.value);
  const checks = f.checks === true;
  // A composed field or the checked options are named by their property.
  const labels = textList(f.label ?? f.labels ?? ((value || checks) && property ? property : undefined));
  if (!labels.length) {
    dropped.push({ reason: 'no_label', section });
    return null;
  }
  const event = text(f.event);
  const offer = f.offer === false;
  if (!property && !event && !offer) {
    dropped.push({ reason: 'no_target', section, subject: labels[0] });
    return null;
  }
  const type = TYPES.find((t) => t === f.type);
  const labelIsValue = f.labelIsValue === true && !!property && !value && !checks;
  const addTo = text(f.addTo);
  // `checked: false` in an imported file, `unchecked` once saved in the settings.
  const unchecked = (f.checked === false || f.unchecked === true) && !!property && !offer;
  return {
    ...(addTo ? { addTo } : {}),
    ...(unchecked ? { unchecked: true as const } : {}),
    labels,
    ...(property ? { property } : {}),
    ...(event ? { event } : {}),
    ...(type && type !== 'text' ? { type } : {}),
    ...(offer ? { offer: false as const } : {}),
    ...(value ? { value } : {}),
    ...(checks && property ? { checks: true as const } : {}),
    ...(labelIsValue ? { labelIsValue: true as const } : {}),
  };
}

function fields(raw: unknown, section: string | undefined, dropped: ModelIssue[]): FormField[] {
  return (Array.isArray(raw) ? raw : []).map((f) => field(f, section, dropped)).filter((f): f is FormField => f !== null);
}

function block(raw: unknown, section: string, dropped: ModelIssue[], positional: boolean): FormBlockDef | null {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const startsWith = textList(b.startsWith);
  // A positional section is one block: nothing to open it.
  if (!startsWith.length && !positional) {
    dropped.push({ reason: 'no_start', section });
    return null;
  }
  const el = (b.element && typeof b.element === 'object' ? b.element : {}) as Record<string, unknown>;
  const links = (Array.isArray(b.links) ? b.links : [])
    .map((l) => (l && typeof l === 'object' ? (l as Record<string, unknown>) : {}))
    .map((l) => ({ to: text(l.to), label: text(l.label) }))
    .filter((l) => l.to && l.label);
  return {
    startsWith,
    element: { tag: text(el.tag) || null, label: text(el.label) || null },
    fields: fields(b.fields, section, dropped),
    free: b.free === true,
    links,
  };
}

/**
 * Imported JSON to a usable model, or null when it cannot be one. What is
 * left out is listed in `dropped`, to be shown to the user. A model already
 * normalized (exported) is accepted as well: `labels`, `titles`, `documentFields`.
 */
export function normalizeFormModel(raw: unknown): { model: FormModel | null; dropped: ModelIssue[] } {
  const dropped: ModelIssue[] = [];
  const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = text(m.name);
  const signature = textList(m.signature);
  if (!name) return { model: null, dropped: [{ reason: 'no_name' }] };
  if (!signature.length) return { model: null, dropped: [{ reason: 'no_signature' }] };
  const layout = LAYOUTS.find((l) => l === m.layout);
  const positional = !!layout;
  const doc = (m.document && typeof m.document === 'object' ? m.document : {}) as Record<string, unknown>;
  const documentFields = fields(doc.fields ?? m.documentFields, undefined, dropped);
  const sections: FormSection[] = [];
  for (const rawSection of (Array.isArray(m.sections) ? m.sections : [])) {
    const s = (rawSection && typeof rawSection === 'object' ? rawSection : {}) as Record<string, unknown>;
    const titles = textList(s.title ?? s.titles);
    // One section may open with the document, without a title.
    const fromStart = !titles.length && (s.start === true || s.fromStart === true) && !sections.some((o) => o.fromStart);
    if (!titles.length && !fromStart) {
      dropped.push({ reason: 'no_title' });
      continue;
    }
    const id = text(s.id) || titles[0] || 'debut';
    if (sections.some((o) => o.id === id)) {
      dropped.push({ reason: 'duplicate_id', section: titles[0], subject: id });
      continue;
    }
    // Without a title, a block has nothing to open it but its label, whatever the layout.
    const def = s.block !== undefined && s.text !== true ? block(s.block, titles[0] ?? id, dropped, positional) : null;
    const textProperty = !def ? text(s.property) || text((s.textField as Record<string, unknown> | undefined)?.property) : '';
    const asNote = s.note === true || (s.textField as Record<string, unknown> | undefined)?.note === true;
    // `addTo` at the top of an imported section, in `textField` once saved in the settings.
    const addTo = text(s.addTo) || text((s.textField as Record<string, unknown> | undefined)?.addTo);
    const textField: FormField | null = def || fromStart ? null : asNote ? { labels: titles, note: true } : textProperty ? { labels: titles, property: textProperty, ...(addTo ? { addTo } : {}) } : null;
    sections.push({ id, titles, ...(fromStart ? { fromStart: true as const } : {}), ...(def ? { block: def } : {}), ...(textField ? { textField } : {}) });
  }
  for (const s of sections) {
    if (!s.block) continue;
    s.block.links = s.block.links.filter((l) => {
      const ok = sections.some((o) => o.id === l.to && o.block);
      if (!ok) dropped.push({ reason: 'unknown_link', section: s.titles[0] ?? s.id, subject: l.to });
      return ok;
    });
  }
  // A value goes only to the block of a section of blocks, not a list.
  const blockSection = (id: string) => sections.some((o) => o.id === id && o.block && !o.block.free);
  const checkAddTo = (f: FormField, section?: string) => {
    if (!f.addTo || blockSection(f.addTo)) return;
    dropped.push({ reason: 'unknown_add_to', ...(section ? { section } : {}), subject: f.addTo });
    delete f.addTo;
  };
  for (const f of documentFields) checkAddTo(f);
  for (const s of sections) if (s.textField) checkAddTo(s.textField, s.titles[0] ?? s.id);
  return {
    model: {
      id: text(m.id) || name,
      name,
      signature,
      empty: textList(m.empty),
      ...(textList(m.ignore).length ? { ignore: textList(m.ignore) } : {}),
      documentFields,
      sections,
      ...(text(m.documentLink) ? { documentLink: text(m.documentLink) } : {}),
      ...(layout ? { layout } : {}),
    },
    dropped,
  };
}

/** First date of a value as dd/mm/yyyy, with its hour when it has one. */
function firstDate(value: string): string | undefined {
  const d = findDates(value)[0];
  if (!d) return undefined;
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${p(d.date.getDate())}/${p(d.date.getMonth() + 1)}/${d.date.getFullYear()}`;
  return d.hasTime ? `${day} ${p(d.date.getHours())}:${p(d.date.getMinutes())}` : day;
}

/** "Oui", "x", "coché", "vrai" > true; "Non", "faux" > false; anything else, not a yes or no. */
export function booleanOf(text: string): boolean | null {
  const t = text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  if (/^(oui|yes|o|y|x|vrai|true|1|coche|cochee|on)$/.test(t)) return true;
  if (/^(non|no|n|faux|false|0|off)$/.test(t)) return false;
  return null;
}

/**
 * Replaces each {Label} by the value of that field, or empties the
 * template's part. {Label|date} keeps the first date of the value, to tell
 * apart blocks of one kind ("{Qualification} {Période|date}"); {Label|line}
 * its first line, for a value written on several (a name, then a birth).
 */
export function fillTemplate(template: string, valueOf: (label: string) => string | undefined, firstLineOf?: (label: string) => string | undefined): string {
  return template
    .replace(/\{([^}|]+)(\|date|\|line)?\}/g, (_, label: string, filter?: string) => {
      const value = valueOf(label.trim());
      if (value === undefined) return '';
      if (filter === '|date') return firstDate(value) ?? '';
      if (filter === '|line') return firstLineOf?.(label.trim()) ?? value;
      return value;
    })
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
