// ─── Form reading ────────────────────────────────────────────
//
// Reads a generated form with a model (core/formModel.ts): sections, blocks,
// labels and their values (docs/lecture-formulaires.md, section 4).
//
// The order of the text in the file is not the reading order: lines are
// rebuilt from the positions of pdf.js items, sorted top to bottom, and the
// pages put end to end. Each value is still returned with its offsets in the
// page text every other part of the plugin uses (core/pageText.ts).

import { pdfPageText, type PdfTextItem } from './pageText.ts';
import { BULLET, fillTemplate, foldLabel, type FormField, type FormModel, type FormSection } from './formModel.ts';
import { readFields, readPositional } from './formPositional.ts';
import { marksColumns, readColumns, unreadColumns } from './formColumns.ts';

export interface FormTextItem extends PdfTextItem {
  width?: number;
  fontName?: string;
}

export interface FormPageInput {
  items: FormTextItem[];
  /** Page height in PDF units, to tell headers and footers. */
  height: number;
  /** Fields of a PDF form on the page (their values are not in the text). */
  widgets?: FormWidget[];
}

/** A field of a PDF form, as pdf.js gives its annotation. */
export interface FormWidget {
  /** Field name, stable from one copy of the form to the next. */
  name: string;
  kind: 'text' | 'check';
  /** Text of a text field; export value of a box ("Yes", "2"). */
  value: string;
  /** Box checked. */
  on?: boolean;
  /** [x0, y0, x1, y1] in PDF units, origin at the bottom left. */
  rect: [number, number, number, number];
}

/** Offsets in the page text (pdfPageText). */
export interface ValueAnchor {
  page: number;
  start: number;
  end: number;
}

export interface FormValue {
  /** Label as written in the document. */
  label: string;
  /** Field of the model; null for the label opening a block when it is no field, or an unknown label. */
  field: FormField | null;
  /** Label absent from the model, told by its font. */
  unknown: boolean;
  text: string;
  anchor: ValueAnchor;
  /** false when the value lies in pieces apart in the page text: the anchor covers its first piece. */
  whole: boolean;
  /** The value's lines, when it is written on several. */
  lines?: string[];
}

export interface FormBlock {
  sectionId: string;
  /** Rank of the block in its section, from 0. */
  index: number;
  /** First line of the block. */
  anchor: ValueAnchor;
  values: FormValue[];
  /** Free block: its text, and the "Key : value" pairs found in it. */
  free?: { text: string; anchor: ValueAnchor; whole: boolean; pairs: FreePair[] };
}

/** "Key : value" pair of a free block; its anchor is the value itself when found on one line. */
export interface FreePair {
  key: string;
  value: string;
  anchor?: ValueAnchor;
}

export interface FormReading {
  /** Fields outside blocks (model.documentFields). */
  document: FormValue[];
  blocks: FormBlock[];
}

// ─── Lines ───────────────────────────────────────────────────

interface Piece {
  /** Index in the kept items of the page. */
  item: number;
  /** Where the item's string starts in the line text. */
  at: number;
  /** Position on the page, in PDF units. */
  x: number;
}

interface Line {
  page: number;
  y: number;
  /** Untrimmed text; `from`/`to` bound the trimmed part. */
  raw: string;
  from: number;
  to: number;
  text: string;
  pieces: Piece[];
  /** Font of each piece. */
  pieceFonts: string[];
  fonts: Set<string>;
  /** Font size of its first item. */
  size: number;
}

interface PageData {
  text: string;
  starts: number[];
  kept: FormTextItem[];
}

const sizeOf = (t: number[]) => Math.hypot(t[2] ?? 0, t[3] ?? 0) || Math.abs(t[3] ?? 0) || 10;

function pageLines(pageNumber: number, data: PageData): Line[] {
  const placed = data.kept
    .map((it, item) => ({ it, item, t: it.transform ?? [1, 0, 0, 1, 0, 0] }))
    .filter((p) => p.it.str!.trim() !== '')
    .sort((a, b) => b.t[5] - a.t[5] || a.t[4] - b.t[4]);
  const groups: (typeof placed)[] = [];
  for (const p of placed) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last[0].t[5] - p.t[5]) <= sizeOf(last[0].t) * 0.5) last.push(p);
    else groups.push([p]);
  }
  return groups.map((group) => {
    group.sort((a, b) => a.t[4] - b.t[4]);
    let raw = '';
    const pieces: Piece[] = [];
    const pieceFonts: string[] = [];
    const fonts = new Set<string>();
    let prevEnd: number | null = null;
    for (const p of group) {
      const str = p.it.str!;
      if (raw) {
        const gap = prevEnd === null ? Infinity : p.t[4] - prevEnd;
        if (gap > sizeOf(p.t) * 0.15 && !/\s$/.test(raw) && !/^\s/.test(str)) raw += ' ';
      }
      pieces.push({ item: p.item, at: raw.length, x: p.t[4] });
      pieceFonts.push(p.it.fontName ?? '');
      raw += str;
      prevEnd = typeof p.it.width === 'number' ? p.t[4] + p.it.width : null;
      if (p.it.fontName) fonts.add(p.it.fontName);
    }
    const from = raw.length - raw.trimStart().length;
    const to = raw.trimEnd().length;
    return { page: pageNumber, y: group[0].t[5], raw, from, to, text: raw.slice(from, to), pieces, pieceFonts, fonts, size: sizeOf(group[0].t) };
  });
}

const PAGE_NUMBER = /^(page\s*)?\d+\s*((\/|sur)\s*\d+)?$/i;
/** A page number closing a running line ("... informatif. 1/5"): not part of what repeats. Only real page numbers: a total that differs stays. */
const TRAILING_PAGE = /\s+(page\s*\d+|\d+\s*(\/|sur)\s*\d+)$/i;
const BAND = 0.1;

/** Space between two lines of a running header, in font sizes, above which the header has ended. */
const RUNNING_GAP = 2.5;

/**
 * Lines repeated at the top or bottom of several pages, and page numbers
 * there. A header of several lines may reach below the band: the run of
 * repeated lines from the edge of the page is taken whole.
 */
function withoutRunningLines(lines: Line[], heights: number[]): Line[] {
  const inBand = (l: Line) => {
    const h = heights[l.page - 1] || 842;
    return l.y > h * (1 - BAND) || l.y < h * BAND;
  };
  const keyOf = (l: Line) => `${foldLabel(l.text).replace(TRAILING_PAGE, '')}@${Math.round(l.y)}`;
  const pagesOf = new Map<string, Set<number>>();
  for (const l of lines) {
    const set = pagesOf.get(keyOf(l)) ?? new Set<number>();
    set.add(l.page);
    pagesOf.set(keyOf(l), set);
  }
  const repeated = (l: Line) => (pagesOf.get(keyOf(l))?.size ?? 0) >= 2;
  const running = new Set<Line>();
  const byPage = new Map<number, Line[]>();
  for (const l of lines) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l]);
  for (const pageLines of byPage.values()) {
    const top = [...pageLines].sort((a, b) => b.y - a.y);
    for (const edge of [top, [...top].reverse()]) {
      let prev: Line | null = null;
      for (const l of edge) {
        if (inBand(l)) {
          if (PAGE_NUMBER.test(l.text) || repeated(l)) {
            running.add(l);
            prev = l;
          }
          continue;
        }
        // Out of the band: only a repeated line right under (or above) the
        // header, written like it (a title repeated on each page is not).
        const near = prev !== null && Math.abs(prev.y - l.y) <= Math.max(prev.size, l.size) * RUNNING_GAP;
        const alike = prev !== null && prev.size === l.size && [...l.fonts].every((f) => prev!.fonts.has(f));
        if (!near || !alike || !repeated(l)) break;
        running.add(l);
        prev = l;
      }
    }
  }
  return lines.filter((l) => !running.has(l));
}

// ─── Offsets ─────────────────────────────────────────────────

/** Part of a line, in line text offsets. */
interface Span {
  line: Line;
  from: number;
  to: number;
}

const whole = (line: Line): Span => ({ line, from: line.from, to: line.to });

function spanRange(span: Span, data: PageData): [number, number] | null {
  const { pieces } = span.line;
  let start: number | null = null;
  let end: number | null = null;
  for (const p of pieces) {
    const len = data.kept[p.item].str!.length;
    if (p.at + len <= span.from || p.at >= span.to) continue;
    const s = data.starts[p.item] + Math.max(0, span.from - p.at);
    const e = data.starts[p.item] + Math.min(len, span.to - p.at);
    start = start === null ? s : Math.min(start, s);
    end = end === null ? e : Math.max(end, e);
  }
  return start === null || end === null ? null : [start, end];
}

/**
 * Offsets of a value made of spans: one range when its pieces follow one
 * another in the page text (only blanks between), else its first piece.
 */
function anchorOf(spans: Span[], pages: PageData[]): { anchor: ValueAnchor; whole: boolean } | null {
  const ranges: { page: number; start: number; end: number }[] = [];
  for (const span of spans) {
    const r = spanRange(span, pages[span.line.page - 1]);
    if (r) ranges.push({ page: span.line.page, start: r[0], end: r[1] });
  }
  if (!ranges.length) return null;
  const first = ranges[0];
  const samePage = ranges.filter((r) => r.page === first.page).sort((a, b) => a.start - b.start);
  const text = pages[first.page - 1].text;
  // Runs of ranges joined by blanks only, in page text order.
  const runs: { start: number; end: number }[] = [];
  for (const r of samePage) {
    const last = runs[runs.length - 1];
    if (last && r.start >= last.end && text.slice(last.end, r.start).trim() === '') last.end = Math.max(last.end, r.end);
    else if (last && r.start < last.end) last.end = Math.max(last.end, r.end);
    else runs.push({ start: r.start, end: r.end });
  }
  const run = runs.find((r) => r.start <= first.start && first.start < r.end) ?? runs[0];
  return {
    anchor: { page: first.page, start: run.start, end: run.end },
    whole: runs.length === 1 && ranges.every((r) => r.page === first.page),
  };
}

// ─── Reading ─────────────────────────────────────────────────

function buildPages(pages: FormPageInput[]): { data: PageData[]; lines: Line[] } {
  const data = pages.map((p) => pdfPageText(p.items) as PageData);
  const lines = data.flatMap((d, i) => pageLines(i + 1, d));
  return { data, lines: withoutRunningLines(lines, pages.map((p) => p.height)) };
}

/** A line of the form in reading order, running headers and page numbers left out. */
export interface FormLine {
  text: string;
  fonts: string[];
  size: number;
  page: number;
}

/** Lines of the pages, as the reader rebuilds them: for drafting a model. */
export function formLines(pages: FormPageInput[]): FormLine[] {
  return buildPages(pages).lines.map((l) => ({ text: l.text, fonts: [...l.fonts].sort(), size: l.size, page: l.page }));
}

/** Whether every signature label of the model is on the first page. */
export function matchesSignature(firstPage: FormPageInput, model: FormModel): boolean {
  const texts = buildPages([firstPage]).lines.map((l) => foldLabel(l.text));
  return model.signature.every((sig) => {
    const s = foldLabel(sig);
    return texts.some((t) => t === s || t.includes(s));
  });
}

const BULLET_LINE = /^[*•\-–]\s*/;
/** Space between two lines, in font sizes, above which they belong to two items. */
const ITEM_GAP = 2;
const MASKED = /^[xX\s.]+$/;
const INLINE = /^(.+?)\s*:\s*(.*)$/;

interface LabelHit {
  label: string;
  field: FormField | null;
  /** Value on the same line, after "Label :". */
  inline: Span | null;
  opensBlock: boolean;
  /** Label and value side by side in two columns: the number of pieces of the label. */
  column?: number;
}

/** Labels a line may be, with what each means. */
interface LabelEntry {
  field: FormField | null;
  opensBlock: boolean;
}

function labelIndex(fields: FormField[], startsWith: string[] = []): Map<string, LabelEntry> {
  const index = new Map<string, LabelEntry>();
  // Composed fields and checked options are not printed labels.
  for (const f of fields) if (!f.value && !f.checks) for (const l of f.labels) index.set(foldLabel(l), { field: f, opensBlock: false });
  for (const s of startsWith) {
    if (s === BULLET) continue;
    const key = foldLabel(s);
    index.set(key, { field: index.get(key)?.field ?? null, opensBlock: true });
  }
  return index;
}

/** Fonts of the pieces starting before `at` in the line text: a piece holding both sides counts for the first. */
function fontsBefore(line: Line, at: number): Set<string> {
  const fonts = new Set<string>();
  line.pieces.forEach((p, i) => {
    if (p.at < at && line.pieceFonts[i]) fonts.add(line.pieceFonts[i]);
  });
  return fonts;
}

/** The value right of a label of `pieces` pieces, from its first non blank character; a colon between them belongs to neither. */
function columnValue(line: Line, pieces: number): Span {
  const at = line.pieces[pieces].at;
  const rest = line.raw.slice(at, line.to);
  return { line, from: at + (/^\s*:?\s*/.exec(rest)?.[0].length ?? 0), to: line.to };
}

/** Whether the first `pieces` pieces and the rest of the line share no font: a label column, then its value. */
function fontChange(line: Line, pieces: number): boolean {
  const head = new Set(line.pieceFonts.slice(0, pieces));
  return !head.has('') && line.pieceFonts.slice(pieces).every((f) => f && !head.has(f));
}

function matchLabel(line: Line, index: Map<string, LabelEntry>): LabelHit | null {
  const exact = index.get(foldLabel(line.text));
  if (exact) return { label: line.text, field: exact.field, inline: null, opensBlock: exact.opensBlock };
  // "Label      value" in two columns, without a colon: told by the change of font.
  for (let k = 1; k < line.pieces.length; k++) {
    const head = line.raw.slice(0, line.pieces[k].at).trim();
    const entry = index.get(foldLabel(head));
    if (entry && fontChange(line, k)) {
      const value = columnValue(line, k);
      return { label: head.replace(/\s*:\s*$/, ''), field: entry.field, inline: value.from < value.to ? value : null, opensBlock: entry.opensBlock, column: k };
    }
  }
  // "- Label : value" in a list reads as "Label : value".
  const m = INLINE.exec(line.text.replace(BULLET_LINE, ''));
  if (!m) return null;
  const entry = index.get(foldLabel(m[1]));
  if (!entry) return null;
  const valueAt = line.from + line.text.length - m[2].length;
  return {
    label: m[1].trim(),
    field: entry.field,
    inline: m[2].trim() ? { line, from: valueAt, to: line.to } : null,
    opensBlock: entry.opensBlock,
  };
}

/** "Key : value" pairs of a free text, its parts split by " - ". */
export function keyValuePairs(text: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  for (const part of text.split(/\s+-\s+/)) {
    // A colon with a space on one side at least: "12:30" stays a value.
    const bits = part.split(/\s+:\s*|:\s+/);
    if (bits.length < 2) {
      // A part without a key goes on with the previous value: "6 mm - cuivre".
      const last = out[out.length - 1];
      if (last && part.trim()) last.value = `${last.value} - ${part.trim()}`;
      continue;
    }
    const key = bits[bits.length - 2].trim();
    const value = bits[bits.length - 1].trim();
    if (key && value && key.length <= 40 && /\p{L}/u.test(key)) out.push({ key, value });
  }
  return out;
}

/**
 * Each pair's value looked for in the lines of the block, in reading order:
 * a value found on one line gets its own anchor.
 */
function anchoredPairs(pairs: { key: string; value: string }[], spans: Span[], pages: PageData[]): FreePair[] {
  const ranges = spans
    .map((span) => ({ page: span.line.page, range: spanRange(span, pages[span.line.page - 1]) }))
    .filter((r): r is { page: number; range: [number, number] } => r.range !== null);
  let line = 0;
  let from = ranges[0]?.range[0] ?? 0;
  return pairs.map((pair) => {
    for (let i = line; i < ranges.length; i++) {
      const { page, range } = ranges[i];
      const text = pages[page - 1].text;
      const start = text.slice(0, range[1]).indexOf(pair.value, i === line ? from : range[0]);
      if (start < 0) continue;
      line = i;
      from = start + pair.value.length;
      return { ...pair, anchor: { page, start, end: from } };
    }
    return pair;
  });
}

/** Reads the form; pages in document order, from the first. */
export function readForm(pages: FormPageInput[], model: FormModel): FormReading {
  const read = model.layout === 'positional' ? readPositional : model.layout === 'fields' ? readFields : model.layout === 'columns' ? readColumns : readByLines;
  const reading = withAdded(withComposed(read(pages, model), model));
  // A section left empty gives only noes from its empty boxes: no block.
  const said = (v: FormValue) => !(v.field?.type === 'boolean' && /^non$/i.test(v.text.trim()));
  return { ...reading, blocks: reading.blocks.filter((b) => b.values.some(said) || b.free) };
}

/**
 * Values of the document marked `addTo` moved to the block of that section:
 * the last one before the value in the document, else the first one. With
 * no such block, the value stays the document's.
 */
function withAdded(reading: FormReading): FormReading {
  const moved = reading.document.filter((v) => v.field?.addTo && reading.blocks.some((b) => b.sectionId === v.field!.addTo));
  if (!moved.length) return reading;
  const before = (a: ValueAnchor, b: ValueAnchor) => a.page < b.page || (a.page === b.page && a.start <= b.start);
  const blocks = reading.blocks.map((b) => ({ ...b, values: [...b.values] }));
  for (const v of moved) {
    const targets = blocks.filter((b) => b.sectionId === v.field!.addTo);
    const target = targets.filter((b) => before(b.anchor, v.anchor)).pop() ?? targets[0];
    target.values.push(v);
  }
  return { document: reading.document.filter((v) => !moved.includes(v)), blocks };
}

/** Composed fields ("{Jour}/{Mois}/{Année}"), anchored on the first value they use. */
function withComposed(reading: FormReading, model: FormModel): FormReading {
  const compose = (fields: FormField[], values: FormValue[]): FormValue[] => {
    const valueOf = (label: string) => values.find((v) => foldLabel(v.label) === foldLabel(label) || v.field?.labels.some((l) => foldLabel(l) === foldLabel(label)))?.text;
    const out: FormValue[] = [];
    for (const f of fields) {
      if (!f.value) continue;
      const text = fillTemplate(f.value, valueOf, (label) => {
        const v = values.find((o) => foldLabel(o.label) === foldLabel(label) || o.field?.labels.some((l) => foldLabel(l) === foldLabel(label)));
        return v?.lines?.[0] ?? v?.text;
      });
      const used = [...f.value.matchAll(/\{([^}|]+)/g)].map((m) => m[1].trim());
      const first = values.find((v) => used.some((u) => foldLabel(v.label) === foldLabel(u) || v.field?.labels.some((l) => foldLabel(l) === foldLabel(u))));
      if (text.replace(/[\s/.:,-]/g, '') && first) out.push({ label: f.labels[0], field: f, unknown: false, text, anchor: first.anchor, whole: false });
    }
    return out;
  };
  return {
    document: [...reading.document, ...compose(model.documentFields, reading.document)],
    blocks: reading.blocks.map((b) => {
      const def = model.sections.find((s) => s.id === b.sectionId)?.block;
      return def ? { ...b, values: [...b.values, ...compose(def.fields, b.values)] } : b;
    }),
  };
}

function readByLines(pages: FormPageInput[], model: FormModel): FormReading {
  return traceByLines(pages, model).reading;
}

/**
 * Lines of the document the model does not read, for the model editor: a
 * missed label, an unknown section. Lines the reader takes as titles,
 * labels or values, and those of `textSections` (sections left to the usual
 * highlighting; by default every section without fields of its own), are
 * not counted. For forms read line by line or in columns; positional forms
 * and PDF form fields give none.
 */
export function unreadLines(pages: FormPageInput[], model: FormModel, textSections?: ReadonlySet<string>): UnreadLine[] {
  const quiet = textSections ?? new Set(model.sections.filter((s) => !s.block || s.block.free).map((s) => s.id));
  if (model.layout === 'columns') return unreadColumns(pages, model, quiet);
  if (model.layout) return [];
  const { lines, data, taken, sectionOfLine } = traceByLines(pages, model);
  return lines
    .filter((l) => !taken.has(l) && !quiet.has(sectionOfLine.get(l) ?? '') && l.text.trim() && reported(l.text, model))
    .flatMap((l) => {
      const label = headColumn(l);
      return lineRanges(l, data[l.page - 1]).map((r) => ({ page: l.page, start: r[0], end: r[1], text: l.text, sectionId: sectionOfLine.get(l) ?? null, ...(label ? { label } : {}) }));
    });
}

/** "Label      value" in two columns, told by the change of font: the label. */
function headColumn(line: Line): string | null {
  for (let k = 1; k < line.pieces.length; k++) {
    const head = line.raw.slice(0, line.pieces[k].at).trim();
    if (/\p{L}/u.test(head) && fontChange(line, k)) return head.replace(/\s*:\s*$/, '');
  }
  return null;
}

/** A passage of the document the model does not read. */
export interface UnreadLine extends ValueAnchor {
  /** The whole line (or phrase) it belongs to. */
  text: string;
  /** Section it lies in; null outside the sections of the model. */
  sectionId: string | null;
  /** Label and value side by side in two fonts: the label. */
  label?: string;
}

/**
 * A text of the document with what the model makes of it, for the model
 * editor: the page shows the sections and blocks it finds, and any text can
 * be clicked to say what it is.
 */
export interface FormMark extends ValueAnchor {
  /** The whole line (or phrase) it belongs to. */
  text: string;
  role: 'title' | 'label' | 'value' | 'unread';
  /** Section it lies in; null before the first title. */
  sectionId: string | null;
  /** Rank of its block in the section, for a label or a value read in one. */
  block?: number;
  /** Label as printed: the mark's own, the one a value answers, or the one offered for an unread text. */
  label?: string;
  /** A label that opens a block. */
  opens?: true;
  /** For an unread text: the label it seems to answer, the text left of it on its row. */
  answers?: string;
}

/**
 * Every text of the document the model reads, and those it does not (as
 * `unreadLines` reports them). For forms read line by line or in columns;
 * positional forms and PDF form fields give none.
 */
export function formMarks(pages: FormPageInput[], model: FormModel, textSections?: ReadonlySet<string>): FormMark[] {
  const quiet = textSections ?? new Set(model.sections.filter((s) => !s.block || s.block.free).map((s) => s.id));
  if (model.layout === 'columns') return marksColumns(pages, model, quiet);
  if (model.layout) return [];
  const { lines, data, taken, sectionOfLine, marks } = traceByLines(pages, model);
  const out: FormMark[] = [];
  for (const m of marks) {
    const range = spanRange(m.span, data[m.span.line.page - 1]);
    if (!range) continue;
    out.push({
      page: m.span.line.page,
      start: range[0],
      end: range[1],
      text: m.span.line.text,
      role: m.role,
      sectionId: m.sectionId,
      ...(m.block ? { block: m.block.index } : {}),
      ...(m.label ? { label: m.label } : {}),
      ...(m.opens ? { opens: true as const } : {}),
    });
  }
  for (const l of lines) {
    if (taken.has(l) || quiet.has(sectionOfLine.get(l) ?? '') || !l.text.trim() || !reported(l.text, model)) continue;
    const label = headColumn(l);
    for (const r of lineRanges(l, data[l.page - 1])) out.push({ page: l.page, start: r[0], end: r[1], text: l.text, role: 'unread', sectionId: sectionOfLine.get(l) ?? null, ...(label ? { label } : {}) });
  }
  return out.sort((a, b) => a.page - b.page || a.start - b.start);
}

/** Whether a text the model does not read is reported: not a signature text, nor a beginning the model ignores. */
export function reported(text: string, model: FormModel): boolean {
  const t = foldLabel(text);
  return !model.signature.some((s) => foldLabel(s) === t) && !(model.ignore ?? []).some((s) => t.startsWith(foldLabel(s)));
}

/** Offsets of a line in the page text: one range per run of its pieces that follow one another. */
function lineRanges(line: Line, data: PageData): [number, number][] {
  const runs: [number, number][] = [];
  const pieces = line.pieces
    .map((p) => {
      const len = data.kept[p.item].str!.length;
      const from = Math.max(p.at, line.from);
      const to = Math.min(p.at + len, line.to);
      return to > from ? [data.starts[p.item] + from - p.at, data.starts[p.item] + to - p.at] as [number, number] : null;
    })
    .filter((r): r is [number, number] => r !== null)
    .sort((a, b) => a[0] - b[0]);
  for (const r of pieces) {
    const last = runs[runs.length - 1];
    if (last && r[0] >= last[1] && data.text.slice(last[1], r[0]).trim() === '') last[1] = Math.max(last[1], r[1]);
    else if (last && r[0] < last[1]) last[1] = Math.max(last[1], r[1]);
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** A part of a line with what the reader took it for. */
interface RawMark {
  span: Span;
  role: 'title' | 'label' | 'value';
  sectionId: string | null;
  block: FormBlock | null;
  label?: string;
  opens?: boolean;
}

/** The label's part of a line: all of it, or what comes before its value. */
function labelSpan(hit: LabelHit, line: Line): Span {
  const end = hit.column ? line.pieces[hit.column].at : hit.inline ? hit.inline.from : line.to;
  return { line, from: line.from, to: line.from + line.raw.slice(line.from, end).trimEnd().length };
}

function traceByLines(pages: FormPageInput[], model: FormModel): { reading: FormReading; lines: Line[]; data: PageData[]; taken: Set<Line>; sectionOfLine: Map<Line, string>; marks: RawMark[] } {
  const { data, lines } = buildPages(pages);
  const marks: RawMark[] = [];
  /** Lines read as a title, a label or a value, or left to free text. */
  const taken = new Set<Line>();
  const sectionOfLine = new Map<Line, string>();
  const empty = new Set(model.empty.map(foldLabel));
  const isEmpty = (text: string) => !text.trim() || empty.has(foldLabel(text)) || MASKED.test(text);

  const docIndex = labelIndex(model.documentFields);
  const blockIndex = new Map<string, Map<string, LabelEntry>>();
  for (const s of model.sections) if (s.block) blockIndex.set(s.id, labelIndex(s.block.fields, s.block.startsWith));
  const allLabels = new Map<string, LabelEntry>([...docIndex, ...[...blockIndex.values()].flatMap((m) => [...m])]);
  const titled = (text: string) => {
    const t = foldLabel(text);
    return model.sections.find((s) => s.titles.some((title) => foldLabel(title) === t));
  };
  /**
   * The section a line opens, and where its title ends in the line text. A
   * title may be followed by a colon and a value ("Last address: 13 March
   * 2026"), not read; a label of the model on such a line stays a label.
   */
  const titleOf = (line: Line): { section: FormSection; end: number } | undefined => {
    const exact = titled(line.text);
    if (exact) return { section: exact, end: line.to };
    const m = INLINE.exec(line.text);
    if (!m || !m[2].trim()) return undefined;
    const section = titled(m[1]);
    if (!section || matchLabel(line, allLabels)) return undefined;
    return { section, end: line.from + m[1].length };
  };
  const sectionOf = (line: Line): FormSection | undefined => titleOf(line)?.section;

  // Fonts of known titles, known labels and their values: a line in a label
  // font only is an unknown label, one in a title font only an unknown section.
  // A font counts for what it is used most: a few values written like labels
  // (a code in bold) do not make the labels' font a value font.
  const asTitle = new Map<string, number>();
  const asLabel = new Map<string, number>();
  const asValue = new Map<string, number>();
  const bump = (counts: Map<string, number>, fonts: Set<string>) => fonts.forEach((f) => counts.set(f, (counts.get(f) ?? 0) + 1));
  /** Known labels were read beside their values: unknown ones may be too. */
  let sideBySide = false;
  lines.forEach((line, i) => {
    const title = titleOf(line);
    if (title) bump(asTitle, fontsBefore(line, title.end));
    else if (matchLabel(line, allLabels)) {
      const { column } = matchLabel(line, allLabels)!;
      if (column) {
        sideBySide = true;
        // Only the label's column is in the label font.
        bump(asLabel, new Set(line.pieceFonts.slice(0, column)));
        bump(asValue, new Set(line.pieceFonts.slice(column)));
        return;
      }
      bump(asLabel, line.fonts);
      const next = lines[i + 1];
      if (next && !sectionOf(next) && !matchLabel(next, allLabels)) bump(asValue, next.fonts);
    }
  });
  const labelFonts = new Set([...asLabel].filter(([f, n]) => n > (asValue.get(f) ?? 0)).map(([f]) => f));
  // A value now and then in the titles' font (a name in bold) leaves it a title font.
  const titleFonts = new Set([...asTitle].filter(([f, n]) => !labelFonts.has(f) && n > (asValue.get(f) ?? 0)).map(([f]) => f));
  const onlyIn = (line: Line, fonts: Set<string>) => line.fonts.size > 0 && [...line.fonts].every((f) => fonts.has(f));
  /** An unknown label in a column of the label font, its value right of it: the number of pieces of the label. */
  const labelColumn = (line: Line): number | null => {
    const k = line.pieceFonts.findIndex((f) => !labelFonts.has(f));
    if (k <= 0 || !fontChange(line, k)) return null;
    return /\p{L}/u.test(line.raw.slice(0, line.pieces[k].at)) ? k : null;
  };

  const reading: FormReading = { document: [], blocks: [] };
  // A section may open with the document, before any title.
  let section: FormSection | null = model.sections.find((s) => s.fromStart) ?? null;
  let block: FormBlock | null = null;
  let freeSpans: Span[] | null = null;
  /** `column`: x of a value read right of its label; its next lines go on with it only from there. */
  let pending: { label: string; field: FormField | null; unknown: boolean; spans: Span[]; doc?: true; listed?: true; column?: number } | null = null;
  /** In a free section, a label was just read: the next line starts an item. */
  let afterLabel = false;
  const counts = new Map<string, number>();

  const closeValue = () => {
    if (!pending) return;
    const value = pending;
    pending = null;
    for (const span of value.spans) taken.add(span.line);
    for (const span of value.spans) marks.push({ span, role: 'value', sectionId: section?.id ?? null, block, label: value.label });
    const text = value.spans.map((s) => s.line.raw.slice(s.from, s.to).trim()).join(' ').replace(/\s+/g, ' ').trim();
    if (isEmpty(text)) return;
    const at = anchorOf(value.spans, data);
    if (!at) return;
    const lines = value.spans.map((s) => s.line.raw.slice(s.from, s.to).replace(/\s+/g, ' ').trim()).filter(Boolean);
    const out: FormValue = { label: value.label, field: value.field, unknown: value.unknown, text, anchor: at.anchor, whole: at.whole, ...(lines.length > 1 ? { lines } : {}) };
    if (block) block.values.push(out);
    else if (value.doc && value.field) reading.document.push(out);
  };
  const docValue = (hit: LabelHit, line: Line) => ({
    label: hit.label,
    field: hit.field,
    unknown: false,
    spans: hit.inline ? [hit.inline] : [],
    doc: true as const,
    ...(BULLET_LINE.test(line.text) ? { listed: true as const } : {}),
    ...(hit.column ? { column: line.pieces[hit.column].x } : {}),
  });
  /** A line out of the value's column (page footer, signature): not part of the value. */
  const outOfColumn = (line: Line) => pending?.column !== undefined && Math.abs(line.pieces[0].x - pending.column) > line.size * 2;
  /** The label itself as value ("Président"): read at once. */
  const labelAsValue = (hit: LabelHit, line: Line, doc?: true) => {
    const span: Span = hit.inline || hit.column ? { line, from: line.from, to: line.from + hit.label.length } : whole(line);
    pending = { label: hit.label, field: hit.field, unknown: false, spans: [span], ...(doc ? { doc } : {}) };
    closeValue();
  };
  const closeBlock = () => {
    closeValue();
    for (const span of freeSpans ?? []) taken.add(span.line);
    for (const span of freeSpans ?? []) marks.push({ span, role: 'value', sectionId: section?.id ?? null, block });
    if (block && freeSpans) {
      const text = freeSpans.map((s) => s.line.raw.slice(s.from, s.to).trim()).join(' ').replace(/\s+/g, ' ').trim();
      const at = anchorOf(freeSpans, data);
      if (at && !isEmpty(text)) block.free = { text, anchor: at.anchor, whole: at.whole, pairs: anchoredPairs(keyValuePairs(text), freeSpans, data) };
    }
    if (block && (block.values.length || block.free)) reading.blocks.push(block);
    block = null;
    freeSpans = null;
  };
  const openBlock = (line: Line) => {
    closeBlock();
    const id = section!.id;
    const index = counts.get(id) ?? 0;
    counts.set(id, index + 1);
    const at = anchorOf([whole(line)], data);
    block = { sectionId: id, index, anchor: at?.anchor ?? { page: line.page, start: 0, end: 0 }, values: [] };
  };

  for (const line of lines) {
    const known = sectionOf(line);
    if (known) {
      taken.add(line);
      closeBlock();
      marks.push({ span: { line, from: line.from, to: titleOf(line)!.end }, role: 'title', sectionId: known.id, block: null });
      section = known;
      afterLabel = false;
      // A text section kept whole: its text is a value of the document.
      if (known.textField) pending = { label: known.titles[0], field: known.textField, unknown: false, spans: [], doc: true };
      continue;
    }
    if (onlyIn(line, titleFonts)) {
      closeBlock();
      section = null;
      afterLabel = false;
      continue;
    }
    if (section) sectionOfLine.set(line, section.id);
    const def = section?.block;
    if (!def) {
      // Outside blocks: only the document's fields are read.
      const hit = matchLabel(line, docIndex);
      if (hit) {
        taken.add(line);
        closeValue();
        marks.push({ span: labelSpan(hit, line), role: 'label', sectionId: section?.id ?? null, block: null, label: hit.label });
        if (hit.field?.labelIsValue) labelAsValue(hit, line, true);
        else pending = docValue(hit, line);
      } else if (pending && !pending.spans.length) pending.spans.push(whole(line));
      else if (onlyIn(line, labelFonts) || labelColumn(line) !== null || outOfColumn(line) || (pending?.listed && BULLET_LINE.test(line.text))) closeValue();
      else if (pending) pending.spans.push(whole(line));
      continue;
    }
    if (def.free || def.startsWith.includes(BULLET)) {
      // A field of the document may sit among the items.
      const hit = matchLabel(line, docIndex);
      if (hit) {
        taken.add(line);
        closeBlock();
        marks.push({ span: labelSpan(hit, line), role: 'label', sectionId: section?.id ?? null, block: null, label: hit.label });
        afterLabel = false;
        pending = docValue(hit, line);
        continue;
      }
      if (pending) {
        if (!pending.spans.length) {
          pending.spans.push(whole(line));
          continue;
        }
        if (!onlyIn(line, labelFonts) && !BULLET_LINE.test(line.text)) {
          pending.spans.push(whole(line));
          continue;
        }
        closeValue();
      }
      const bullet = BULLET_LINE.exec(line.text);
      if (bullet) {
        openBlock(line);
        freeSpans = [{ line, from: line.from + bullet[0].length, to: line.to }];
        afterLabel = false;
      } else if (onlyIn(line, labelFonts)) {
        // Items grouped under a label: the label ends the item before.
        taken.add(line);
        closeBlock();
        afterLabel = true;
      } else if (afterLabel) {
        openBlock(line);
        freeSpans = [whole(line)];
        afterLabel = false;
      } else if (freeSpans) {
        // A blank space before the line, wider than a line break: a new item.
        const prev = freeSpans[freeSpans.length - 1].line;
        if (prev.page === line.page && prev.y - line.y > line.size * ITEM_GAP) {
          openBlock(line);
          freeSpans = [whole(line)];
        } else freeSpans.push(whole(line));
      }
      continue;
    }
    const hit = matchLabel(line, blockIndex.get(section!.id)!);
    if (hit) {
      taken.add(line);
      if (hit.opensBlock || !block) openBlock(line);
      else closeValue();
      marks.push({ span: labelSpan(hit, line), role: 'label', sectionId: section!.id, block, label: hit.label, opens: hit.opensBlock });
      if (hit.field?.labelIsValue) labelAsValue(hit, line);
      else pending = { label: hit.label, field: hit.field, unknown: false, spans: hit.inline ? [hit.inline] : [], ...(hit.column ? { column: line.pieces[hit.column].x } : {}) };
      continue;
    }
    // The line after a label is its value, whatever its font; but in a form whose
    // labels sit beside their values, an unknown label beside its own value is no
    // value of a label left empty above it.
    if (pending && !pending.spans.length && !(sideBySide && labelColumn(line) !== null)) {
      pending.spans.push(whole(line));
      continue;
    }
    if (onlyIn(line, labelFonts)) {
      closeValue();
      if (block) {
        taken.add(line);
        marks.push({ span: whole(line), role: 'label', sectionId: section!.id, block, label: line.text });
        pending = { label: line.text, field: null, unknown: true, spans: [] };
      }
      continue;
    }
    const column = labelColumn(line);
    if (column !== null) {
      closeValue();
      if (block) {
        taken.add(line);
        const label = line.raw.slice(0, line.pieces[column].at).trim().replace(/\s*:\s*$/, '');
        marks.push({ span: { line, from: line.from, to: line.from + label.length }, role: 'label', sectionId: section!.id, block, label });
        pending = { label, field: null, unknown: true, spans: [columnValue(line, column)], column: line.pieces[column].x };
      }
      continue;
    }
    if (outOfColumn(line)) {
      closeValue();
      continue;
    }
    if (pending) pending.spans.push(whole(line));
  }
  closeBlock();
  return { reading, lines, data, taken, sectionOfLine, marks };
}

/**
 * Where the values of a field of the model were read: the document's fields
 * (sectionId null), or the field of that section in each of its blocks.
 */
export function valuesOfField(reading: FormReading, sectionId: string | null, label: string): ValueAnchor[] {
  const key = foldLabel(label);
  if (!key) return [];
  const pool = sectionId === null ? reading.document : reading.blocks.filter((b) => b.sectionId === sectionId).flatMap((b) => b.values);
  return pool.filter((v) => foldLabel(v.label) === key || v.field?.labels.some((l) => foldLabel(l) === key)).map((v) => v.anchor);
}

/** Value of a block for a label of the model, or else the property of a field (element name templates). */
export function blockValue(block: FormBlock, label: string): string | undefined {
  return valueFor(block.values, label)?.text;
}

/** First line of that value, when it is written on several: {Label|line}. */
export function blockFirstLine(block: FormBlock, label: string): string | undefined {
  const v = valueFor(block.values, label);
  return v?.lines?.[0] ?? v?.text;
}

function valueFor(values: FormValue[], label: string): FormValue | undefined {
  const key = foldLabel(label);
  const byLabel = values.find((v) => foldLabel(v.label) === key || v.field?.labels.some((l) => foldLabel(l) === key));
  return byLabel ?? values.find((v) => v.field?.property && foldLabel(v.field.property) === key);
}
