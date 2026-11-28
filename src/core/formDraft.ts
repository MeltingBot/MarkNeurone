// ─── Drafting a form model ───────────────────────────────────
//
// From the lines of a PDF form to a model the user adjusts: titles,
// labels and values are told apart by their font (titles larger, labels
// in a font of their own), repeated labels make blocks, lists of
// "Key : value" make free items. Nothing is final: every choice is shown
// in the model editor, tried on the document, and saved by the user.

import { foldLabel, normalizeFormModel, type FormLayout, type FormModel } from './formModel.ts';
import { formLines, keyValuePairs, type FormLine, type FormMark, type FormPageInput } from './formReader.ts';
import { findDateRange, findDates } from './dates.ts';
import { ALIGNED, LABEL_LINES, pagePhrases, readColumns } from './formColumns.ts';
import type { Phrase } from './formPositional.ts';
import { bandsOf, choiceGroups, fieldName, fieldsLayout, isFilled, positionalLayout, positionalValues, widgetLabel, widgetOption, widgetSection } from './formPositional.ts';

/** 'read': read for names and composed fields, not offered; 'checks': the options checked in the section. */
export type DraftFieldType = 'text' | 'date' | 'number' | 'boolean' | 'event' | 'skip' | 'read' | 'checks';
export type DraftSectionKind = 'document' | 'block' | 'list' | 'text' | 'note';

export interface DraftField {
  label: string;
  /** Other wordings of the label, kept from an existing model. */
  aliases?: string[];
  property: string;
  type: DraftFieldType;
  /** Composed field: its value made of other fields, "{Jour}/{Mois}/{Année}". */
  template?: string;
  /** A field of the document whose value goes to the block of this section, kept from an existing model. */
  addTo?: string;
  /** The printed label is the value, kept from an existing model. */
  labelIsValue?: true;
}

export interface DraftSection {
  id: string;
  /** Empty for the section that opens with the document (`fromStart`). */
  title: string;
  /** Runs from the start of the document to the first title. */
  fromStart?: true;
  /** Other wordings of the title, kept from an existing model. */
  otherTitles?: string[];
  /** Text section kept as a document property, from an existing model. */
  textProperty?: string;
  /** Its text goes to the block of this section instead, kept from an existing model. */
  textAddTo?: string;
  kind: DraftSectionKind;
  fields: DraftField[];
  /** Label opening a block. */
  startsWith: string;
  tag: string;
  /** Name of the block's element: "{Label}", "{Label|date}". */
  nameTemplate: string;
  links: { to: string; label: string }[];
}

export interface FormDraft {
  id: string;
  name: string;
  signature: string[];
  empty: string[];
  /** Beginnings of lines not reported as unread. */
  ignore?: string[];
  /** Texts taken from the document by a click on a line, to review before export (not part of the model). */
  fromPage?: PageText[];
  documentLink: string;
  /** Fields before the first title: always the document's. */
  header: DraftField[];
  sections: DraftSection[];
  /** Values in boxes, labels under them; or the fields of a PDF form. */
  layout?: FormLayout;
}

const BULLET = /^[*•\-–]\s*/;
const hasLetter = (s: string) => /\p{L}/u.test(s);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const fontKey = (l: FormLine) => l.fonts.join('+');

/** Title, label or value, from the fonts of the form. */
export function classifyLines(lines: FormLine[]): ('title' | 'label' | 'value')[] {
  const byFont = new Map<string, FormLine[]>();
  for (const l of lines) byFont.set(fontKey(l), [...(byFont.get(fontKey(l)) ?? []), l]);
  const keys = [...byFont.keys()].filter((k) => k !== '');
  if (!keys.length) {
    // No fonts: a label is a short line ending with a colon.
    return lines.map((l) => (/^[^:]{1,60}:\s*$/.test(l.text) ? 'label' : 'value'));
  }
  const common = keys.reduce((a, b) => (byFont.get(b)!.length > byFont.get(a)!.length ? b : a));
  const bodySize = median(byFont.get(common)!.map((l) => l.size));
  const titleKeys = new Set(keys.filter((k) => median(byFont.get(k)!.map((l) => l.size)) >= bodySize * 1.2));
  // Labels and values alternate: the pair of fonts most often one after the other.
  const pairs = new Map<string, number>();
  lines.forEach((l, i) => {
    const next = lines[i + 1];
    if (!next || next.page !== l.page) return;
    const a = fontKey(l);
    const b = fontKey(next);
    if (a && b && a !== b && !titleKeys.has(a) && !titleKeys.has(b)) pairs.set(`${a}>${b}`, (pairs.get(`${a}>${b}`) ?? 0) + 1);
  });
  const top = [...pairs].sort((x, y) => y[1] - x[1])[0]?.[0];
  const labelKey = top ? top.split('>')[0] : null;
  return lines.map((l) => {
    const k = fontKey(l);
    if (titleKeys.has(k)) return 'title';
    // A code in the label font (digits only) is a value.
    if (k === labelKey && hasLetter(l.text) && l.text.length <= 60) return 'label';
    return 'value';
  });
}

/** "Victime(s)" > "Victime": a tag offered from a title. */
function tagOf(title: string): string {
  return title.replace(/\((?:e|s|es|x)\)/gi, '').replace(/\s+/g, ' ').trim();
}

function slug(s: string): string {
  return foldLabel(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rubrique';
}

function guessType(samples: string[]): DraftFieldType {
  const filled = samples.filter((s) => s.trim());
  if (!filled.length) return 'text';
  if (filled.some((s) => findDateRange(findDates(s)))) return 'event';
  if (filled.every((s) => findDates(s).length > 0)) return 'date';
  return 'text';
}

interface RawSection {
  title: string | null;
  labels: Map<string, { label: string; count: number; samples: string[] }>;
  firstLabel: string | null;
  values: string[];
}

/** A first model for the document, to adjust in the editor. */
export function draftFromPages(pages: FormPageInput[], name: string): FormDraft {
  return draftFields(pages, name) ?? draftPositional(pages, name) ?? draftColumns(pages, name) ?? draftByLines(pages, name);
}

function draftByLines(pages: FormPageInput[], name: string): FormDraft {
  const lines = formLines(pages);
  const kinds = classifyLines(lines);
  const raws: RawSection[] = [{ title: null, labels: new Map(), firstLabel: null, values: [] }];
  const titles: string[] = [];
  let current: { label: string; samples: string[] } | null = null;
  lines.forEach((l, i) => {
    const sec = raws[raws.length - 1];
    if (kinds[i] === 'title') {
      titles.push(l.text);
      raws.push({ title: l.text, labels: new Map(), firstLabel: null, values: [] });
      current = null;
    } else if (kinds[i] === 'label') {
      const key = foldLabel(l.text);
      const entry = sec.labels.get(key) ?? { label: l.text.replace(/\s*:\s*$/, ''), count: 0, samples: [] };
      entry.count++;
      sec.labels.set(key, entry);
      sec.firstLabel ??= key;
      current = { label: key, samples: entry.samples };
      entry.samples.push('');
    } else {
      sec.values.push(l.text);
      if (current) current.samples[current.samples.length - 1] = `${current.samples[current.samples.length - 1]} ${l.text}`.trim();
    }
  });

  // Values found under several labels and without digits: "Non renseigné".
  const seen = new Map<string, Set<string>>();
  for (const r of raws) for (const [key, e] of r.labels) for (const s of e.samples) if (s && !/\d/.test(s)) seen.set(s, (seen.get(s) ?? new Set()).add(key));
  const empty = [...seen].filter(([, keys]) => keys.size >= 3).map(([s]) => s);
  const isEmpty = (s: string) => !s || empty.includes(s) || /^[xX\s.]+$/.test(s);

  const fieldsOf = (r: RawSection): DraftField[] =>
    [...r.labels.values()].map((e) => ({ label: e.label, property: e.label, type: guessType(e.samples.filter((s) => !isEmpty(s))) }));

  const ids = new Set<string>();
  const sections: DraftSection[] = [];
  for (const r of raws.slice(1)) {
    const title = r.title!;
    let id = slug(title);
    for (let n = 2; ids.has(id); n++) id = `${slug(title)}-${n}`;
    ids.add(id);
    const fields = fieldsOf(r);
    const first = r.firstLabel ? r.labels.get(r.firstLabel)! : null;
    const items = r.values.filter((v) => BULLET.test(v) || keyValuePairs(v).length >= 2).length;
    let kind: DraftSectionKind;
    if (items) kind = 'list';
    else if (!fields.length) kind = 'text';
    else if ((first && first.count > 1) || /\((?:e|s|es|x)\)/i.test(title)) kind = 'block';
    else kind = 'document';
    // Named after its first field with letters (a code is not a name), and
    // its date when it has one: blocks of the same kind stay apart.
    const named = [...r.labels.values()].find((e) => e.samples.some((s) => !isEmpty(s) && hasLetter(s))) ?? first;
    const dated = fields.find((f) => f.type === 'event');
    const nameTemplate = named ? `{${named.label}}${dated && dated.label !== named.label ? ` {${dated.label}|date}` : ''}` : '';
    sections.push({
      id,
      title,
      kind,
      fields,
      startsWith: first?.label ?? '',
      tag: kind === 'block' || kind === 'list' ? tagOf(title) : '',
      nameTemplate,
      links: [],
    });
  }
  // A section holding the label that opens blocks elsewhere has the same blocks
  // (a section left empty in this copy of the form).
  for (const s of sections) {
    if (s.kind !== 'document') continue;
    const twin = sections.find((o) => o !== s && o.kind === 'block' && s.fields.some((f) => foldLabel(f.label) === foldLabel(o.startsWith)));
    if (!twin) continue;
    s.kind = 'block';
    s.startsWith = twin.startsWith;
    s.tag = tagOf(s.title);
    s.nameTemplate = `{${twin.startsWith}}`;
  }
  // A title with nothing under it (the form's own title) only signs the model,
  // and names it when no name is given.
  const kept = sections.filter((s, i) => s.fields.length || raws[i + 1].values.length);
  const formTitle = sections.find((s, i) => !s.fields.length && !raws[i + 1].values.length)?.title;
  name = name || formTitle || 'Formulaire';
  return {
    id: slug(name),
    name,
    signature: titles.slice(0, 2),
    empty,
    documentLink: '',
    header: fieldsOf(raws[0]).filter((f) => f.type !== 'event'),
    sections: kept,
  };
}

/** Rows with two labels, each before its value, under which a form is read in columns. */
const PAIRED_ROWS = 3;
const MAX_LABEL = 60;

/**
 * A form in columns, or null: labels in a font of their own, each left of
 * its value, two of them on some rows. Titles are the larger texts; a label
 * may hold on two lines; the first label of a section, when it comes back,
 * opens an element at each of its occurrences.
 */
function draftColumns(pages: FormPageInput[], name: string): FormDraft | null {
  const { phrases } = pagePhrases(pages);
  if (phrases.some((p) => !p.words[0].font)) return null;
  const fontOf = (p: Phrase) => p.words[0].font;
  const rows: Phrase[][] = [];
  for (const p of phrases) {
    const last = rows[rows.length - 1];
    if (last && last[0].page === p.page && Math.abs(last[0].y - p.y) <= Math.max(last[0].size, p.size) * 0.35) last.push(p);
    else rows.push([p]);
  }
  // Baselines of a row differ by a hair: left to right within each.
  for (const row of rows) row.sort((x, y) => x.x0 - y.x0);
  // A label's font: more often left of another font on a row than right of one.
  const left = new Map<string, number>();
  const right = new Map<string, number>();
  for (const row of rows) {
    row.forEach((p, i) => {
      const next = row[i + 1];
      if (!next || fontOf(next) === fontOf(p)) return;
      left.set(fontOf(p), (left.get(fontOf(p)) ?? 0) + 1);
      right.set(fontOf(next), (right.get(fontOf(next)) ?? 0) + 1);
    });
  }
  const labelFonts = new Set([...left].filter(([f, n]) => n > (right.get(f) ?? 0)).map(([f]) => f));
  const body = median(phrases.map((p) => p.size));
  const large = (p: Phrase) => p.size >= body * 1.2;
  const labelLike = (p: Phrase) => labelFonts.has(fontOf(p)) && hasLetter(p.text) && p.text.length <= MAX_LABEL && !large(p);
  const paired = rows.filter((row) => row.filter((p, i) => labelLike(p) && row[i + 1] && !labelLike(row[i + 1])).length >= 2);
  if (paired.length < PAIRED_ROWS) return null;

  // A label on two lines: the second ends with the colon, and is not a label of its own elsewhere.
  const colon = (p: Phrase) => /:\s*$/.test(p.text);
  const under = (p: Phrase, q: Phrase) => q.page === p.page && Math.abs(q.x0 - p.x0) <= ALIGNED && p.y - q.y > 0 && p.y - q.y <= Math.max(p.size, q.size) * LABEL_LINES;
  const candidates = phrases.filter(labelLike);
  const headOf = (q: Phrase) => (colon(q) ? candidates.find((p) => !colon(p) && under(p, q)) : undefined);
  const alone = new Set(candidates.filter((q) => colon(q) && !headOf(q)).map((q) => foldLabel(q.text)));
  const tails = new Map<Phrase, Phrase>();
  for (const q of candidates) {
    const head = headOf(q);
    if (head && !alone.has(foldLabel(q.text)) && !tails.has(head)) tails.set(head, q);
  }
  const second = new Set(tails.values());

  interface Raw { title: string; labels: { text: string; closed: boolean }[] }
  const raws: Raw[] = [{ title: '', labels: [] }];
  const titles: { text: string; page: number }[] = [];
  for (const row of rows) {
    // The first of the large texts of a row is its title ("Director" before its number).
    if (large(row[0]) && hasLetter(row[0].text)) {
      titles.push({ text: row[0].text, page: row[0].page });
      raws.push({ title: row[0].text, labels: [] });
      continue;
    }
    for (const p of row) {
      if (!labelLike(p) || second.has(p)) continue;
      const tail = tails.get(p);
      const text = (tail ? `${p.text} ${tail.text}` : p.text).replace(/\s*:\s*$/, '');
      raws[raws.length - 1].labels.push({ text, closed: colon(tail ?? p) });
    }
  }
  const withLabels = raws.filter((r) => r.title && r.labels.length);
  if (!withLabels.length) return null;

  const ids = new Set<string>();
  const sections = withLabels.map((r) => {
    let id = slug(r.title);
    for (let n = 2; ids.has(id); n++) id = `${slug(r.title)}-${n}`;
    ids.add(id);
    const unique = r.labels.filter((l, i) => r.labels.findIndex((o) => foldLabel(o.text) === foldLabel(l.text)) === i);
    const first = unique[0];
    const repeated = r.labels.filter((l) => foldLabel(l.text) === foldLabel(first.text)).length > 1;
    return { id, title: r.title, labels: unique, startsWith: repeated ? first.text : '' };
  });
  const header = raws[0].labels.filter((l, i, all) => all.findIndex((o) => foldLabel(o.text) === foldLabel(l.text)) === i);

  // Read once with every label, to know what each one holds in this document.
  const formTitle = titles.find((t) => !withLabels.some((r) => r.title === t.text))?.text;
  const modelName = name || formTitle || 'Formulaire';
  const probe = normalizeFormModel({
    name: modelName,
    signature: [modelName],
    layout: 'columns',
    document: { fields: header.map((l) => ({ label: l.text, property: l.text })) },
    sections: sections.map((s) => ({ id: s.id, title: s.title, block: { startsWith: s.startsWith, element: { tag: null, label: null }, fields: s.labels.map((l) => ({ label: l.text, property: l.text })) } })),
  }).model;
  if (!probe) return null;
  const reading = readColumns(pages, probe);
  const samples = (sectionId: string | null, label: string) =>
    (sectionId === null ? reading.document : reading.blocks.filter((b) => b.sectionId === sectionId).flatMap((b) => b.values)).filter((v) => foldLabel(v.label) === foldLabel(label)).map((v) => v.text);
  // A text in the labels' font with no colon and nothing beside it is no label (a sentence of the form).
  const kept = (sectionId: string | null) => (l: { text: string; closed: boolean }) => l.closed || samples(sectionId, l.text).length > 0;
  const fieldOf = (sectionId: string | null) => (l: { text: string }): DraftField => ({ label: l.text, property: l.text, type: guessType(samples(sectionId, l.text)) });

  const drafted: DraftSection[] = sections
    .map((s, i) => {
      const fields = s.labels.filter(kept(s.id)).map(fieldOf(s.id));
      // The first section tells the document itself, unless its elements repeat.
      const kind: DraftSectionKind = s.startsWith || i > 0 ? 'block' : 'document';
      const named = fields.find((f) => samples(s.id, f.label).some(hasLetter)) ?? fields[0];
      return {
        id: s.id,
        title: s.title,
        kind,
        fields: kind === 'document' ? fields.map((f) => (f.type === 'event' ? { ...f, type: 'date' as const } : f)) : fields,
        startsWith: kind === 'block' ? s.startsWith : '',
        tag: kind === 'block' ? tagOf(s.title) : '',
        nameTemplate: kind === 'block' && named ? `{${named.label}}` : '',
        links: [],
      };
    })
    .filter((s) => s.fields.length);
  if (!drafted.length) return null;
  return {
    id: slug(modelName),
    name: modelName,
    signature: titles.filter((t) => t.page === 1).slice(0, 2).map((t) => t.text),
    empty: [],
    documentLink: '',
    header: header.filter(kept(null)).map(fieldOf(null)).map((f) => (f.type === 'event' ? { ...f, type: 'date' as const } : f)),
    sections: drafted,
    layout: 'columns',
  };
}

/** Read text by text (lines or columns): forms with boxes and PDF form fields are read from their positions and fields. */
const textRead = (d: FormDraft) => !d.layout || d.layout === 'columns';

/** The draft as an importable model (the JSON format of the documentation). */
export function draftToRaw(d: FormDraft): Record<string, unknown> {
  // Read text by text, a label not kept stays in the model, offered unchecked:
  // the user sees what else the form holds and takes it or not. In columns it
  // also bounds the values beside it, which otherwise would run into its text.
  const bounds = (f: DraftField) => textRead(d) && f.type === 'skip' && f.template === undefined && !!f.label.trim();
  const used = (f: DraftField) => f.type === 'read' || bounds(f) || (f.type !== 'skip' && !!f.property.trim() && (!f.template || !!f.template.trim()));
  const labelOf = (f: DraftField) => (f.aliases?.length ? [f.label, ...f.aliases] : f.label);
  const field = (f: DraftField, eventName?: string): Record<string, unknown> => {
    if (f.type === 'read') return { label: labelOf(f), offer: false };
    if (f.type === 'skip') return { label: labelOf(f), property: f.property.trim() || propertyOf(f.label), checked: false };
    if (f.type === 'checks') return { ...(f.label ? { label: labelOf(f) } : {}), property: f.property.trim(), checks: true };
    if (f.template !== undefined) return { property: f.property.trim(), value: f.template.trim(), ...(f.type === 'date' || f.type === 'number' || f.type === 'boolean' ? { type: f.type } : {}) };
    return f.type === 'event'
      ? { label: labelOf(f), event: eventName ?? `{${f.label}}` }
      : { label: labelOf(f), property: f.property.trim(), ...(f.type !== 'text' ? { type: f.type } : {}), ...(f.labelIsValue ? { labelIsValue: true } : {}) };
  };
  const docField = (f: DraftField) => ({ ...field(f.type === 'event' ? { ...f, type: 'date' } : f), ...(f.addTo ? { addTo: f.addTo } : {}) });
  const documentFields = [...d.header, ...d.sections.filter((s) => s.kind === 'document').flatMap((s) => s.fields)].filter(used).map(docField);
  return {
    id: d.id,
    name: d.name,
    signature: d.signature.filter((s) => s.trim()),
    empty: d.empty.filter((s) => s.trim()),
    ...(d.ignore?.some((s) => s.trim()) ? { ignore: d.ignore.filter((s) => s.trim()) } : {}),
    ...(d.documentLink.trim() ? { documentLink: d.documentLink.trim() } : {}),
    ...(d.layout ? { layout: d.layout } : {}),
    document: { fields: documentFields },
    sections: d.sections.map((s) => {
      const base = s.fromStart ? { id: s.id, start: true } : { id: s.id, title: s.otherTitles?.length ? [s.title, ...s.otherTitles] : s.title };
      const links = s.links.filter((l) => l.label.trim());
      if (s.kind === 'block') {
        const first = s.nameTemplate.match(/\{([^}|]+)/)?.[1];
        return {
          ...base,
          block: {
            // The opening label with its other wordings ("Président", "Gérant").
            startsWith: s.fields.find((f) => f.label === s.startsWith)?.aliases?.length ? labelOf(s.fields.find((f) => f.label === s.startsWith)!) : s.startsWith,
            element: { tag: s.tag.trim() || null, label: s.nameTemplate.trim() || null },
            fields: s.fields.filter(used).map((f) => field(f, first ? `{${first}}` : undefined)),
            links,
          },
        };
      }
      if (s.kind === 'list') return { ...base, block: { startsWith: '*', element: { tag: s.tag.trim() || null, label: null }, free: true, links } };
      return { ...base, text: true, ...(s.kind === 'note' ? { note: true } : s.kind === 'text' && s.textProperty ? { property: s.textProperty, ...(s.textAddTo ? { addTo: s.textAddTo } : {}) } : {}) };
    }),
  };
}

/** An existing model back in the editor. */
export function draftFromModel(m: FormModel): FormDraft {
  // In columns, a label read and not offered that no name uses only bounds the values: not kept.
  const templates = [
    ...m.documentFields.flatMap((f) => [f.value ?? '', f.event ?? '']),
    ...m.sections.flatMap((s) => (s.block ? [s.block.element.label ?? '', ...s.block.links.map((l) => l.label), ...s.block.fields.flatMap((f) => [f.value ?? '', f.event ?? ''])] : [])),
  ].flatMap(nameFields).map(foldLabel);
  // Nor does a label that opens blocks ("Président", "Gérant"): it is read for that.
  const openers = new Set(m.sections.flatMap((s) => s.block?.startsWith ?? []).map(foldLabel));
  const boundOnly = (f: FormModel['documentFields'][number]) => m.layout === 'columns' && f.offer === false && !f.labels.some((l) => templates.includes(foldLabel(l)) || openers.has(foldLabel(l)));
  const fieldOf = (f: FormModel['documentFields'][number]): DraftField => ({
    label: f.labels[0],
    ...(f.labels.length > 1 ? { aliases: f.labels.slice(1) } : {}),
    property: f.property ?? f.labels[0],
    type: boundOnly(f) || f.unchecked ? 'skip' : f.offer === false ? 'read' : f.checks ? 'checks' : f.event ? 'event' : (f.type ?? 'text'),
    ...(f.value ? { template: f.value } : {}),
    ...(f.labelIsValue ? { labelIsValue: true as const } : {}),
    ...(f.addTo ? { addTo: f.addTo } : {}),
  });
  return {
    id: m.id,
    name: m.name,
    signature: m.signature,
    empty: m.empty,
    ...(m.ignore?.length ? { ignore: m.ignore } : {}),
    documentLink: m.documentLink ?? '',
    header: m.documentFields.map(fieldOf),
    ...(m.layout ? { layout: m.layout } : {}),
    sections: m.sections.map((s) => {
      const b = s.block;
      const kind: DraftSectionKind = b ? (b.free ? 'list' : 'block') : s.textField?.note ? 'note' : 'text';
      return {
        id: s.id,
        title: s.titles[0] ?? '',
        ...(s.fromStart ? { fromStart: true as const } : {}),
        ...(s.titles.length > 1 ? { otherTitles: s.titles.slice(1) } : {}),
        ...(s.textField?.property ? { textProperty: s.textField.property } : {}),
        ...(s.textField?.addTo ? { textAddTo: s.textField.addTo } : {}),
        kind,
        fields: b && !b.free ? b.fields.map(fieldOf) : [],
        startsWith: b && !b.free ? (b.startsWith[0] ?? '') : '',
        tag: b?.element.tag ?? '',
        nameTemplate: b?.element.label ?? '',
        links: b?.links ?? [],
      };
    }),
  };
}

/** Labels of the document missing from the model, added unused: the user sees what the form holds. */
export function withDetected(d: FormDraft, detected: FormDraft): FormDraft {
  const known = (fields: DraftField[], label: string) => fields.some((f) => [f.label, ...(f.aliases ?? [])].some((l) => foldLabel(l) === foldLabel(label)));
  // Document fields come back in the header: those read in a section return to it.
  let header = d.header;
  const placed = d.sections.map((s) => {
    const same = detected.sections.find((o) => [s.title, ...(s.otherTitles ?? [])].some((t) => foldLabel(t) === foldLabel(o.title)));
    if (s.kind !== 'text' || s.textProperty || !same || same.kind !== 'document') return s;
    const mine = header.filter((f) => same.fields.some((o) => known([f], o.label)));
    if (!mine.length) return s;
    header = header.filter((f) => !mine.includes(f));
    return { ...s, kind: 'document' as const, fields: mine };
  });
  d = { ...d, header, sections: placed };
  const allDoc = [...d.header, ...d.sections.flatMap((s) => (s.kind === 'document' ? s.fields : []))];
  return {
    ...d,
    sections: d.sections.map((s) => {
      const same = detected.sections.find((o) => [s.title, ...(s.otherTitles ?? [])].some((t) => foldLabel(t) === foldLabel(o.title)));
      if (!same || (s.kind !== 'block' && s.kind !== 'document')) return s;
      const pool = s.kind === 'document' ? allDoc : s.fields;
      const extra = same.fields.filter((f) => !known(pool, f.label) && !known(d.header, f.label)).map((f) => ({ ...f, type: 'skip' as const }));
      return extra.length ? { ...s, fields: [...s.fields, ...extra] } : s;
    }),
  };
}

/** "(A) Numéro d'immatriculation actuel" > "Numéro d'immatriculation actuel", "Marque (D.1)" > "Marque". */
function propertyOf(label: string): string {
  const short = label.replace(/\([^)]*\)/g, '').replace(/\s*:\s*$/, '').replace(/\s+/g, ' ').trim();
  return short || label;
}

const capitalized = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);

/**
 * A positional form (values in boxes, labels printed under them), or null:
 * filled text in fonts of its own, most of it right above a printed label.
 */
function draftPositional(pages: FormPageInput[], name: string): FormDraft | null {
  const layout = positionalLayout(pages);
  if (!layout.filled.length) return null;
  const bandPhrases = bandsOf(layout.printed);
  const ids = new Set<string>();
  const bands = bandPhrases.map((p) => {
    const title = p.text.split(/\s+\(/)[0].trim();
    let id = slug(title);
    for (let n = 2; ids.has(id); n++) id = `${slug(title)}-${n}`;
    ids.add(id);
    return { page: p.page, y: p.y, id, title };
  });
  const { values, checked } = positionalValues(layout, bands);
  const above = values.filter((v) => v.words.some((w) => w.y > v.label.y + 1)).length;
  if (!values.length || above < values.length / 2) return null;

  const fieldsBySection = new Map<string | null, DraftField[]>();
  const sorted = [...values].sort((a, b) => a.label.page - b.label.page || b.label.y - a.label.y || a.label.x0 - b.label.x0);
  for (const v of sorted) {
    const list = fieldsBySection.get(v.section) ?? [];
    if (list.some((f) => foldLabel(f.label) === foldLabel(v.name))) continue;
    const sample = v.words.map((w) => w.str.trim()).join('');
    const type: DraftFieldType = /^\d{8}$/.test(sample) || findDates(v.words.map((w) => w.str).join(' ')).length ? 'date' : 'text';
    const nth = v.name.match(/#(\d+)$/)?.[1];
    list.push({ label: v.name, property: nth ? `${propertyOf(v.label.text)} ${nth}` : propertyOf(v.label.text), type });
    fieldsBySection.set(v.section, list);
  }
  const checksIn = new Set(checked.map((c) => c.section));
  // Every printed box, crossed or not, as a yes or no of its own, unused.
  const booleans = new Map<string | null, DraftField[]>();
  const bandYs = new Set(bands.map((b) => `${b.page}:${b.y}`));
  const optionPhrases = layout.printed.filter((p) => !bandYs.has(`${p.page}:${p.y}`));
  for (const box of layout.boxes) {
    const near = optionPhrases.filter((p) => p.page === box.page && Math.abs(p.y - box.y) <= Math.max(p.size, box.size) * 0.6 && !/:\s*$/.test(p.text));
    const option = near.reduce<typeof near[number] | null>((a, p) => {
      const d = Math.max(0, p.x0 - box.x1, box.x0 - p.x1);
      return d < 40 && (!a || d < Math.max(0, a.x0 - box.x1, box.x0 - a.x1)) ? p : a;
    }, null);
    if (!option) continue;
    let section: string | null = null;
    for (const b of bands) if (b.page < box.page || (b.page === box.page && b.y > box.y)) section = b.id;
    const list = booleans.get(section) ?? [];
    if (!list.some((f) => foldLabel(f.label) === foldLabel(option.text))) list.push({ label: option.text, property: option.text, type: 'skip' });
    booleans.set(section, list);
  }
  const checksField = (): DraftField => ({ label: 'Cases cochées', property: 'Cases cochées', type: 'checks' });

  // A band left empty in this copy takes the fields of a band with the same labels.
  const known = [...fieldsBySection.values()].flat();
  const printedIn = (id: string) => layout.printed.filter((p) => {
    let at: string | null = null;
    for (const b of bands) if (b.page < p.page || (b.page === p.page && b.y > p.y)) at = b.id;
    return at === id;
  });

  const sections: DraftSection[] = bands.map((b, i) => {
    let fields = fieldsBySection.get(b.id) ?? [];
    // Labels this band prints and another band filled in this copy: same field here.
    const texts = new Set(printedIn(b.id).map((p) => foldLabel(p.text)));
    const twins = known.filter((f, j) => texts.has(foldLabel(f.label)) && known.findIndex((o) => foldLabel(o.label) === foldLabel(f.label)) === j);
    fields = [...twins.filter((f) => !fields.some((o) => foldLabel(o.label) === foldLabel(f.label))).map((f) => ({ ...f })), ...fields];
    if (checksIn.has(b.id)) fields = [...fields, checksField()];
    fields = [...fields, ...(booleans.get(b.id) ?? [])];
    // Day, month and year in three boxes: one date, the parts read only.
    const part = (l: string) => fields.find((f) => foldLabel(f.label) === l);
    if (part('jour') && part('mois') && part('annee')) {
      fields = fields.map((f) => (['jour', 'mois', 'annee'].includes(foldLabel(f.label)) ? { ...f, type: 'read' as const } : f));
      fields.push({ label: 'Date', property: 'Date', type: 'date', template: `{${part('jour')!.label}}/{${part('mois')!.label}}/{${part('annee')!.label}}` });
    }
    const named = fields.find((f) => f.type === 'text');
    // The first band with nothing filled under it is the form's title: the document.
    const kind: DraftSectionKind = i === 0 && !fieldsBySection.get(b.id)?.length ? 'document' : fields.length ? 'block' : 'text';
    return {
      id: b.id,
      title: b.title,
      kind: i === 0 ? 'document' : kind,
      fields,
      startsWith: '',
      tag: kind === 'block' ? capitalized(tagOf(b.title)) : '',
      nameTemplate: named ? `{${named.label}}` : '',
      links: [],
    };
  });
  const header = [...(fieldsBySection.get(null) ?? []), ...(checksIn.has(null) ? [checksField()] : []), ...(booleans.get(null) ?? [])];
  const formName = name || capitalized(bands[0]?.title ?? '') || 'Formulaire';
  return {
    id: slug(formName),
    name: formName,
    signature: bands.slice(0, 2).map((b) => b.title),
    empty: [],
    documentLink: '',
    header,
    sections,
    layout: 'positional',
  };
}

/**
 * A form with PDF fields, or null when it has none filled. Fields are
 * named by the form; the printed label beside each one names the property.
 * Fields left empty in this copy are listed unused, to be turned on.
 */
function draftFields(pages: FormPageInput[], name: string): FormDraft | null {
  const layout = fieldsLayout(pages);
  if (!layout.widgets.some(isFilled)) return null;
  const groups = choiceGroups(layout.widgets);
  const titleOf = (i: number) => (i < 0 ? null : layout.headings[i].title);
  const ids = new Map<number, string>();
  const taken = new Set<string>();
  layout.headings.forEach((h, i) => {
    let id = slug(h.title);
    for (let n = 2; taken.has(id); n++) id = `${slug(h.title)}-${n}`;
    taken.add(id);
    ids.set(i, id);
  });

  const bySection = new Map<number, DraftField[]>();
  const filledText = new Map<number, number>();
  const named = new Map<number, string>();
  const seen = new Set<string>();
  const add = (i: number, f: DraftField) => bySection.set(i, [...(bySection.get(i) ?? []), f]);
  const checksOf = new Map<number, string[]>();
  for (const w of layout.widgets) {
    if (seen.has(w.name)) continue;
    const i = widgetSection(w, layout.headings);
    if (w.kind === 'check' && !groups.has(w.name)) {
      checksOf.set(i, [...(checksOf.get(i) ?? []), w.name]);
      seen.add(w.name);
      // Also offered as a yes or no of its own, unused: checked or not, both answer.
      const option = widgetOption(w, layout.phrases);
      if (option) add(i, { label: w.name, property: option.text.replace(/\s*:\s*$/, ''), type: 'skip' });
      continue;
    }
    // A choice: its value is the option checked, wherever the group's boxes are.
    if (w.kind === 'check') {
      const boxes = layout.widgets.filter((o) => o.name === w.name);
      const on = boxes.find(isFilled);
      // Named by the question printed before its first box, when there is one.
      const first = boxes.reduce((a, b) => (b.page < a.page || (b.page === a.page && (b.y0 > a.y0 + 2 || (Math.abs(b.y0 - a.y0) <= 2 && b.x0 < a.x0))) ? b : a));
      const before = widgetLabel(first, layout.phrases);
      const option = widgetOption(first, layout.phrases);
      const question = before && before.phrase !== option && before.phrase.x1 <= first.x0 ? before.text : '';
      seen.add(w.name);
      add(i, { label: w.name, property: question || fieldName(w.name), type: on ? 'text' : 'skip' });
      continue;
    }
    seen.add(w.name);
    const filled = isFilled(w);
    const label = widgetLabel(w, layout.phrases, layout.widgets)?.text ?? fieldName(w.name);
    const type: DraftFieldType = !filled ? 'skip' : findDates(w.value).length && /^\s*\d/.test(w.value) ? 'date' : 'text';
    add(i, { label: w.name, property: label || fieldName(w.name), type });
    if (filled) {
      filledText.set(i, (filledText.get(i) ?? 0) + 1);
      if (!named.has(i) && hasLetter(w.value) && !/@|\d{2}/.test(w.value)) named.set(i, w.name);
    }
  }
  // An address split around a printed "@": one composed field.
  for (const fields of bySection.values()) {
    const texts = layout.widgets.filter((w) => w.kind === 'text' && isFilled(w) && fields.some((f) => f.label === w.name));
    for (const a of texts) {
      const b = texts.find((o) => o !== a && o.page === a.page && Math.abs(o.y0 - a.y0) < 3 && o.x0 > a.x1 && layout.phrases.some((p) => p.text === '@' && p.page === a.page && p.x0 >= a.x1 - 2 && p.x1 <= o.x0 + 2 && p.y >= a.y0 - 3 && p.y <= a.y1));
      if (!b) continue;
      for (const f of fields) if (f.label === a.name || f.label === b.name) f.type = 'read';
      fields.push({ label: '', property: 'Courriel', type: 'text', template: `{${a.name}}@{${b.name}}` });
    }
  }
  for (const [i, names] of checksOf) add(i, { label: names[0], aliases: names.slice(1), property: 'Cases cochées', type: 'checks' });

  const sections: DraftSection[] = layout.headings.map((h, i) => {
    const fields = bySection.get(i) ?? [];
    const kind: DraftSectionKind = (filledText.get(i) ?? 0) >= 3 ? 'block' : 'document';
    return {
      id: ids.get(i)!,
      title: h.title,
      kind,
      fields,
      startsWith: '',
      tag: kind === 'block' ? tagOf(h.title) : '',
      nameTemplate: named.has(i) ? `{${named.get(i)}}` : '',
      links: [],
    };
  });
  // Titles of the first page, larger than the rest: what tells the form.
  const titles = bandsOf(layout.phrases.filter((p) => p.page === 1)).map((p) => p.text);
  const formName = name || capitalized(titles[0] ?? '') || titleOf(0) || 'Formulaire';
  return {
    id: slug(formName),
    name: formName,
    signature: (titles.length ? titles : layout.headings.map((h) => h.title)).slice(0, 2),
    empty: [],
    documentLink: '',
    header: bySection.get(-1) ?? [],
    sections,
    layout: 'fields',
  };
}

// ─── Lines of the page qualified in the editor ───────────────

export type LineAction = 'label' | 'title' | 'opensBlock' | 'signature' | 'ignore';

/** A line of the document the model does not read, as the editor shows it. */
export interface LineTarget {
  text: string;
  /** Section the line lies in; null before the first title. */
  sectionId: string | null;
  /** Page of the line: only a text of the first page signs a model. */
  page?: number;
  /** The label, when the reader told it from the value beside it. */
  label?: string;
}

/** "Label : value" > "Label"; a label alone stays whole. */
export function labelOfLine(text: string): string {
  const m = /^(.+?)\s*:(?:\s|$)/.exec(text.trim());
  return (m ? m[1] : text).replace(/\s*:\s*$/, '').trim();
}

/** What "ignore" keeps of a line: up to its first digit, so that a date or a number changing from one document to the next does not matter. */
export function ignoredStart(text: string): string {
  const t = text.trim();
  const head = t.split(/\d/)[0].trim();
  return hasLetter(head) ? head : t;
}

/** Whether a label may open blocks: forms read line by line or in columns (the others give one block per section). */
const repeats = (d: FormDraft) => !d.layout || d.layout === 'columns';

/** Actions offered for a line: opening a block needs a section of fields. */
export function lineActions(target: LineTarget, draft: FormDraft): LineAction[] {
  const section = draft.sections.find((s) => s.id === target.sectionId);
  const opens = repeats(draft) && section && (section.kind === 'block' || section.kind === 'document');
  return [
    'label',
    ...(opens ? (['opensBlock'] as const) : []),
    'title',
    ...(target.page === 1 ? (['signature'] as const) : []),
    'ignore',
  ];
}

/**
 * The draft as a model the document can be read with while it is edited,
 * even before it has a name or a text of the first page: what it reads
 * shows on the page from the start. Saving still needs both.
 */
export function readableModel(d: FormDraft): FormModel | null {
  const raw = draftToRaw(d);
  const name = (raw.name as string).trim() || '-';
  const signature = (raw.signature as string[]).length ? raw.signature : [name];
  return normalizeFormModel({ ...raw, name, signature }).model;
}

/**
 * The draft with a line of the page qualified. A label goes to the fields
 * of its section (the header before the first title), or turns on a field
 * already listed unused; a title makes a section; a label opening a block
 * makes its section one of blocks; an ignored line is no longer reported.
 */
export function applyLineAction(draft: FormDraft, target: LineTarget, action: LineAction): FormDraft {
  const next = qualifyLine(draft, target, action);
  if (next === draft) return draft;
  const text = action === 'signature' ? target.text.trim()
    : action === 'ignore' ? ignoredStart(target.text)
      : action === 'title' ? target.text.trim().replace(/\s*:\s*$/, '')
        : target.label ?? labelOfLine(target.text);
  const kind: PageText['kind'] = action === 'opensBlock' ? 'label' : action;
  const known = (draft.fromPage ?? []).some((p) => p.kind === kind && foldLabel(p.text) === foldLabel(text));
  return known ? next : { ...next, fromPage: [...(draft.fromPage ?? []), { kind, text }] };
}

/** A text of the document copied into the model by a click: a name or an address may have been clicked by mistake. */
export interface PageText {
  kind: 'signature' | 'ignore' | 'empty' | 'title' | 'label';
  text: string;
}

/**
 * The draft with the texts a draft made from the document copied from it
 * (`detected`: first page texts, empty values, titles, labels) marked for
 * review, but those already in `known` (the model being changed, reviewed
 * when it was saved).
 */
export function withDocumentTexts(draft: FormDraft, detected: FormDraft, known?: FormDraft): FormDraft {
  const textsOf = (d: FormDraft): PageText[] => [
    ...d.signature.map((text) => ({ kind: 'signature' as const, text })),
    ...d.empty.map((text) => ({ kind: 'empty' as const, text })),
    ...d.sections.filter((s) => s.title).map((s) => ({ kind: 'title' as const, text: s.title })),
    ...[...d.header, ...d.sections.flatMap((s) => s.fields)].filter((f) => f.template === undefined && f.label.trim()).map((f) => ({ kind: 'label' as const, text: f.label })),
  ];
  const old = known ? textsOf(known) : [];
  const mine = draft.fromPage ?? [];
  const added = textsOf(detected).filter((p, i, all) =>
    ![...old, ...mine, ...all.slice(0, i)].some((o) => o.kind === p.kind && sameText(o.text, p.text)));
  return added.length ? { ...draft, fromPage: [...mine, ...added] } : draft;
}

const sameText = (a: string, b: string) => foldLabel(a) === foldLabel(b);

/** Texts taken from the document still in what the model would export. */
export function pageTexts(d: FormDraft): PageText[] {
  // In columns, the labels not kept are exported too (they bound the values).
  // Read text by text, the labels not kept are exported too (offered unchecked).
  const used = (f: DraftField) => f.type !== 'skip' || textRead(d);
  return (d.fromPage ?? []).filter((p) => {
    if (p.kind === 'signature') return d.signature.some((s) => sameText(s, p.text));
    if (p.kind === 'ignore') return (d.ignore ?? []).some((s) => sameText(s, p.text));
    if (p.kind === 'empty') return d.empty.some((s) => sameText(s, p.text));
    if (p.kind === 'title') return d.sections.some((s) => sameText(s.title, p.text));
    // Only the fields the model exports: those of a section giving nothing stay in the editor.
    const exported = [...d.header, ...d.sections.filter((s) => s.kind === 'block' || s.kind === 'document').flatMap((s) => s.fields)];
    return exported.some((f) => used(f) && (sameText(f.label, p.text) || sameText(f.property, p.text)));
  });
}

/** The draft without a text taken from the document: the entry, field or section it made. */
export function withoutPageText(d: FormDraft, p: PageText): FormDraft {
  const fromPage = (d.fromPage ?? []).filter((o) => o !== p);
  if (p.kind === 'signature') return { ...d, fromPage, signature: d.signature.filter((s) => !sameText(s, p.text)) };
  if (p.kind === 'ignore') return { ...d, fromPage, ignore: (d.ignore ?? []).filter((s) => !sameText(s, p.text)) };
  if (p.kind === 'empty') return { ...d, fromPage, empty: d.empty.filter((s) => !sameText(s, p.text)) };
  if (p.kind === 'title') return { ...d, fromPage, sections: d.sections.filter((s) => !sameText(s.title, p.text)) };
  const keep = (f: DraftField) => !sameText(f.label, p.text) && !sameText(f.property, p.text);
  return {
    ...d,
    fromPage,
    header: d.header.filter(keep),
    sections: d.sections.map((s) => {
      const fields = s.fields.filter(keep);
      return fields.length === s.fields.length ? s : { ...s, fields, startsWith: fields.some((f) => f.label === s.startsWith) ? s.startsWith : '' };
    }),
  };
}

function qualifyLine(draft: FormDraft, target: LineTarget, action: LineAction): FormDraft {
  if (action === 'signature') {
    const text = target.text.trim();
    return draft.signature.some((s) => foldLabel(s) === foldLabel(text)) ? draft : { ...draft, signature: [...draft.signature, text] };
  }
  if (action === 'ignore') {
    const start = ignoredStart(target.text);
    const ignore = draft.ignore ?? [];
    return ignore.some((s) => foldLabel(s) === foldLabel(start)) ? draft : { ...draft, ignore: [...ignore, start] };
  }
  if (action === 'title') {
    const title = target.text.trim().replace(/\s*:\s*$/, '');
    if (draft.sections.some((s) => [s.title, ...(s.otherTitles ?? [])].some((t) => foldLabel(t) === foldLabel(title)))) return draft;
    let id = slug(title);
    for (let n = 2; draft.sections.some((s) => s.id === id); n++) id = `${slug(title)}-${n}`;
    const at = draft.sections.findIndex((s) => s.id === target.sectionId) + 1;
    const section: DraftSection = { id, title, kind: 'document', fields: [], startsWith: '', tag: '', nameTemplate: '', links: [] };
    return { ...draft, sections: [...draft.sections.slice(0, at), section, ...draft.sections.slice(at)] };
  }
  const label = target.label ?? labelOfLine(target.text);
  const withField = (fields: DraftField[]): DraftField[] => {
    const i = fields.findIndex((f) => [f.label, ...(f.aliases ?? [])].some((l) => foldLabel(l) === foldLabel(label)));
    if (i < 0) return [...fields, { label, property: label, type: 'text' }];
    return fields[i].type === 'skip' ? fields.map((f, j) => (j === i ? { ...f, type: 'text' as const } : f)) : fields;
  };
  const section = draft.sections.find((s) => s.id === target.sectionId);
  if (!section || section.kind === 'text' || section.kind === 'note' || section.kind === 'list') {
    // Outside the sections of fields: a field of the document.
    if (action !== 'label') return draft;
    return { ...draft, header: withField(draft.header) };
  }
  const fields = withField(section.fields);
  const changed: DraftSection = action === 'opensBlock'
    ? {
        ...section,
        kind: 'block',
        fields,
        startsWith: fields.find((f) => [f.label, ...(f.aliases ?? [])].some((l) => foldLabel(l) === foldLabel(label)))!.label,
        tag: section.tag || tagOf(section.title),
        nameTemplate: section.nameTemplate || `{${label}}`,
      }
    : { ...section, fields };
  return { ...draft, sections: draft.sections.map((s) => (s === section ? changed : s)) };
}

// ─── Texts of the page the model already reads ───────────────

/**
 * What can be said of a text the model reads: a title that is none, a
 * label that starts (or does not start) a new element, a field that names
 * the element or is not kept, a value that means nothing was filled.
 */
export type ReadAction = 'notTitle' | 'opens' | 'notOpens' | 'name' | 'addName' | 'skip' | 'empty';
export type MarkAction = LineAction | ReadAction;

const labelsOf = (f: DraftField) => [f.label, ...(f.aliases ?? [])];
const sameField = (f: DraftField, label: string) => labelsOf(f).some((l) => foldLabel(l) === foldLabel(label));

/** The field of the draft a label or a value of the page belongs to, with where it is kept. */
function fieldOfMark(draft: FormDraft, mark: FormMark): { field: DraftField; section: DraftSection | null } | null {
  if (!mark.label) return null;
  const section = draft.sections.find((s) => s.id === mark.sectionId) ?? null;
  const own = section?.fields.find((f) => f.type !== 'skip' && sameField(f, mark.label!));
  if (own) return { field: own, section };
  // A field of the document is read in any section without fields of its own.
  const doc = [...draft.header.map((f) => ({ field: f, section: null as DraftSection | null })), ...draft.sections.filter((s) => s.kind === 'document').flatMap((s) => s.fields.map((f) => ({ field: f, section: s })))];
  return doc.find((d) => d.field.type !== 'skip' && sameField(d.field, mark.label!)) ?? null;
}

/** Fields the name of a section's element is made of, in order. */
export function nameFields(template: string): string[] {
  return [...template.matchAll(/\{([^}|]+)/g)].map((m) => m[1].trim());
}

/** Actions offered for a text of the page, whatever the model makes of it. */
export function markActions(mark: FormMark, draft: FormDraft): MarkAction[] {
  if (mark.role === 'unread') return lineActions(mark, draft);
  if (mark.role === 'title') return ['notTitle'];
  const found = fieldOfMark(draft, mark);
  // A label the model does not know, told by its font: taken as a field.
  if (!found) return mark.role === 'label' ? ['label', ...(repeats(draft) && mark.sectionId ? (['opensBlock'] as const) : [])] : ['title'];
  const { field, section } = found;
  const inBlocks = section?.kind === 'block';
  const out: MarkAction[] = [];
  if (mark.role === 'label' && section && repeats(draft)) out.push(inBlocks && sameField(field, section.startsWith) ? 'notOpens' : 'opens');
  if (inBlocks && field.type !== 'checks') {
    const used = nameFields(section.nameTemplate);
    if (!used.some((u) => sameField(field, u))) out.push('name', ...(used.length ? (['addName'] as const) : []));
  }
  // A title read as the end of the value above it.
  if (mark.role === 'value') out.push('empty', 'title');
  out.push('skip');
  return out;
}

/**
 * The draft with a text of the page qualified. `own` is the text of the
 * mark itself (a value on a line shared with its label), for a value read
 * as empty.
 */
export function applyMarkAction(draft: FormDraft, mark: FormMark, action: MarkAction, own?: string): FormDraft {
  if (mark.role === 'unread' || action === 'label' || action === 'opensBlock' || action === 'title' || action === 'signature' || action === 'ignore') {
    // A value taken as a title: its own text, not the label beside it.
    return applyLineAction(draft, mark.role === 'value' && own ? { ...mark, text: own, label: undefined } : mark, action as LineAction);
  }
  if (action === 'notTitle') {
    const gone = draft.sections.find((s) => s.id === mark.sectionId);
    if (!gone) return draft;
    const drop = (f: DraftField): DraftField => (f.addTo === gone.id ? { ...f, addTo: undefined } : f);
    return {
      ...draft,
      fromPage: (draft.fromPage ?? []).filter((p) => !(p.kind === 'title' && sameText(p.text, gone.title))),
      header: draft.header.map(drop),
      sections: draft.sections.filter((s) => s !== gone).map((s) => ({ ...s, fields: s.fields.map(drop), links: s.links.filter((l) => l.to !== gone.id), ...(s.textAddTo === gone.id ? { textAddTo: undefined } : {}) })),
    };
  }
  if (action === 'empty') {
    const text = (own ?? mark.text).replace(/\s+/g, ' ').trim();
    if (!text || draft.empty.some((e) => sameText(e, text))) return draft;
    return { ...draft, empty: [...draft.empty, text], fromPage: [...(draft.fromPage ?? []), { kind: 'empty', text }] };
  }
  const found = fieldOfMark(draft, mark);
  if (!found) return draft;
  const { field, section } = found;
  const inSection = (change: (s: DraftSection) => DraftSection): FormDraft => (section ? { ...draft, sections: draft.sections.map((s) => (s === section ? change(s) : s)) } : draft);
  if (action === 'skip') {
    const off = (fields: DraftField[]) => fields.map((f) => (f === field ? { ...f, type: 'skip' as const } : f));
    return section ? inSection((s) => ({ ...s, fields: off(s.fields) })) : { ...draft, header: off(draft.header) };
  }
  if (action === 'opens') {
    return inSection((s) => ({ ...s, kind: 'block', startsWith: field.label, tag: s.tag || tagOf(s.title), nameTemplate: s.nameTemplate || `{${field.label}}` }));
  }
  if (action === 'notOpens') {
    // Read line by line, blocks need a label to open them: the fields go back to the document.
    return inSection((s) => ({ ...s, startsWith: '', ...(draft.layout ? {} : { kind: 'document' as const }) }));
  }
  if (action === 'name') return inSection((s) => ({ ...s, nameTemplate: `{${field.label}}` }));
  if (action === 'addName') return inSection((s) => ({ ...s, nameTemplate: `${s.nameTemplate} {${field.label}}`.trim() }));
  return draft;
}

// ─── A model built from examples ─────────────────────────────
//
// A new model starts with nothing kept. What the first reading of the
// document understood (`detected`: its sections, their labels, where an
// element starts) stays known, to answer the user's gestures: a text
// designated as an element or as a property turns on its field, and what
// the model then reads elsewhere in the document shows at once.

/** The draft with nothing kept: every field off, every section giving nothing. */
export function blankDraft(d: FormDraft): FormDraft {
  const off = (fields: DraftField[]) => fields.filter((f) => f.template === undefined).map((f) => ({ ...f, type: 'skip' as const }));
  return {
    ...d,
    documentLink: '',
    header: off(d.header),
    sections: d.sections.map((s) => ({ ...s, kind: 'text' as const, fields: off(s.fields), startsWith: '', tag: '', nameTemplate: '', links: [] })),
  };
}

/** Id of the section made for what comes before the first title. */
export const START_SECTION = 'debut';

/** The section a text lies in: before the first title, the one that opens with the document, when the draft has it. */
function sectionOfMark(draft: FormDraft, mark: FormMark): DraftSection | null {
  return draft.sections.find((s) => s.id === mark.sectionId) ?? (mark.sectionId === null ? (draft.sections.find((s) => s.fromStart) ?? null) : null);
}

/**
 * The draft with a section that opens with the document, for an element
 * described before the first title (or in a document without titles). The
 * fields not kept before the first title become its own.
 */
function withStartSection(draft: FormDraft): FormDraft {
  if (draft.sections.some((s) => s.fromStart)) return draft;
  let id = START_SECTION;
  for (let n = 2; draft.sections.some((s) => s.id === id); n++) id = `${START_SECTION}-${n}`;
  const start: DraftSection = { id, title: '', fromStart: true, kind: 'text', fields: draft.header.filter((f) => f.type === 'skip'), startsWith: '', tag: '', nameTemplate: '', links: [] };
  return { ...draft, header: draft.header.filter((f) => f.type !== 'skip'), sections: [start, ...draft.sections] };
}

/** What a text the model does not keep yet can become: an element named by it, a part of that name, a property. */
export type ExampleAction = 'element' | 'addName' | 'property';

/** The field of the draft, kept or not, of a label or a value. */
function anyField(draft: FormDraft, mark: FormMark): { field: DraftField; section: DraftSection | null } | null {
  if (!mark.label) return null;
  const section = sectionOfMark(draft, mark);
  const own = section?.fields.find((f) => sameField(f, mark.label!));
  if (own) return { field: own, section };
  const head = draft.header.find((f) => sameField(f, mark.label!));
  return head ? { field: head, section: null } : null;
}

/**
 * Gestures offered for a text the first reading understood (`mark`, from the
 * reading of `detected`) and the draft does not keep. None when the draft
 * already keeps it: `markActions` then applies.
 */
export function exampleActions(mark: FormMark, draft: FormDraft): ExampleAction[] {
  if (mark.role === 'title') return [];
  let section: DraftSection | null;
  if (mark.role === 'unread') {
    // A text nothing read: a label by its look, or a value by the label left of it.
    if (!(mark.answers ?? mark.label)) return [];
    section = sectionOfMark(draft, mark);
  } else {
    const found = anyField(draft, mark);
    if (!found || found.field.type !== 'skip') return [];
    section = found.section;
  }
  // Before the first title: an element there makes a section of the start of the document.
  if (!section) return ['element', 'property'];
  if (section.kind === 'list' || section.kind === 'note') return [];
  return [section.kind === 'block' && section.nameTemplate ? 'addName' : 'element', 'property'];
}

/** The draft with a text designated as an example; the type of its field and where an element starts come from `detected`. */
export function applyExample(draft: FormDraft, detected: FormDraft, mark: FormMark, action: ExampleAction): FormDraft {
  if (action !== 'property' && !sectionOfMark(draft, mark) && mark.sectionId === null) return applyExample(withStartSection(draft), detected, mark, action);
  if (mark.role === 'unread') {
    // The label deduced from the page becomes a field of the section, then the example applies to it.
    const label = mark.answers ?? mark.label;
    if (!label) return draft;
    const known: FormMark = { ...mark, role: 'value', label };
    if (anyField(draft, known)) return applyExample(draft, detected, known, action);
    const added: DraftField = { label, property: label, type: 'skip' };
    const into = sectionOfMark(draft, mark);
    const withField: FormDraft = {
      ...draft,
      fromPage: [...(draft.fromPage ?? []), { kind: 'label', text: label }],
      header: into ? draft.header : [...draft.header, added],
      sections: draft.sections.map((s) => (s === into ? { ...s, fields: [...s.fields, added] } : s)),
    };
    return applyExample(withField, detected, known, action);
  }
  const found = anyField(draft, mark);
  if (!found) return draft;
  const { field, section } = found;
  const known = anyField(detected, mark);
  const guessed = known && known.field.type !== 'skip' ? known.field.type : 'text';
  const inBlocks = action !== 'property' || section?.kind === 'block';
  // A period makes an event of an element; of the document, a date.
  const type: DraftFieldType = guessed === 'event' && !inBlocks ? 'date' : guessed;
  const on = (fields: DraftField[]) => fields.map((f) => (f === field ? { ...f, type } : f));
  if (!section) return { ...draft, header: on(draft.header) };
  const change = (s: DraftSection): DraftSection => {
    const fields = on(s.fields);
    if (action === 'property') return { ...s, fields, kind: s.kind === 'text' ? 'document' : s.kind };
    const first = detected.sections.find((o) => o.id === s.id);
    const title = s.title;
    // Read line by line, an element needs a label to start at: the first of the section.
    const startsWith = s.startsWith || (first?.kind === 'block' ? first.startsWith : '') || (draft.layout ? '' : (fields[0]?.label ?? ''));
    return {
      ...s,
      fields: fields.map((f) => (f.type === 'date' && guessedOf(detected, s.id, f) === 'event' ? { ...f, type: 'event' as const } : f)),
      kind: 'block',
      startsWith,
      tag: s.tag || tagOf(title),
      nameTemplate: `${s.kind === 'block' ? s.nameTemplate : ''} {${field.label}}`.trim(),
    };
  };
  return { ...draft, sections: draft.sections.map((s) => (s === section ? change(s) : s)) };
}

/** Type the first reading gave a field of a section. */
function guessedOf(detected: FormDraft, sectionId: string, f: DraftField): DraftFieldType | undefined {
  return detected.sections.find((s) => s.id === sectionId)?.fields.find((o) => sameField(o, f.label))?.type;
}

// ─── A model from the highlights of a document ───────────────
//
// The user reads the document as usual: a name becomes an element, an
// address a property of it. Those highlights say what matters in this
// kind of document. Each one is traced back to the label its text answers,
// and the model keeps that label with the tag, the property name and the
// type the user chose. Nothing is asked again.

/** A highlight of the document, as far as a model is concerned. */
export interface ModelHighlight {
  page: number;
  start: number;
  end: number;
  kind: 'element' | 'property' | 'event';
  /** Element: its first tag. */
  tag?: string;
  /** Property: its name and its type. */
  property?: string;
  type?: 'text' | 'date' | 'number' | 'boolean';
  /** The element of the graph it names (element) or belongs to (property, event). */
  target?: string;
}

/**
 * The model the highlights of a document describe. `marks` are the texts
 * that can be traced to a label: those the first reading understood
 * (`detected`), and the unread ones the page gives a label to. `unplaced`
 * counts the highlights no label was found for.
 */
export function draftFromHighlights(detected: FormDraft, marks: FormMark[], highlights: ModelHighlight[]): { draft: FormDraft; placed: number; unplaced: number } {
  let draft = blankDraft(detected);
  let placed = 0;
  let unplaced = 0;
  /** Section whose elements each element of the graph was highlighted as. */
  const sectionOfTarget = new Map<string, string>();
  /** The texts a highlight covers, one per label, in the order of the page text. */
  const under = (h: ModelHighlight): FormMark[] => {
    const hits = marks.filter((m) => m.page === h.page && m.start < h.end && h.start < m.end && (m.role === 'unread' ? !!(m.answers ?? m.label) : m.role !== 'title' && !!m.label));
    // A value rather than the label beside it, when the highlight holds both.
    const values = hits.filter((m) => m.role === 'value' || (m.role === 'unread' && m.answers));
    const seen = new Set<string>();
    return (values.length ? values : hits).sort((a, b) => a.start - b.start).filter((m) => {
      const key = `${m.sectionId}|${foldLabel(m.role === 'unread' ? (m.answers ?? m.label)! : m.label!)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const labelOf = (m: FormMark) => (m.role === 'unread' ? (m.answers ?? m.label)! : m.label!);
  const fieldAt = (d: FormDraft, m: FormMark) => anyField(d, { ...m, role: 'value', label: labelOf(m) });
  const patchField = (d: FormDraft, m: FormMark, patch: Partial<DraftField>): FormDraft => {
    const found = fieldAt(d, m);
    if (!found) return d;
    const on = (fields: DraftField[]) => fields.map((f) => (f === found.field ? { ...f, ...patch } : f));
    return found.section ? { ...d, sections: d.sections.map((s) => (s === found.section ? { ...s, fields: on(s.fields) } : s)) } : { ...d, header: on(d.header) };
  };
  // Elements first: a property is the element's when its section gives elements.
  const ordered = [...highlights].sort((a, b) => Number(a.kind !== 'element') - Number(b.kind !== 'element') || a.page - b.page || a.start - b.start);
  for (const h of ordered) {
    const hits = under(h);
    if (!hits.length) {
      unplaced++;
      continue;
    }
    placed++;
    for (const m of hits) {
      const actions = exampleActions(m, draft);
      if (h.kind === 'element') {
        const action = actions.find((a) => a === 'element' || a === 'addName');
        const known = fieldAt(draft, m)?.section;
        if (h.target && known?.kind === 'block') sectionOfTarget.set(h.target, known.id);
        // A second element of the same section tells nothing more; its tag does not replace the first.
        if (!action) continue;
        const named = action === 'addName';
        draft = applyExample(draft, detected, m, action);
        const section = fieldAt(draft, m)?.section;
        if (section && h.target) sectionOfTarget.set(h.target, section.id);
        if (section && h.tag && !named) draft = { ...draft, sections: draft.sections.map((s) => (s === section ? { ...s, tag: h.tag! } : s)) };
        continue;
      }
      if (actions.includes('property')) draft = applyExample(draft, detected, m, 'property');
      const found = fieldAt(draft, m);
      if (!found || found.field.type === 'skip') continue;
      const inBlocks = found.section?.kind === 'block';
      // A period is an event of an element; of the document, a date.
      const type: DraftFieldType = h.kind === 'event' ? (inBlocks ? 'event' : 'date') : found.field.type === 'event' && h.type === 'date' ? 'event' : (h.type ?? found.field.type);
      // Written outside the section of its element (a number on the title page): the value is sent to it.
      const home = h.target ? sectionOfTarget.get(h.target) : undefined;
      const elsewhere = home && !inBlocks && found.section?.id !== home ? { addTo: home } : {};
      draft = patchField(draft, m, { type, ...(h.kind === 'property' && h.property ? { property: h.property } : {}), ...elsewhere });
    }
  }
  return { draft, placed, unplaced };
}
