import { describe, expect, it } from 'vitest';
import { normalizeFormModel } from './formModel.ts';
import { readForm, unreadLines, type FormPageInput, type FormTextItem } from './formReader.ts';
import { draftFromModel, draftToRaw } from './formDraft.ts';
import { pdfPageText } from './pageText.ts';
import { blockDraft } from './formSession.ts';

// Fictional sheet printed from a web page: labels (L, size 10) left of their
// values (V, size 11), some on two lines, two pairs on a row; section titles
// (T, size 12); a table with its column headings above the values.
type Item = [str: string, x: number, y: number, font: 'L' | 'V' | 'T', size?: number];

const SHEET: Item[] = [
  ['Fiche de démonstration', 40, 820, 'V', 10],
  // A label on two lines, its value between them.
  ['Numéro', 40, 790, 'L', 12],
  ['d’inventaire', 40, 775, 'L', 12],
  [':', 160, 775, 'L', 12],
  ['INV-0042', 200, 782, 'V'],
  // Two pairs on a row.
  ['Référence :', 40, 750, 'L'],
  ['REF-17', 200, 750, 'V'],
  ['Catégorie :', 340, 750, 'L'],
  ['Outillage', 460, 750, 'V'],
  // A note in the labels' column, under a label with its value.
  ['État du prêt :', 40, 730, 'L'],
  ['Prêté', 200, 730, 'V'],
  ['(Information à vérifier auprès du service)', 40, 716, 'V'],
  // A value on two lines, read as empty.
  ['Remise :', 40, 690, 'L'],
  ['Aucune', 200, 696, 'V'],
  ['information', 200, 684, 'V'],
  // A value beside the short last line of a label, under its longer first line.
  ['Date de la dernière', 340, 690, 'L'],
  ['révision :', 340, 678, 'L'],
  ['12/03/2026', 400, 678, 'V'],
  // The end of a label has the words of a title.
  ['Code du', 40, 650, 'L'],
  ['matériel :', 40, 638, 'L'],
  ['MAT-9', 200, 644, 'V'],
  ['Observation :', 40, 625, 'L'],
  ['RAS', 108, 625, 'V'],
  ['Matériel', 40, 600, 'T', 12],
  ['Marque', 40, 580, 'L'],
  ['EXEMPLAR', 150, 580, 'V'],
  ['Modèle', 260, 580, 'L'],
  ['X-200', 360, 580, 'V'],
  ['Emprunteur', 40, 550, 'T', 12],
  ['Qualité', 40, 530, 'V'],
  ['Identité', 150, 530, 'V'],
  ['Adresse', 350, 530, 'V'],
  ['Emprunteur', 40, 510, 'V'],
  ['Camille ARNOUX', 150, 516, 'V'],
  ['née le 12/04/1987', 150, 504, 'V'],
  ['12 rue des Tilleuls', 350, 510, 'V'],
  ['VILLEFICTIVE', 350, 498, 'V'],
  ['1 sur 2', 280, 30, 'V', 10],
];

const PAGE_2: Item[] = [
  ['Fiche de démonstration', 40, 820, 'V', 10],
  // Same height as a label of the first page, elsewhere: not a running line.
  ['Numéro', 300, 790, 'V', 12],
  ['2 sur 2', 280, 30, 'V', 10],
];

function page(items: Item[]): FormPageInput {
  return {
    items: items.map(([str, x, y, font, size = font === 'V' ? 11 : 10]): FormTextItem => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, fontName: font, hasEOL: false })),
    height: 842,
  };
}

const MODEL = normalizeFormModel({
  id: 'fiche-demo',
  name: 'Fiche de démonstration',
  layout: 'columns',
  signature: ['Référence', 'Catégorie'],
  empty: ['Aucune information'],
  document: {
    fields: [
      { label: 'Numéro d’inventaire', property: 'Inventaire' },
      { label: 'Référence', property: 'Référence' },
      { label: 'Catégorie', property: 'Catégorie' },
      { label: 'État du prêt', property: 'État du prêt' },
      { label: 'Remise', property: 'Remise' },
      { label: 'Date de la dernière révision', property: 'Dernière révision', type: 'date' },
      { label: 'Code du matériel', property: 'Code' },
      { label: 'Observation', property: 'Observation' },
      { label: 'Marque', property: 'Marque' },
      { label: 'Modèle', property: 'Modèle' },
    ],
  },
  sections: [
    { id: 'materiel', title: 'Matériel' },
    {
      id: 'emprunteur',
      title: 'Emprunteur',
      block: {
        element: { tag: 'Personne', label: '{Identité|line}' },
        fields: [
          { label: 'Qualité', property: 'Qualité' },
          { label: 'Identité', property: 'Identité' },
          { property: 'Date de naissance', value: '{Identité|date}', type: 'date' },
          { label: 'Adresse', property: 'Adresse' },
        ],
      },
    },
  ],
}).model!;

describe('forms in columns', () => {
  const reading = readForm([page(SHEET), page(PAGE_2)], MODEL);
  const doc = Object.fromEntries(reading.document.map((v) => [v.label, v.text]));

  it('reads each value right of its label, on one line or two, several pairs on a row', () => {
    expect(doc).toEqual({
      'Numéro d’inventaire': 'INV-0042',
      'Référence': 'REF-17',
      'Catégorie': 'Outillage',
      'État du prêt': 'Prêté',
      'Date de la dernière révision': '12/03/2026',
      'Code du matériel': 'MAT-9',
      'Observation': 'RAS',
      'Marque': 'EXEMPLAR',
      'Modèle': 'X-200',
    });
  });

  it('leaves out a note in the labels\' column and a value on two lines read as empty', () => {
    expect(doc['État du prêt']).toBe('Prêté');
    expect(doc['Remise']).toBeUndefined();
  });

  it('reads the values of a table under their column headings, one block for the section', () => {
    expect(reading.blocks).toHaveLength(1);
    expect(reading.blocks[0].values.map((v) => [v.label, v.text])).toEqual([
      ['Qualité', 'Emprunteur'],
      ['Identité', 'Camille ARNOUX née le 12/04/1987'],
      ['Adresse', '12 rue des Tilleuls VILLEFICTIVE'],
      ['Date de naissance', '12/04/1987'],
    ]);
  });

  it('names the element after the first line of a value written on several', () => {
    expect(blockDraft(reading.blocks[0], MODEL).label).toBe('Camille ARNOUX');
  });

  it('anchors each value on its text in the page', () => {
    const text = pdfPageText(page(SHEET).items).text;
    const v = reading.document.find((d) => d.label === 'Catégorie')!;
    expect(text.slice(v.anchor.start, v.anchor.end)).toBe('Outillage');
  });

  it('takes no value from under a document field left empty', () => {
    const r = readForm([page(SHEET.filter(([str]) => str !== 'Prêté'))], MODEL);
    expect(r.document.find((v) => v.label === 'État du prêt')).toBeUndefined();
  });

  it('keeps the layout through the model editor', () => {
    expect(MODEL.layout).toBe('columns');
    expect(normalizeFormModel(draftToRaw(draftFromModel(MODEL))).model?.layout).toBe('columns');
  });
});

describe('phrases a form in columns does not read', () => {
  const pages = [page(SHEET), page(PAGE_2)];
  const textOf = (a: { page: number; start: number; end: number }) => pdfPageText(pages[a.page - 1].items).text.slice(a.start, a.end);

  it('gives the phrases that are neither title, label nor value, running lines left out', () => {
    expect(unreadLines(pages, MODEL).map(textOf)).toEqual(['(Information à vérifier auprès du service)', 'Numéro']);
  });

  it('reports the phrases of a section the editor holds for fields, not those of a section of text', () => {
    const sheet = page([...SHEET, ['Garantie :', 40, 590, 'L'], ['Deux ans', 200, 590, 'V']]);
    const read = (u: { start: number; end: number }) => pdfPageText(sheet.items).text.slice(u.start, u.end);
    expect(unreadLines([sheet], MODEL).map(read)).toEqual(['Fiche de démonstration', '(Information à vérifier auprès du service)']);
    expect(unreadLines([sheet], MODEL, new Set()).map(read)).toEqual(['Fiche de démonstration', '(Information à vérifier auprès du service)', 'Garantie :', 'Deux ans']);
  });

});
