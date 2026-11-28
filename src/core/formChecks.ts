// ─── Checks of a form model ──────────────────────────────────
//
// What the model editor reports while a model is built: what the model
// reads in the open document that does not hold together. Each check leads
// to a place of the document. Nothing here blocks saving: a document may
// rightly have an empty section or two facts of the same name.

import { foldLabel, type FormModel } from './formModel.ts';
import type { FormMark, FormReading, ValueAnchor } from './formReader.ts';
import { blockDraft } from './formSession.ts';

export type FormCheck =
  /** A title of the model is not in the document. */
  | { kind: 'no_title'; sectionId: string }
  /** A section of blocks where no block was read. */
  | { kind: 'no_block'; sectionId: string; at?: ValueAnchor }
  /** A block whose element has no name. */
  | { kind: 'no_name'; sectionId: string; block: number; at: ValueAnchor }
  /** Several blocks of a section give elements of the same name. */
  | { kind: 'same_name'; sectionId: string; name: string; count: number; at: ValueAnchor }
  /** A block lacks a field every other block of its section has. */
  | { kind: 'missing_field'; sectionId: string; block: number; label: string; at: ValueAnchor }
  /** Texts the model does not read. */
  | { kind: 'unread'; count: number; at: ValueAnchor };

/** Checks of a model on a document, in the order of the document; unread texts last. */
export function formChecks(model: FormModel, reading: FormReading, marks: FormMark[]): FormCheck[] {
  const out: FormCheck[] = [];
  // Positional forms and PDF form fields give no marks: their titles are not looked for.
  const titled = new Map<string, ValueAnchor>();
  for (const m of marks) if (m.role === 'title' && m.sectionId && !titled.has(m.sectionId)) titled.set(m.sectionId, { page: m.page, start: m.start, end: m.end });
  for (const s of model.sections) {
    const blocks = reading.blocks.filter((b) => b.sectionId === s.id);
    if (marks.length && !titled.has(s.id) && !s.fromStart) {
      out.push({ kind: 'no_title', sectionId: s.id });
      continue;
    }
    if (!s.block) continue;
    if (!blocks.length) {
      const at = titled.get(s.id);
      out.push({ kind: 'no_block', sectionId: s.id, ...(at ? { at } : {}) });
      continue;
    }
    const drafts = blocks.map((b) => blockDraft(b, model));
    const byName = new Map<string, number[]>();
    drafts.forEach((d, i) => {
      if (!d.label.trim()) out.push({ kind: 'no_name', sectionId: s.id, block: blocks[i].index, at: blocks[i].anchor });
      else byName.set(foldLabel(d.label), [...(byName.get(foldLabel(d.label)) ?? []), i]);
    });
    for (const list of byName.values()) {
      if (list.length > 1) out.push({ kind: 'same_name', sectionId: s.id, name: drafts[list[0]].label, count: list.length, at: drafts[list[1]].nameAnchor });
    }
    if (s.block.free || blocks.length < 2) continue;
    // A field whose label is printed in every other block and not in this one:
    // the block may have been cut at the wrong place. A label printed with
    // nothing filled under it is no such sign.
    const printed = blocks.map((b) => new Set(marks.filter((m) => m.role === 'label' && m.sectionId === s.id && m.block === b.index && m.label).map((m) => foldLabel(m.label!))));
    if (printed.every((set) => !set.size)) continue;
    for (const f of s.block.fields) {
      if (f.value || f.checks) continue;
      const without = blocks.filter((_, i) => !f.labels.some((l) => printed[i].has(foldLabel(l))));
      if (without.length === 1) out.push({ kind: 'missing_field', sectionId: s.id, block: without[0].index, label: f.labels[0], at: without[0].anchor });
    }
  }
  const unread = marks.filter((m) => m.role === 'unread');
  if (unread.length) out.push({ kind: 'unread', count: unread.length, at: { page: unread[0].page, start: unread[0].start, end: unread[0].end } });
  return out;
}
