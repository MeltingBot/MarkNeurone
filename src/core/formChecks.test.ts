import { describe, expect, it } from 'vitest';
import { normalizeFormModel } from './formModel.ts';
import { formMarks, readForm, type FormPageInput, type FormTextItem } from './formReader.ts';
import { formChecks } from './formChecks.ts';
import { pdfPageText } from './pageText.ts';

// Fictional sheet read line by line: titles (T), labels (L) above their values (V).
type Item = [str: string, font: 'T' | 'L' | 'V'];

function page(items: Item[]): FormPageInput {
  return {
    items: items.map(([str, font], i): FormTextItem => {
      const size = font === 'T' ? 14 : 10;
      return { str, transform: [size, 0, 0, size, 40, 800 - i * 16], width: str.length * size * 0.5, fontName: font, hasEOL: true };
    }),
    height: 842,
  };
}

const SHEET: Item[] = [
  ['Fiche de démonstration', 'T'],
  ['Édité par le service', 'V'],
  ['Faits', 'T'],
  ['Qualification', 'L'], ['Vol de matériel', 'V'],
  ['Commune', 'L'], ['Villefictive', 'V'],
  ['Qualification', 'L'], ['Vol de matériel', 'V'],
  ['Qualification', 'L'], ['Dégradation', 'V'],
  ['Commune', 'L'], ['Autreville', 'V'],
  ['Personnes', 'T'],
  ['Nom', 'L'], ['Non renseigné', 'V'],
  ['Téléphone', 'L'], ['06 12 34 56 78', 'V'],
];

const MODEL = normalizeFormModel({
  name: 'Fiche de démonstration',
  signature: ['Fiche de démonstration'],
  empty: ['Non renseigné'],
  sections: [
    { id: 'faits', title: 'Faits', block: { startsWith: 'Qualification', element: { tag: 'Fait', label: '{Qualification}' }, fields: [{ label: 'Qualification', property: 'Qualification' }, { label: 'Commune', property: 'Commune' }] } },
    { id: 'personnes', title: 'Personnes', block: { startsWith: 'Nom', element: { tag: 'Personne', label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }, { label: 'Téléphone', property: 'Téléphone' }] } },
    { id: 'objets', title: 'Objets', block: { startsWith: 'Désignation', element: { tag: null, label: '{Désignation}' }, fields: [{ label: 'Désignation', property: 'Désignation' }] } },
  ],
}).model!;

describe('marks of a form read line by line', () => {
  const pages = [page(SHEET)];
  const text = pdfPageText(pages[0].items).text;
  const marks = formMarks(pages, MODEL, new Set());
  const of = (role: string) => marks.filter((m) => m.role === role).map((m) => `${text.slice(m.start, m.end)}${m.block === undefined ? '' : `#${m.block}`}${m.opens ? '+' : ''}`);

  it('tells titles, labels with their block, values and unread texts', () => {
    expect(of('title')).toEqual(['Faits', 'Personnes']);
    expect(of('label')).toEqual(['Qualification#0+', 'Commune#0', 'Qualification#1+', 'Qualification#2+', 'Commune#2', 'Nom#0+', 'Téléphone#0']);
    expect(of('value')).toEqual(['Vol de matériel#0', 'Villefictive#0', 'Vol de matériel#1', 'Dégradation#2', 'Autreville#2', 'Non renseigné#0', '06 12 34 56 78#0']);
    expect(of('unread')).toEqual(['Édité par le service']);
  });

  it('names the label a value answers', () => {
    expect(marks.find((m) => m.role === 'value' && m.text === 'Autreville')).toMatchObject({ sectionId: 'faits', block: 2, label: 'Commune' });
  });
});

describe('checks of a form model', () => {
  const pages = [page(SHEET)];
  const checks = formChecks(MODEL, readForm(pages, MODEL), formMarks(pages, MODEL, new Set()));

  it('reports what does not hold together, in the order of the document', () => {
    expect(checks.map((c) => c.kind)).toEqual(['same_name', 'missing_field', 'no_name', 'no_title', 'unread']);
  });

  it('tells which block and which field', () => {
    expect(checks[0]).toMatchObject({ kind: 'same_name', sectionId: 'faits', name: 'Vol de matériel', count: 2 });
    expect(checks[1]).toMatchObject({ kind: 'missing_field', sectionId: 'faits', block: 1, label: 'Commune' });
    expect(checks[2]).toMatchObject({ kind: 'no_name', sectionId: 'personnes', block: 0 });
    expect(checks[3]).toEqual({ kind: 'no_title', sectionId: 'objets' });
    expect(checks[4]).toMatchObject({ kind: 'unread', count: 1 });
  });

  it('does not report a field printed with nothing filled under it', () => {
    const sheet = page([['Fiche de démonstration', 'T'], ['Faits', 'T'], ['Qualification', 'L'], ['Vol', 'V'], ['Commune', 'L'], ['Non renseigné', 'V'], ['Qualification', 'L'], ['Dégradation', 'V'], ['Commune', 'L'], ['Autreville', 'V']]);
    const r = formChecks(MODEL, readForm([sheet], MODEL), formMarks([sheet], MODEL, new Set()));
    expect(r.filter((c) => c.kind === 'missing_field')).toEqual([]);
  });

  it('reports a section of blocks where none was read', () => {
    const empty = page([['Fiche de démonstration', 'T'], ['Faits', 'T'], ['Personnes', 'T'], ['Objets', 'T']]);
    const r = formChecks(MODEL, readForm([empty], MODEL), formMarks([empty], MODEL, new Set()));
    expect(r.map((c) => `${c.kind}:${'sectionId' in c ? c.sectionId : ''}`)).toEqual(['no_block:faits', 'no_block:personnes', 'no_block:objets']);
  });
});
