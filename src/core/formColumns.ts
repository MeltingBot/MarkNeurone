// ─── Forms in columns ────────────────────────────────────────
//
// Forms printed from a web page or laid out as a table: each label on the
// left of its value, on one or two lines, with several label and value
// pairs side by side on a row; or a table whose column headings are labels,
// the values under them. Fonts tell nothing here (a label may be written in
// the values' font): the labels of the model do. One block per section, as
// for positional forms, unless the section names the label that opens a
// block: each of its occurrences then starts a new one.

import { BULLET, foldLabel, type FormField, type FormModel } from './formModel.ts';
import { reported, type FormBlock, type FormMark, type FormPageInput, type FormReading, type FormValue, type UnreadLine } from './formReader.ts';
import { pageWords, phrasesOf, wordRuns, wordsAnchor, type Phrase, type Word } from './formPositional.ts';

const BAND = 0.1;
const PAGE_NUMBER = /^(page\s*)?\d+\s*((\/|sur)\s*\d+)?$/i;
/** Two lines of one label at most this far apart, in font sizes. */
export const LABEL_LINES = 1.6;
/** A value this far above the first line of its label or below its last, in font sizes. */
const ROW = 0.8;
/** Same left edge, in PDF units. */
export const ALIGNED = 3;

interface Label {
  /** Null for a label that only opens a block. */
  field: FormField | null;
  /** Starts a new block of its section. */
  opens: boolean;
  /** As printed, its lines joined, without the colon. */
  text: string;
  phrases: Phrase[];
  page: number;
  x0: number;
  x1: number;
  /** Baselines of its first and last lines. */
  top: number;
  bottom: number;
  size: number;
}

const byReading = (a: Phrase, b: Phrase) => a.page - b.page || b.y - a.y || a.x0 - b.x0;
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0;

/** A run of the words of a phrase, as a phrase of its own. */
function partOf(p: Phrase, words: Word[]): Phrase {
  return {
    page: p.page,
    text: words.map((w) => w.str.trim()).join(' '),
    words,
    x0: Math.min(...words.map((w) => w.x0)),
    x1: Math.max(...words.map((w) => w.x1)),
    y: p.y,
    size: p.size,
  };
}

/** "Label : value" in one phrase: split after the word ending with the colon. */
function atColon(p: Phrase): Phrase[] {
  const k = p.words.findIndex((w, i) => i < p.words.length - 1 && /:\s*$/.test(w.str));
  if (k < 0) return [p];
  return [partOf(p, p.words.slice(0, k + 1)), ...atColon(partOf(p, p.words.slice(k + 1)))];
}

/**
 * A label and its value written one right after the other, told apart by
 * their fonts only ("Number 1234", the number in bold): split where the
 * font changes. Only when it changes once: a word in bold within a
 * sentence does not cut it in three.
 */
function atFont(p: Phrase): Phrase[] {
  const k = p.words.findIndex((w, i) => i > 0 && w.font !== p.words[i - 1].font);
  if (k < 0 || !p.words[0].font || !p.words[k].font) return [p];
  if (p.words.slice(k).some((w) => w.font !== p.words[k].font)) return [p];
  const parts = [partOf(p, p.words.slice(0, k)), partOf(p, p.words.slice(k))];
  return parts.every((q) => /[\p{L}\p{N}]/u.test(q.text)) ? parts : [p];
}

/** Phrases of the pages, without running headers, footers, page numbers and lone punctuation. */
export function pagePhrases(pages: FormPageInput[]) {
  const parts = pages.map((p, i) => pageWords(p, i + 1));
  const all = phrasesOf(parts.flatMap((p) => p.words)).flatMap(atColon).flatMap(atFont).filter((p) => /[\p{L}\p{N}]/u.test(p.text));
  const inBand = (p: Phrase) => {
    const h = pages[p.page - 1]?.height || 842;
    return p.y > h * (1 - BAND) || p.y < h * BAND;
  };
  const key = (p: Phrase) => `${foldLabel(p.text)}@${Math.round(p.x0)},${Math.round(p.y)}`;
  const pagesOf = new Map<string, Set<number>>();
  for (const p of all) if (inBand(p)) pagesOf.set(key(p), (pagesOf.get(key(p)) ?? new Set()).add(p.page));
  const phrases = all.filter((p) => !inBand(p) || (!PAGE_NUMBER.test(p.text) && (pagesOf.get(key(p))?.size ?? 0) < 2));
  return { data: parts.map((p) => p.data), phrases: phrases.sort(byReading) };
}

/**
 * Right edge of a label's lines at the height of a value, when the value is
 * right of them: a value beside the short last line of a label may sit
 * under its longer first line. Null when the value is not right of it.
 */
function rightOf(l: Label, p: Phrase): number | null {
  const near = l.phrases.filter((q) => Math.abs(q.y - p.y) <= Math.max(q.size, p.size) * ROW);
  const edge = Math.max(...(near.length ? near : l.phrases).map((q) => q.x1));
  return edge <= p.x0 + 2 ? edge : null;
}

/** Reads a form in columns with its model: one block per section, or one per opening label. */
export function readColumns(pages: FormPageInput[], model: FormModel): FormReading {
  return traceColumns(pages, model).reading;
}

/** Phrases the model does not read: neither title, label nor value, outside sections of free text. */
export function unreadColumns(pages: FormPageInput[], model: FormModel, textSections: ReadonlySet<string>): UnreadLine[] {
  const { data, phrases, taken, sectionAt } = traceColumns(pages, model);
  return phrases
    .filter((p) => !taken.has(p) && !textSections.has(sectionAt(p) ?? '') && reported(p.text, model))
    .flatMap((p) => wordRuns(p.words, data[p.page - 1]).map(([start, end]) => ({ page: p.page, start, end, text: p.text, sectionId: sectionAt(p) })));
}

/** Every phrase with what the model makes of it, for the model editor (formReader.formMarks). */
export function marksColumns(pages: FormPageInput[], model: FormModel, textSections: ReadonlySet<string>): FormMark[] {
  const { data, phrases, taken, sectionAt, titles, labels, valuesOf, blockOf } = traceColumns(pages, model);
  const out: FormMark[] = [];
  const add = (p: Phrase, mark: Omit<FormMark, 'page' | 'start' | 'end' | 'text'>) => {
    for (const [start, end] of wordRuns(p.words, data[p.page - 1])) out.push({ page: p.page, start, end, text: p.text, ...mark });
  };
  for (const [p, id] of titles) add(p, { role: 'title', sectionId: id });
  for (const [scope, own] of labels) {
    for (const l of own) {
      const block = blockOf.get(l);
      const at = block ? { block: block.index } : {};
      for (const p of l.phrases) add(p, { role: 'label', sectionId: scope, label: l.text, ...at, ...(l.opens ? { opens: true as const } : {}) });
      for (const p of valuesOf.get(l) ?? []) add(p, { role: 'value', sectionId: scope, label: l.text, ...at });
    }
  }
  const unread = phrases.filter((p) => !taken.has(p) && !textSections.has(sectionAt(p) ?? '') && reported(p.text, model));
  const colon = (p: Phrase) => /:\s*$/.test(p.text);
  const under = (p: Phrase, q: Phrase) => q.page === p.page && Math.abs(q.x0 - p.x0) <= ALIGNED && p.y - q.y > 0 && p.y - q.y <= Math.max(p.size, q.size) * LABEL_LINES;
  // A label on two lines, the colon at the end of the second: offered whole from either line.
  const ownLabel = (p: Phrase): string | null => {
    const next = colon(p) ? undefined : unread.find((q) => under(p, q) && colon(q));
    const prev = colon(p) ? unread.find((q) => under(q, p) && !colon(q)) : undefined;
    const label = next ? `${p.text} ${next.text}` : prev ? `${prev.text} ${p.text}` : colon(p) ? p.text : null;
    return label ? label.replace(/\s*:\s*$/, '') : null;
  };
  // What an unread text seems to answer: the text just left of it on its row,
  // or what the line right above it answers (a value on several lines).
  const answers = new Map<Phrase, string>();
  for (const p of unread) {
    if (ownLabel(p)) continue;
    const before = unread
      .filter((q) => q !== p && q.page === p.page && q.x1 <= p.x0 + 2 && Math.abs(q.y - p.y) <= Math.max(q.size, p.size) * 0.35)
      .reduce<Phrase | null>((a, b) => (!a || b.x1 > a.x1 ? b : a), null);
    const above = before ? undefined : unread.find((q) => answers.has(q) && under(q, p));
    const label = before ? (ownLabel(before) ?? before.text.replace(/\s*:\s*$/, '')) : above ? answers.get(above)! : null;
    if (label && /\p{L}/u.test(label)) answers.set(p, label);
  }
  for (const p of unread) {
    const label = ownLabel(p);
    add(p, { role: 'unread', sectionId: sectionAt(p), ...(label ? { label } : {}), ...(answers.has(p) ? { answers: answers.get(p)! } : {}) });
  }
  return out.sort((a, b) => a.page - b.page || a.start - b.start);
}

function traceColumns(pages: FormPageInput[], model: FormModel) {
  const { data, phrases } = pagePhrases(pages);

  // Titles: of the phrases with a section's words, the largest. The same
  // words at the end of a label ("equipment:") are not the title.
  const titles = new Map<Phrase, string>();
  for (const s of model.sections) {
    const found = phrases.filter((p) => s.titles.some((t) => foldLabel(t) === foldLabel(p.text)));
    if (!found.length) continue;
    const size = Math.max(...found.map((p) => p.size));
    for (const p of found) if (p.size >= size - 0.5) titles.set(p, s.id);
  }
  const marks = [...titles].map(([p, id]) => ({ page: p.page, y: p.y, id })).sort((a, b) => a.page - b.page || b.y - a.y);
  const sectionAt = (p: Phrase): string | null => {
    // A section may open with the document, before any title.
    let id: string | null = model.sections.find((s) => s.fromStart)?.id ?? null;
    for (const m of marks) if (m.page < p.page || (m.page === p.page && m.y > p.y)) id = m.id;
    return id;
  };
  const sectionOf = (id: string | null) => (id ? model.sections.find((s) => s.id === id) : undefined);
  const fieldsOf = (id: string | null): FormField[] => {
    const block = sectionOf(id)?.block;
    return block && !block.free ? block.fields : model.documentFields;
  };

  // Labels of the model, on one line or two: the longest wording wins.
  const scopes = new Map<string | null, Phrase[]>();
  for (const p of phrases) if (!titles.has(p)) scopes.set(sectionAt(p), [...(scopes.get(sectionAt(p)) ?? []), p]);
  const labels = new Map<string | null, Label[]>();
  const used = new Set<Phrase>();
  for (const [scope, list] of scopes) {
    const index = new Map<string, { field: FormField | null; opens: boolean }>();
    for (const f of fieldsOf(scope)) if (!f.value && !f.checks) for (const l of f.labels) index.set(foldLabel(l), { field: f, opens: false });
    const block = sectionOf(scope)?.block;
    for (const s of block && !block.free ? block.startsWith : []) {
      if (s !== BULLET) index.set(foldLabel(s), { field: index.get(foldLabel(s))?.field ?? null, opens: true });
    }
    const found: Label[] = [];
    for (const p of list) {
      if (used.has(p)) continue;
      const next = list.find((q) => q !== p && !used.has(q) && q.page === p.page && Math.abs(q.x0 - p.x0) <= ALIGNED && p.y - q.y > 0 && p.y - q.y <= Math.max(p.size, q.size) * LABEL_LINES);
      const two = next ? index.get(foldLabel(`${p.text} ${next.text}`)) : undefined;
      const one = index.get(foldLabel(p.text));
      const parts = two && next ? [p, next] : one ? [p] : null;
      if (!parts) continue;
      parts.forEach((q) => used.add(q));
      found.push({
        ...(two ?? one)!,
        text: parts.map((q) => q.text).join(' ').replace(/\s*:\s*$/, ''),
        phrases: parts,
        page: p.page,
        x0: Math.min(...parts.map((q) => q.x0)),
        x1: Math.max(...parts.map((q) => q.x1)),
        top: parts[0].y,
        bottom: parts[parts.length - 1].y,
        size: Math.max(...parts.map((q) => q.size)),
      });
    }
    labels.set(scope, found);
  }

  // Values: right of the nearest label on their row, else under a column heading.
  const valuesOf = new Map<Label, Phrase[]>();
  const left: { p: Phrase; scope: string | null }[] = [];
  for (const [scope, list] of scopes) {
    const own = labels.get(scope) ?? [];
    for (const p of list) {
      if (used.has(p)) continue;
      const row = own.filter((l) => l.page === p.page && p.y <= l.top + l.size * ROW && p.y >= l.bottom - l.size * ROW && rightOf(l, p) !== null);
      const label = row.reduce<Label | null>((a, b) => (!a || rightOf(b, p)! > rightOf(a, p)! ? b : a), null);
      if (label) valuesOf.set(label, [...(valuesOf.get(label) ?? []), p]);
      else left.push({ p, scope });
    }
  }
  // A value goes on under itself: a line with no label on its row, right
  // under a line of a value and starting where it starts. Not when the
  // text just left of it on its row is read as nothing: that text is a
  // label the model does not know, and the line its value.
  const labelOf = new Map<Phrase, Label>();
  for (const [label, parts] of valuesOf) for (const p of parts) labelOf.set(p, label);
  const loose: typeof left = [];
  for (const entry of left.sort((a, b) => byReading(a.p, b.p))) {
    const { p } = entry;
    const above = [...labelOf.keys()]
      .filter((q) => q.page === p.page && Math.abs(q.x0 - p.x0) <= ALIGNED && q.y - p.y > 0 && q.y - p.y <= Math.max(p.size, q.size) * LABEL_LINES)
      .reduce<Phrase | null>((a, b) => (!a || b.y < a.y ? b : a), null);
    const before = phrases
      .filter((q) => q !== p && q.page === p.page && q.x1 <= p.x0 + 2 && Math.abs(q.y - p.y) <= Math.max(q.size, p.size) * 0.35)
      .reduce<Phrase | null>((a, b) => (!a || b.x1 > a.x1 ? b : a), null);
    const unknownLabel = before !== null && !used.has(before) && !labelOf.has(before) && !titles.has(before);
    if (!above || unknownLabel) {
      loose.push(entry);
      continue;
    }
    const label = labelOf.get(above)!;
    valuesOf.get(label)!.push(p);
    labelOf.set(p, label);
  }
  for (const { p, scope } of loose) {
    // Tables only in sections of blocks: under a document field left empty
    // lies a note or another label, not its value.
    const block = sectionOf(scope)?.block;
    if (!block || block.free) continue;
    const above = (labels.get(scope) ?? []).filter((l) => l.page === p.page && l.bottom > p.y && overlap(l.x0, l.x1, p.x0, p.x1));
    const heading = above.reduce<Label | null>((a, b) => (!a || b.bottom < a.bottom ? b : a), null);
    // A label with a value on its row is no heading: what lies under it is not its value.
    if (heading && !valuesOf.get(heading)?.some((v) => v.y >= heading.bottom - heading.size * ROW)) valuesOf.set(heading, [...(valuesOf.get(heading) ?? []), p]);
  }

  const empty = new Set(model.empty.map(foldLabel));
  const reading: FormReading = { document: [], blocks: [] };
  const blocks = new Map<string, FormBlock[]>();
  /** Block of each label of a section of blocks, those left empty included. */
  const blockOf = new Map<Label, FormBlock>();
  for (const [scope, own] of labels) {
    const section = sectionOf(scope);
    const inBlocks = !!section?.block && !section.block.free;
    /** The block being read: a label that opens one closes it. */
    let block: FormBlock | null = null;
    /** Labels read before the block has a value. */
    let waiting: Label[] = [];
    // Reading order by rows: labels side by side differ by a hair in height, and the
    // label that opens a block must come before the others of its row.
    const sameRow = (a: Label, b: Label) => Math.abs(a.top - b.top) <= Math.max(a.size, b.size) * 0.35;
    const ordered = [...own].sort((a, b) => a.page - b.page || (sameRow(a, b) ? a.x0 - b.x0 : b.top - a.top));
    for (const label of ordered) {
      if (label.opens) {
        block = null;
        waiting = [];
      }
      if (block) blockOf.set(label, block);
      else if (inBlocks) waiting.push(label);
      const parts = (valuesOf.get(label) ?? []).sort(byReading);
      const text = parts.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();
      if (!text || empty.has(foldLabel(text)) || /^[xX\s.]+$/.test(text)) continue;
      const at = wordsAnchor(parts.flatMap((p) => p.words), data);
      if (!at) continue;
      // Phrases on one baseline make a line.
      const lines: string[] = [];
      let lastY: number | null = null;
      for (const p of parts) {
        if (lastY !== null && Math.abs(p.y - lastY) <= p.size * 0.35) lines[lines.length - 1] += ` ${p.text}`;
        else lines.push(p.text);
        lastY = p.y;
      }
      const value: FormValue = { label: label.text, field: label.field, unknown: false, text, anchor: at.anchor, whole: at.whole, ...(lines.length > 1 ? { lines } : {}) };
      if (!inBlocks) {
        if (label.field) reading.document.push(value);
        continue;
      }
      if (!block) {
        const list = blocks.get(section!.id) ?? [];
        block = { sectionId: section!.id, index: list.length, anchor: value.anchor, values: [] };
        blocks.set(section!.id, [...list, block]);
        for (const l of waiting) blockOf.set(l, block);
        waiting = [];
      }
      block.values.push(value);
    }
  }
  for (const s of model.sections) reading.blocks.push(...(blocks.get(s.id) ?? []));
  // Read: titles, labels, and what lies right of or under them.
  const taken = new Set<Phrase>([...titles.keys(), ...used, ...[...valuesOf.values()].flat()]);
  return { reading, data, phrases, taken, sectionAt, titles, labels, valuesOf, blockOf };
}
