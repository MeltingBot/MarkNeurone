import { describe, expect, it } from 'vitest';
import { normalizeFormModel } from './formModel.ts';
import { formMarks, readForm, unreadLines, type FormPageInput, type FormTextItem } from './formReader.ts';
import { applyExample, blankDraft, draftFromModel, draftFromPages, draftToRaw, exampleActions, readableModel } from './formDraft.ts';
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

// Fictional register: each partner opens with "Nom :", its address written
// on three lines in the left column, its shares in the right one.
const partner = (y: number, name: string, town: string, shares: string): Item[] => [
  ['Nom :', 40, y, 'L'],
  [name, 150, y, 'V'],
  ['Adresse', 40, y - 20, 'L'],
  ['12 rue des Tilleuls', 150, y - 20, 'V'],
  ['Bâtiment B', 150, y - 33, 'V'],
  [town, 150, y - 46, 'V'],
  ['Nombre de parts :', 320, y - 20, 'L'],
  [shares, 470, y - 20, 'V'],
  ['Valeur de chaque', 320, y - 33, 'L'],
  ['part :', 320, y - 46, 'L'],
  ['10', 470, y - 33, 'V'],
];

const REGISTER: Item[] = [
  ['Registre de démonstration', 40, 820, 'T', 14],
  ['Siège :', 40, 790, 'L'],
  ['3 place du Marché', 150, 790, 'V'],
  ['VILLEFICTIVE', 150, 777, 'V'],
  ['Associés', 40, 740, 'T', 14],
  ...partner(710, 'Camille ARNOUX', 'VILLEFICTIVE', '700'),
  ...partner(630, 'Dominique EXEMPLE', 'AUTREVILLE', '300'),
  ['Déclaration', 40, 540, 'T', 14],
  ['Nom :', 40, 510, 'L'],
  ['Camille ARNOUX', 150, 510, 'V'],
];

const REGISTER_MODEL = normalizeFormModel({
  id: 'registre-demo',
  name: 'Registre de démonstration',
  layout: 'columns',
  signature: ['Registre de démonstration'],
  document: { fields: [{ label: 'Siège', property: 'Siège' }] },
  sections: [
    {
      id: 'associes',
      title: 'Associés',
      block: {
        startsWith: 'Nom',
        element: { tag: 'Personne', label: '{Nom}' },
        fields: [
          { label: 'Nom', property: 'Nom' },
          { label: 'Adresse', property: 'Adresse' },
          { label: 'Nombre de parts', property: 'Parts', type: 'number' },
          { label: 'Valeur de chaque part', property: 'Valeur' },
        ],
      },
    },
    { id: 'declaration', title: 'Déclaration', block: { element: { tag: null, label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }] } },
  ],
}).model!;

describe('repeated blocks of a form in columns', () => {
  const r = readForm([page(REGISTER)], REGISTER_MODEL);
  const valuesOf = (i: number) => Object.fromEntries(r.blocks.filter((b) => b.sectionId === 'associes')[i].values.map((v) => [v.label, v.text]));

  it('starts a block at each label that opens one', () => {
    expect(r.blocks.map((b) => `${b.sectionId}#${b.index}`)).toEqual(['associes#0', 'associes#1', 'declaration#0']);
    expect(valuesOf(0)).toEqual({ Nom: 'Camille ARNOUX', Adresse: '12 rue des Tilleuls Bâtiment B VILLEFICTIVE', 'Nombre de parts': '700', 'Valeur de chaque part': '10' });
    expect(valuesOf(1)).toEqual({ Nom: 'Dominique EXEMPLE', Adresse: '12 rue des Tilleuls Bâtiment B AUTREVILLE', 'Nombre de parts': '300', 'Valeur de chaque part': '10' });
  });

  it('goes on with a value on the lines right under it', () => {
    expect(r.document.map((v) => v.text)).toEqual(['3 place du Marché VILLEFICTIVE']);
    expect(r.blocks[0].values.find((v) => v.label === 'Adresse')?.lines).toEqual(['12 rue des Tilleuls', 'Bâtiment B', 'VILLEFICTIVE']);
  });

  it('does not take the value of a label the model does not know for the rest of the value above it', () => {
    const raw = JSON.parse(JSON.stringify(draftToRaw(draftFromModel(REGISTER_MODEL))));
    raw.sections[0].block.fields = raw.sections[0].block.fields.filter((f: { label: string }) => f.label !== 'Valeur de chaque part');
    const less = normalizeFormModel(raw).model!;
    const read = readForm([page(REGISTER)], less);
    expect(read.blocks[0].values.map((v) => `${v.label}=${v.text}`)).toEqual(['Nom=Camille ARNOUX', 'Adresse=12 rue des Tilleuls Bâtiment B VILLEFICTIVE', 'Nombre de parts=700']);
    expect(unreadLines([page(REGISTER)], less, new Set()).map((u) => u.text)).toEqual(['Valeur de chaque', '10', 'part :', 'Valeur de chaque', '10', 'part :']);
  });

  it('keeps one block for a section without an opening label', () => {
    const single = normalizeFormModel({ ...JSON.parse(JSON.stringify(draftToRaw(draftFromModel(REGISTER_MODEL)))), sections: [{ id: 'associes', title: 'Associés', block: { element: { tag: null, label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }] } }] }).model!;
    expect(readForm([page(REGISTER)], single).blocks).toHaveLength(1);
  });

  it('leaves nothing of the blocks unread', () => {
    expect(unreadLines([page(REGISTER)], REGISTER_MODEL)).toEqual([]);
  });
});

describe('marks of a form in columns', () => {
  const pages = [page(REGISTER)];
  const text = pdfPageText(pages[0].items).text;
  const marks = formMarks(pages, REGISTER_MODEL, new Set());
  const of = (role: string, sectionId: string | null) => marks.filter((m) => m.role === role && m.sectionId === sectionId).map((m) => `${text.slice(m.start, m.end)}${m.block === undefined ? '' : `#${m.block}`}${m.opens ? '+' : ''}`);

  it('tells titles, labels and values with their block', () => {
    expect(marks.filter((m) => m.role === 'title').map((m) => m.text)).toEqual(['Associés', 'Déclaration']);
    expect(of('label', 'associes')).toEqual(['Nom :#0+', 'Adresse#0', 'Nombre de parts :#0', 'Valeur de chaque#0', 'part :#0', 'Nom :#1+', 'Adresse#1', 'Nombre de parts :#1', 'Valeur de chaque#1', 'part :#1']);
    expect(of('value', 'associes').filter((v) => v.endsWith('#1'))).toEqual(['Dominique EXEMPLE#1', '12 rue des Tilleuls#1', 'Bâtiment B#1', 'AUTREVILLE#1', '300#1', '10#1']);
    expect(of('label', null)).toEqual(['Siège :']);
  });

  it('offers a label on two lines whole, from either of its lines', () => {
    const bare = normalizeFormModel({ name: 'Registre', layout: 'columns', signature: ['Registre de démonstration'], sections: [{ id: 'associes', title: 'Associés', block: { element: { tag: null, label: null }, fields: [{ label: 'Nom', property: 'Nom' }] } }] }).model!;
    const unread = formMarks(pages, bare, new Set()).filter((m) => m.role === 'unread');
    expect(unread.filter((m) => m.text === 'Valeur de chaque' || m.text === 'part :').map((m) => m.label)).toEqual(['Valeur de chaque part', 'Valeur de chaque part', 'Valeur de chaque part', 'Valeur de chaque part']);
  });
});

describe('first model of a form in columns', () => {
  // Labels in a font of their own, two of them on some rows: read in columns.
  const three: Item[] = [...REGISTER.filter(([, , y]) => y > 560), ...partner(550, 'Claude MARTIN', 'VILLEFICTIVE', '100'), ...REGISTER.filter(([, , y]) => y <= 540).map(([str, x, y, font, size]): Item => [str, x, y - 80, font, size])];
  const pages = [page(three)];
  const d = draftFromPages(pages, '');

  it('finds the sections, their labels on one or two lines and the label that opens an element', () => {
    expect(d.layout).toBe('columns');
    expect(d.sections.map((s) => `${s.title}:${s.kind}:${s.startsWith}`)).toEqual(['Registre de démonstration:document:', 'Associés:block:Nom', 'Déclaration:block:']);
    expect(d.sections[0].fields.map((f) => f.label)).toEqual(['Siège']);
    expect(d.sections[1].fields.map((f) => f.label)).toEqual(['Nom', 'Adresse', 'Nombre de parts', 'Valeur de chaque part']);
    expect(d.sections[1].nameTemplate).toBe('{Nom}');
  });

  it('reads one element per partner', () => {
    const r = readForm(pages, readableModel(d)!);
    expect(r.blocks.filter((b) => b.sectionId === d.sections[1].id).map((b) => b.values[0].text)).toEqual(['Camille ARNOUX', 'Dominique EXEMPLE', 'Claude MARTIN']);
  });

  it('leaves a sheet with one pair on each row to the other readings', () => {
    const single = three.filter(([, x]) => x < 300);
    expect(draftFromPages([page(single)], '').layout).toBeUndefined();
  });
});

describe('labels of a form in columns that are not kept', () => {
  it('stay known to the reader, so that their text is not taken for the value beside it', () => {
    const d = draftFromModel(REGISTER_MODEL);
    const off = { ...d, sections: d.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.label === 'Nombre de parts' ? { ...f, type: 'skip' as const } : f)) })) };
    const model = readableModel(off)!;
    const r = readForm([page(REGISTER)], model);
    expect(r.blocks[0].values.find((v) => v.label === 'Adresse')?.text).toBe('12 rue des Tilleuls Bâtiment B VILLEFICTIVE');
    // Offered, unchecked: the user takes it or leaves it.
    expect(blockDraft(r.blocks[0], model).rows.map((row) => `${row.key}:${row.checked}`)).toEqual(['Nom:true', 'Adresse:true', 'Parts:false', 'Valeur:true']);
    // Back in the editor, the label is still not kept.
    expect(draftFromModel(model).sections[0].fields.find((f) => f.label === 'Nombre de parts')?.type).toBe('skip');
  });
});

describe('an example given on a text the first reading did not understand', () => {
  // A model that knows the titles only: every label and value is unread.
  const bare = draftFromModel(normalizeFormModel({ name: 'Registre', layout: 'columns', signature: ['Registre de démonstration'], sections: [{ id: 'associes', title: 'Associés', text: true }] }).model!);
  const pages = [page(REGISTER)];
  const unread = formMarks(pages, readableModel(bare)!, new Set()).filter((m) => m.role === 'unread');

  it('tells the label a value answers from the text left of it, a value on several lines included', () => {
    const of = (text: string) => unread.find((m) => m.text === text && m.sectionId === 'associes');
    expect(of('Camille ARNOUX')?.answers).toBe('Nom');
    expect(of('700')?.answers).toBe('Nombre de parts');
    expect(of('Bâtiment B')?.answers).toBe('Adresse');
    expect(of('10')?.answers).toBe('Valeur de chaque part');
    expect(of('Nom :')).toMatchObject({ label: 'Nom' });
  });

  it('makes an element of it, and finds the others', () => {
    const name = unread.find((m) => m.text === 'Camille ARNOUX')!;
    expect(exampleActions(name, bare)).toEqual(['element', 'property']);
    const d = applyExample(bare, blankDraft(bare), name, 'element');
    expect(d.sections[0]).toMatchObject({ kind: 'block', nameTemplate: '{Nom}' });
    expect(d.fromPage).toEqual([{ kind: 'label', text: 'Nom' }]);
    // One element so far: the label that starts a new one is the user's to tell.
    const opened = { ...d, sections: d.sections.map((s) => ({ ...s, startsWith: 'Nom' })) };
    // The last one lies under a title this model does not know.
    expect(readForm(pages, readableModel(opened)!).blocks.map((b) => b.values[0].text)).toEqual(['Camille ARNOUX', 'Dominique EXEMPLE', 'Camille ARNOUX']);
  });
});

describe('a form in columns whose first section opens with the document', () => {
  it('reads its blocks before the first title', () => {
    const sheet = REGISTER.filter(([str]) => str !== 'Associés' && str !== 'Siège :' && str !== '3 place du Marché' && !(str === 'VILLEFICTIVE' && false));
    const model = normalizeFormModel({
      name: 'Registre',
      layout: 'columns',
      signature: ['Registre de démonstration'],
      sections: [
        { start: true, block: { startsWith: 'Nom', element: { tag: 'Personne', label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }, { label: 'Adresse', property: 'Adresse' }, { label: 'Nombre de parts', property: 'Parts' }, { label: 'Valeur de chaque part', offer: false }] } },
        { id: 'declaration', title: 'Déclaration', text: true },
      ],
    }).model!;
    const r = readForm([page(sheet)], model);
    expect(r.blocks.map((b) => `${b.sectionId}:${b.values[0].text}`)).toEqual(['debut:Camille ARNOUX', 'debut:Dominique EXEMPLE']);
  });
});

describe('a label and its value written one after the other in two fonts', () => {
  // "Numéro" then its number in bold, no space wider than a word's between them.
  const sheet: Item[] = [
    ['Registre de démonstration', 40, 820, 'T', 14],
    ['Numéro', 40, 790, 'V'],
    ['REG-0042', 80, 790, 'T', 11],
    ['Associés', 40, 740, 'T', 14],
    ...partner(710, 'Camille ARNOUX', 'VILLEFICTIVE', '700'),
  ];
  const model = normalizeFormModel({ name: 'Registre', layout: 'columns', signature: ['Registre de démonstration'], document: { fields: [{ label: 'Numéro', property: 'Numéro' }] }, sections: [{ id: 'associes', title: 'Associés', text: true }] }).model!;

  it('are read apart', () => {
    expect(readForm([page(sheet)], model).document.map((v) => `${v.label}=${v.text}`)).toEqual(['Numéro=REG-0042']);
  });

  it('tell an unread value the label it answers', () => {
    const bare = normalizeFormModel({ name: 'Registre', layout: 'columns', signature: ['Registre de démonstration'], sections: [{ id: 'associes', title: 'Associés', text: true }] }).model!;
    expect(formMarks([page(sheet)], bare, new Set()).find((m) => m.text === 'REG-0042')).toMatchObject({ role: 'unread', answers: 'Numéro' });
  });

  it('leave a sentence with one word in another font whole', () => {
    const sentence: Item[] = [['Le présent', 40, 790, 'V'], ['registre', 92, 790, 'T', 11], ['est tenu à jour', 134, 790, 'V']];
    expect(formMarks([page(sentence)], model, new Set())).toHaveLength(1);
  });
});

describe('review fixes', () => {
  it('reads labels side by side whose baselines differ by a hair in their order on the row', () => {
    // "Nom :" opens a block; "Prénom :" beside it sits 0.4 higher.
    const rows: Item[] = [
      ['Registre de démonstration', 40, 820, 'T', 14],
      ['Associés', 40, 800, 'T', 14],
      ['Nom :', 40, 780, 'L'], ['DUPONT', 120, 780, 'V'], ['Prénom :', 300, 780.4, 'L'], ['Jean', 380, 780.4, 'V'],
      ['Nom :', 40, 760, 'L'], ['MARTIN', 120, 760, 'V'], ['Prénom :', 300, 760.4, 'L'], ['Luc', 380, 760.4, 'V'],
    ];
    const model = normalizeFormModel({ name: 'Registre', layout: 'columns', signature: ['Registre de démonstration'], sections: [{ id: 'associes', title: 'Associés', block: { startsWith: 'Nom', element: { tag: null, label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }, { label: 'Prénom', property: 'Prénom' }] } }] }).model!;
    expect(readForm([page(rows)], model).blocks.map((b) => b.values.map((v) => v.text).join(' '))).toEqual(['DUPONT Jean', 'MARTIN Luc']);
  });

  it('keeps every wording of the label that opens blocks through the editor', () => {
    const model = normalizeFormModel({
      name: 'Extrait', layout: 'columns', signature: ['Extrait'],
      sections: [{ id: 'dirigeants', title: 'Dirigeants', block: { startsWith: ['Président', 'Gérant'], element: { tag: null, label: '{Nom}' }, fields: [{ label: ['Président', 'Gérant'], offer: false }, { label: 'Nom', property: 'Nom' }] } }],
    }).model!;
    const again = normalizeFormModel(draftToRaw(draftFromModel(model))).model!;
    expect(again.sections[0].block?.startsWith).toEqual(['Président', 'Gérant']);
    // Still read for opening blocks, not offered.
    expect(again.sections[0].block?.fields[0]).toMatchObject({ labels: ['Président', 'Gérant'], offer: false });
  });
});
