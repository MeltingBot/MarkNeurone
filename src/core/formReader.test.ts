import { describe, expect, it } from 'vitest';
import { normalizeFormModel, type FormModel } from './formModel.ts';
import { draftFromModel, draftToRaw } from './formDraft.ts';
import { blockDraft } from './formSession.ts';
import { blockValue, keyValuePairs, matchesSignature, readForm, unreadLines, valuesOfField, type FormPageInput, type FormTextItem, formLines } from './formReader.ts';
import { pdfPageText } from './pageText.ts';

// Fictional form: titles in font T, labels in font L, values in font V.
const SIZE = 10;
const HEIGHT = 842;

interface Row {
  str: string;
  font?: 'T' | 'L' | 'V';
  x?: number;
  /** Blank rows left before this one. */
  skip?: number;
}

/** Items of one page, one row per line from the top; `order` gives the file order of the rows. */
function page(rows: Row[], order?: number[]): FormPageInput {
  let skipped = 0;
  const items: FormTextItem[] = rows.map((r, i) => ({
    str: r.str,
    transform: [SIZE, 0, 0, SIZE, r.x ?? 60, 780 - (i + (skipped += r.skip ?? 0)) * 14],
    width: r.str.length * SIZE * 0.5,
    fontName: r.font ?? 'V',
    hasEOL: true,
  }));
  return { items: order ? order.map((i) => items[i]) : items, height: HEIGHT };
}

const T = (str: string): Row => ({ str, font: 'T' });
const L = (str: string): Row => ({ str, font: 'L' });
const V = (str: string): Row => ({ str, font: 'V' });

const MODEL: FormModel = normalizeFormModel({
  id: 'fiche',
  name: 'Fiche de signalement',
  signature: ['Fiche de signalement', 'Faits signalés'],
  empty: ['Non renseigné', 'Sans objet'],
  document: { fields: [{ label: 'Référence', property: 'Référence' }, { label: 'Date de la fiche', property: 'Date', type: 'date' }] },
  sections: [
    {
      id: 'faits',
      title: 'Faits signalés',
      block: {
        startsWith: 'Qualification',
        element: { tag: 'Fait', label: '{Qualification}' },
        fields: [
          { label: 'Qualification', property: 'Qualification' },
          { label: 'Période', event: '{Qualification}' },
          { label: ['Adresse', 'Lieu'], property: 'Adresse' },
          { label: 'Commune', property: 'Commune' },
        ],
      },
    },
    {
      id: 'personnes',
      title: ['Personnes concernées', 'Personne(s) concernée(s)'],
      block: {
        startsWith: 'Nom',
        element: { tag: 'Personne', label: '{Nom}' },
        fields: [
          { label: 'Date de naissance', property: 'Date de naissance', type: 'date' },
          { label: 'Téléphone', property: 'Téléphone' },
        ],
        links: [{ to: 'faits', label: 'concernée par' }],
      },
    },
    { id: 'objets', title: 'Objets', block: { startsWith: '*', element: { tag: null, label: null }, free: true } },
    { id: 'recit', title: 'Récit', text: true },
  ],
}).model!;

const FIRST_PAGE: Row[] = [
  T('Fiche de signalement'),
  T('Références'),
  L('Référence'),
  V('FS-2026-0417'),
  L('Date de la fiche'),
  V('06/02/2026'),
  T('Faits signalés'),
  L('Qualification'),
  V('Vol de matériel'),
  L('Période'),
  V('Entre le 03/02/2026 22:00 et le 04/02/2026 06:30'),
  L('Adresse'),
  V('12 rue des Tilleuls'),
  L('Commune'),
  V('Villefictive'),
  L('Qualification'),
  V('Dégradation'),
  L('Lieu'),
  V('XXXX'),
  T('Personnes concernées'),
  L('Nom'),
  V('Camille ARNOUX'),
  L('Date de naissance'),
  V('12/04/1987'),
  L('Téléphone'),
  V('Non renseigné'),
  L('Nom'),
  V('Bastien LORIOT'),
];

const values = (block: { values: { label: string; text: string }[] }) => block.values.map((v) => [v.label, v.text]);

describe('readForm', () => {
  it('reads document fields, sections and repeated blocks', () => {
    const r = readForm([page(FIRST_PAGE)], MODEL);
    expect(r.document.map((v) => [v.label, v.text])).toEqual([
      ['Référence', 'FS-2026-0417'],
      ['Date de la fiche', '06/02/2026'],
    ]);
    expect(r.blocks.map((b) => [b.sectionId, b.index])).toEqual([
      ['faits', 0],
      ['faits', 1],
      ['personnes', 0],
      ['personnes', 1],
    ]);
    expect(values(r.blocks[0])).toEqual([
      ['Qualification', 'Vol de matériel'],
      ['Période', 'Entre le 03/02/2026 22:00 et le 04/02/2026 06:30'],
      ['Adresse', '12 rue des Tilleuls'],
      ['Commune', 'Villefictive'],
    ]);
    // Masked and empty values give nothing.
    expect(values(r.blocks[1])).toEqual([['Qualification', 'Dégradation']]);
    expect(values(r.blocks[2])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Date de naissance', '12/04/1987'],
    ]);
    expect(r.blocks[2].values[0].field).toBeNull();
    expect(r.blocks[2].values[1].field?.property).toBe('Date de naissance');
    expect(blockValue(r.blocks[3], 'Nom')).toBe('Bastien LORIOT');
  });

  it('follows the layout, not the order of the text in the file', () => {
    // Titles first, then the rest backwards.
    const titles = FIRST_PAGE.map((r, i) => (r.font === 'T' ? i : -1)).filter((i) => i >= 0);
    const rest = FIRST_PAGE.map((_, i) => i).filter((i) => !titles.includes(i)).reverse();
    const shuffled = page(FIRST_PAGE, [...titles, ...rest]);
    const r = readForm([shuffled], MODEL);
    expect(r.blocks.map((b) => blockValue(b, 'Nom') ?? blockValue(b, 'Qualification'))).toEqual([
      'Vol de matériel',
      'Dégradation',
      'Camille ARNOUX',
      'Bastien LORIOT',
    ]);
    // Offsets point to the value in the page text shared with the reader.
    const text = pdfPageText(shuffled.items).text;
    for (const v of [...r.document, ...r.blocks.flatMap((b) => b.values)]) {
      expect(text.slice(v.anchor.start, v.anchor.end)).toBe(v.text);
      expect(v.whole).toBe(true);
    }
  });

  it('carries a block over a page break', () => {
    const p1 = page([T('Fiche de signalement'), T('Personnes concernées'), L('Nom'), V('Camille ARNOUX'), L('Date de naissance')]);
    const p2 = page([V('12/04/1987'), L('Téléphone'), V('06 12 34 56 78'), L('Nom'), V('Bastien LORIOT')]);
    const r = readForm([p1, p2], MODEL);
    expect(r.blocks).toHaveLength(2);
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Date de naissance', '12/04/1987'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
    expect(r.blocks[0].values[1].anchor.page).toBe(2);
  });

  it('drops page numbers and lines repeated at the top of each page', () => {
    const header = { str: 'Service de démonstration', font: 'V' as const };
    const withBands = (rows: Row[], n: number): FormPageInput => {
      const p = page(rows);
      p.items.push({ str: header.str, transform: [SIZE, 0, 0, SIZE, 60, 820], width: 100, fontName: 'V', hasEOL: true });
      p.items.push({ str: `Page ${n} / 2`, transform: [SIZE, 0, 0, SIZE, 280, 20], width: 50, fontName: 'V', hasEOL: true });
      return p;
    };
    const r = readForm(
      [withBands([T('Personnes concernées'), L('Nom'), V('Camille ARNOUX'), L('Téléphone')], 1), withBands([V('06 12 34 56 78')], 2)],
      MODEL,
    );
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
  });

  it('joins a value written on several lines', () => {
    const r = readForm([page([T('Faits signalés'), L('Qualification'), V('Vol de matériel'), L('Adresse'), V('12 rue des Tilleuls'), V('Bâtiment B')])], MODEL);
    expect(blockValue(r.blocks[0], 'Adresse')).toBe('12 rue des Tilleuls Bâtiment B');
  });

  it('matches labels whatever the case, accents and colon', () => {
    const r = readForm([page([T('PERSONNE(S) CONCERNEE(S)'), L('NOM :'), V('Camille ARNOUX'), L('date de naissance'), V('12/04/1987')])], MODEL);
    expect(values(r.blocks[0])).toEqual([
      ['NOM :', 'Camille ARNOUX'],
      ['date de naissance', '12/04/1987'],
    ]);
  });

  it('reads "Label : value" on one line', () => {
    const p = page([T('Personnes concernées'), V('Nom : Camille ARNOUX'), V('Téléphone : 06 12 34 56 78')]);
    const r = readForm([p], MODEL);
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
    const text = pdfPageText(p.items).text;
    const phone = r.blocks[0].values[1].anchor;
    expect(text.slice(phone.start, phone.end)).toBe('06 12 34 56 78');
  });

  it('tells unknown labels and unknown sections by their font', () => {
    const r = readForm(
      [
        page([
          T('Personnes concernées'),
          L('Nom'),
          V('Camille ARNOUX'),
          L('Profession'),
          V('Menuisière'),
          L('Téléphone'),
          V('06 12 34 56 78'),
          T('Suites données'),
          L('Mesure'),
          V('Classement'),
          V('Texte qui ne doit pas rejoindre la personne'),
        ]),
      ],
      MODEL,
    );
    expect(r.blocks).toHaveLength(1);
    expect(r.blocks[0].values.map((v) => [v.label, v.text, v.unknown])).toEqual([
      ['Nom', 'Camille ARNOUX', false],
      ['Profession', 'Menuisière', true],
      ['Téléphone', '06 12 34 56 78', false],
    ]);
  });

  it('takes the line after a label as its value, even in the labels\' font', () => {
    const r = readForm(
      [
        page([
          T('Faits signalés'),
          L('Qualification'),
          L('Vol de matériel'),
          L('Code'),
          L('1234'),
          L('Commune'),
          V('Villefictive'),
          L('Qualification'),
          V('Dégradation'),
          L('Commune'),
          V('Autreville'),
        ]),
      ],
      MODEL,
    );
    expect(r.blocks[0].values.map((v) => [v.label, v.text, v.unknown])).toEqual([
      ['Qualification', 'Vol de matériel', false],
      ['Code', '1234', true],
      ['Commune', 'Villefictive', false],
    ]);
  });

  it('reads free blocks, one per bullet, with their key-value pairs', () => {
    const p = page([
          T('Objets'),
          L('Véhicule'),
          V('* Véhicule utilitaire (retrouvé) : Marque : EXEMPLAR - Modèle : CARGO 2 -'),
          V('Couleur : Blanc - Immatriculation : AB-123-CD'),
          V('* Sac de sport noir'),
          T('Récit'),
          V('Texte libre sans proposition.'),
        ]);
    const r = readForm([p], MODEL);
    expect(r.blocks.map((b) => [b.sectionId, b.free?.text])).toEqual([
      ['objets', 'Véhicule utilitaire (retrouvé) : Marque : EXEMPLAR - Modèle : CARGO 2 - Couleur : Blanc - Immatriculation : AB-123-CD'],
      ['objets', 'Sac de sport noir'],
    ]);
    expect(r.blocks[0].free?.pairs.map(({ key, value }) => ({ key, value }))).toEqual([
      { key: 'Marque', value: 'EXEMPLAR' },
      { key: 'Modèle', value: 'CARGO 2' },
      { key: 'Couleur', value: 'Blanc' },
      { key: 'Immatriculation', value: 'AB-123-CD' },
    ]);
    // Each value is anchored on itself, the second line included.
    const text = pdfPageText(p.items).text;
    expect(r.blocks[0].free?.pairs.map((x) => x.anchor && text.slice(x.anchor.start, x.anchor.end))).toEqual(['EXEMPLAR', 'CARGO 2', 'Blanc', 'AB-123-CD']);
  });

  it('reads items grouped under a label without bullets, and document fields among them', () => {
    const model = normalizeFormModel({
      id: 'fiche',
      name: 'Fiche',
      signature: ['Objets'],
      document: {
        fields: [
          { label: 'Montant estimé', property: 'Montant' },
          { label: 'Date du dépôt', property: 'Date du dépôt', type: 'date' },
        ],
      },
      sections: [
        { id: 'objets', title: 'Objets', block: { startsWith: '*', element: { tag: null, label: null }, free: true } },
        { id: 'divers', title: 'Divers', text: true },
      ],
    }).model!;
    const p = page([
      T('Objets'),
      L('Objets perdus'),
      V('Objet divers (Perdu) : Nature : SAC A DOS - Description : toile - bleu'),
      L('Véhicules'),
      V('Vélo de route'),
      L('Montant estimé'),
      V('1 200 euros'),
      T('Divers'),
      L('Autres informations'),
      V('- Date du dépôt : 21/09/2026'),
      V('- Personne informée : néant'),
    ]);
    const r = readForm([p], model);
    expect(r.blocks.map((b) => b.free?.text)).toEqual(['Objet divers (Perdu) : Nature : SAC A DOS - Description : toile - bleu', 'Vélo de route']);
    expect(r.blocks[0].free?.pairs.map(({ key, value }) => [key, value])).toEqual([
      ['Nature', 'SAC A DOS'],
      ['Description', 'toile - bleu'],
    ]);
    expect(r.document.map((v) => [v.label, v.text])).toEqual([
      ['Montant estimé', '1 200 euros'],
      ['Date du dépôt', '21/09/2026'],
    ]);
  });

  it('splits items under one label at a blank space, not at a line break', () => {
    const p = page([
      L('Référence'),
      V('FS-2026-0417'),
      T('Objets'),
      L('Objets perdus'),
      { str: 'Sac (Perdu) : Couleur : Bleu - Matière :', skip: 1 },
      V('Toile'),
      { str: 'Montre (Perdue) : Marque : EXEMPLAR', skip: 1 },
    ]);
    expect(readForm([p], MODEL).blocks.map((b) => b.free?.text)).toEqual([
      'Sac (Perdu) : Couleur : Bleu - Matière : Toile',
      'Montre (Perdue) : Marque : EXEMPLAR',
    ]);
  });

  it('reads a text section kept whole as a document value', () => {
    const model = normalizeFormModel({
      id: 'fiche',
      name: 'Fiche',
      signature: ['Récit'],
      documentLink: 'mentionné dans',
      document: { fields: [{ label: 'Référence', property: 'Référence' }] },
      sections: [
        { id: 'recit', title: 'Récit', text: true, property: 'Récit' },
        { id: 'suite', title: 'Suite', text: true, note: true },
      ],
    }).model!;
    expect(model.documentLink).toBe('mentionné dans');
    // Saved in the settings as normalized, read again on loading.
    expect(normalizeFormModel(JSON.parse(JSON.stringify(model))).model).toEqual(model);
    const p = page([L('Référence'), V('FS-1'), T('Récit'), V('Première ligne du récit,'), V('suite du récit.'), T('Suite'), V('Rien.')]);
    const r = readForm([p], model);
    expect(r.document.map((v) => [v.label, v.field?.property ?? (v.field?.note && 'note'), v.text, v.whole])).toEqual([
      ['Référence', 'Référence', 'FS-1', true],
      ['Récit', 'Récit', 'Première ligne du récit, suite du récit.', true],
      ['Suite', 'note', 'Rien.', true],
    ]);
  });

  it('anchors a value split apart in the file on its first piece', () => {
    // The second line of the address is written at the end of the file.
    const rows = [T('Faits signalés'), L('Qualification'), V('Vol de matériel'), L('Adresse'), V('12 rue des Tilleuls'), V('Bâtiment B'), L('Commune'), V('Villefictive')];
    const p = page(rows, [0, 1, 2, 3, 4, 6, 7, 5]);
    const v = readForm([p], MODEL).blocks[0].values.find((x) => x.label === 'Adresse')!;
    expect(v.text).toBe('12 rue des Tilleuls Bâtiment B');
    expect(v.whole).toBe(false);
    expect(pdfPageText(p.items).text.slice(v.anchor.start, v.anchor.end)).toBe('12 rue des Tilleuls');
  });

  it('works without fonts, with the labels of the model only', () => {
    const p = page(FIRST_PAGE);
    for (const it of p.items) delete it.fontName;
    const r = readForm([p], MODEL);
    expect(r.blocks).toHaveLength(4);
    expect(blockValue(r.blocks[2], 'Date de naissance')).toBe('12/04/1987');
  });
});

describe('lines the model does not read', () => {
  const rows = [...FIRST_PAGE];
  rows.splice(rows.findIndex((r) => r.str === '06/02/2026') + 1, 0, L('Service'), V('Brigade fictive'));
  rows.push(T('Objets'), V('* Fourgon blanc'), T('Récit'), V('Texte libre du récit.'));
  const pages = [page(rows)];
  const textOf = (a: { page: number; start: number; end: number }) => pdfPageText(pages[0].items).text.slice(a.start, a.end);

  it('gives an unknown title and a missed label with its value, not the signature, values read as empty or free text', () => {
    expect(unreadLines(pages, MODEL).map(textOf)).toEqual(['Références', 'Service', 'Brigade fictive']);
  });

  it('tells the section of each line, and leaves out the beginnings the model ignores', () => {
    expect(unreadLines(pages, MODEL).map((u) => u.sectionId)).toEqual([null, null, null]);
    expect(unreadLines(pages, { ...MODEL, ignore: ['service', 'Brigade'] }).map(textOf)).toEqual(['Références']);
  });

  it('reports the lines of a section the editor holds for fields, not those of a section of text', () => {
    const withSection = normalizeFormModel({ ...draftToRaw(draftFromModel(MODEL)), sections: [{ id: 'refs', title: 'Références', text: true }, ...(draftToRaw(draftFromModel(MODEL)).sections as unknown[])] }).model!;
    expect(unreadLines(pages, withSection).map(textOf)).toEqual([]);
    expect(unreadLines(pages, withSection, new Set(['objets', 'recit'])).map(textOf)).toEqual(['Service', 'Brigade fictive']);
  });

  it('tells the label of a line holding a label and its value in two fonts', () => {
    const side = [page([T('Fiche de signalement'), { str: 'Service', font: 'L' }, { str: 'Brigade fictive', font: 'V', x: 200, skip: -1 }])];
    expect(unreadLines(side, MODEL).map((u) => [u.text, u.label])).toEqual([['Service Brigade fictive', 'Service']]);
  });

  it('gives nothing for positional forms and PDF form fields', () => {
    expect(unreadLines(pages, { ...MODEL, layout: 'positional' })).toEqual([]);
    expect(unreadLines(pages, { ...MODEL, layout: 'fields' })).toEqual([]);
  });
});

describe('valuesOfField', () => {
  const reading = readForm([page(FIRST_PAGE)], MODEL);
  const text = pdfPageText(page(FIRST_PAGE).items).text;
  const textOf = (a: { start: number; end: number }) => text.slice(a.start, a.end);

  it('gives the values of a field in every block of its section, or of the document', () => {
    expect(valuesOfField(reading, 'faits', 'Qualification').map(textOf)).toEqual(['Vol de matériel', 'Dégradation']);
    expect(valuesOfField(reading, null, 'référence').map(textOf)).toEqual(['FS-2026-0417']);
    expect(valuesOfField(reading, 'faits', '')).toEqual([]);
  });
});

describe('matchesSignature', () => {
  it('needs every signature label on the first page', () => {
    expect(matchesSignature(page(FIRST_PAGE), MODEL)).toBe(true);
    expect(matchesSignature(page([T('Fiche de signalement'), T('Personnes concernées')]), MODEL)).toBe(false);
  });
});

describe('keyValuePairs', () => {
  it('keeps hours in values and skips parts without a key', () => {
    expect(keyValuePairs('Objet retrouvé - Heure : 12:30 - Lieu :parking')).toEqual([
      { key: 'Heure', value: '12:30' },
      { key: 'Lieu', value: 'parking' },
    ]);
  });
});

describe('labels and values in two columns', () => {
  // Extract of a register: labels in italics (I) on the left, values in roman (R)
  // on the right of the same line, roles in bold italics (B) on a line of their own.
  const KBIS: FormModel = normalizeFormModel({
    name: 'Extrait',
    signature: ['EXTRAIT'],
    document: { fields: [{ label: 'Code de vérification', property: 'Code de vérification' }] },
    sections: [
      {
        id: 'societe',
        title: 'IDENTIFICATION',
        block: {
          startsWith: 'Immatriculation au RCS, numéro',
          element: { tag: 'Société', label: '{Dénomination ou raison sociale}' },
          fields: [
            { label: 'Immatriculation au RCS, numéro', property: 'RCS' },
            { label: 'Dénomination ou raison sociale', property: 'Dénomination' },
            { label: 'Activités principales', property: 'Activités' },
            { label: 'Adresse du siège', property: 'Adresse' },
          ],
        },
      },
      {
        id: 'dirigeants',
        title: 'GESTION',
        block: {
          startsWith: ['Président', 'Directeur général'],
          element: { tag: null, label: '{Nom, prénoms}{Dénomination}' },
          fields: [
            { label: ['Président', 'Directeur général'], property: 'Qualité', labelIsValue: true },
            { label: 'Nom, prénoms', property: 'Nom' },
            { label: 'Dénomination', property: 'Dénomination' },
          ],
          links: [{ to: 'societe', label: '{Qualité} de' }],
        },
      },
    ],
  }).model!;

  type Cell = [string, string, number?];
  /** One line per entry: cells [text, font, x]. */
  function columns(lines: Cell[][]): FormPageInput {
    const items: FormTextItem[] = [];
    lines.forEach((cells, i) => {
      for (const [str, font, x] of cells) items.push({ str, transform: [SIZE, 0, 0, SIZE, x ?? 60, 760 - i * 14], width: str.length * SIZE * 0.5, fontName: font, hasEOL: false });
    });
    return { items, height: HEIGHT };
  }
  const row = (label: string, value: string, x = 60): Cell[] => [[label, 'I', x], [value, 'R', 240]];

  const P = columns([
    [['EXTRAIT', 'T']],
    [['Code de vérification : XK42', 'R']],
    [['IDENTIFICATION', 'T']],
    row('Immatriculation au RCS, numéro', '000 000 018 R.C.S. Exemple'),
    row('Dénomination ou raison sociale', 'ATELIER EXEMPLE'),
    row('Capital social', '1 000,00 Euros'),
    row('Activités principales', 'Réparation de véhicules.'),
    [['Vente de pièces.', 'R', 240]],
    row('Adresse du siège', '1 rue de la Forge 00000 Exemple'),
    [['GESTION', 'T']],
    [['Président', 'B']],
    row('Nom, prénoms', 'MARTIN Paul', 80),
    row('Nationalité', 'Française', 80),
    [['Directeur général', 'B']],
    row('Dénomination', 'HOLDING EXEMPLE', 80),
  ]);

  it('reads the value right of its label, a long value over the next lines', () => {
    const r = readForm([P], KBIS);
    expect(r.document.map((v) => [v.label, v.text])).toEqual([['Code de vérification', 'XK42']]);
    const s = r.blocks[0];
    expect(blockValue(s, 'Immatriculation au RCS, numéro')).toBe('000 000 018 R.C.S. Exemple');
    expect(blockValue(s, 'Dénomination ou raison sociale')).toBe('ATELIER EXEMPLE');
    expect(blockValue(s, 'Activités principales')).toBe('Réparation de véhicules. Vente de pièces.');
    expect(blockValue(s, 'Adresse du siège')).toBe('1 rue de la Forge 00000 Exemple');
    const v = s.values.find((x) => x.label === 'Dénomination ou raison sociale')!;
    expect(pdfPageText(P.items).text.slice(v.anchor.start, v.anchor.end)).toBe('ATELIER EXEMPLE');
  });

  it('offers a label missing from the model, in the label font, with its own value', () => {
    const unknown = readForm([P], KBIS).blocks[0].values.find((x) => x.unknown)!;
    expect([unknown.label, unknown.text]).toEqual(['Capital social', '1 000,00 Euros']);
  });

  it('keeps the role that opens a block as its value', () => {
    const r = readForm([P], KBIS);
    const people = r.blocks.filter((b) => b.sectionId === 'dirigeants');
    expect(people.map((b) => [blockValue(b, 'Qualité'), blockValue(b, 'Nom, prénoms') ?? blockValue(b, 'Dénomination')])).toEqual([
      ['Président', 'MARTIN Paul'],
      ['Directeur général', 'HOLDING EXEMPLE'],
    ]);
    const role = people[0].values[0];
    expect(pdfPageText(P.items).text.slice(role.anchor.start, role.anchor.end)).toBe('Président');
  });

  it('still tells an unknown section when a value is written in the titles\' font', () => {
    const p = columns([
      [['EXTRAIT', 'T']],
      [['IDENTIFICATION', 'T']],
      row('Immatriculation au RCS, numéro', '000 000 018 R.C.S. Exemple'),
      [['Dénomination ou raison sociale', 'I', 60], ['ATELIER EXEMPLE', 'T', 240]],
      [['GESTION', 'T']],
      [['Président', 'B']],
      row('Nom, prénoms', 'MARTIN Paul', 80),
      [['MENTIONS', 'T']],
      row('- Mention n° 1 du 01/01/2026', 'Transfert du siège'),
    ]);
    const r = readForm([p], KBIS);
    expect(blockValue(r.blocks[0], 'Dénomination ou raison sociale')).toBe('ATELIER EXEMPLE');
    expect(r.blocks[1].values.map((v) => v.label)).toEqual(['Président', 'Nom, prénoms']);
  });

  it('ends a value at a line out of its column: a page footer, a signature', () => {
    const p = columns([
      [['EXTRAIT', 'T']],
      [['IDENTIFICATION', 'T']],
      row('Immatriculation au RCS, numéro', '000 000 018 R.C.S. Exemple'),
      row('Activités principales', 'Réparation de véhicules.'),
      [['Vente de pièces.', 'R', 240]],
      [['R.C.S. Exemple - 18/10/2026 page 1/2', 'R', 60]],
      [['Le Greffier', 'R', 450]],
    ]);
    expect(blockValue(readForm([p], KBIS).blocks[0], 'Activités principales')).toBe('Réparation de véhicules. Vente de pièces.');
  });

  it('does not split a line written in one font', () => {
    const p = columns([[['EXTRAIT', 'T']], [['GESTION', 'T']], [['Président', 'B']], [['Nom, prénoms', 'R'], ['MARTIN Paul', 'R', 240]]]);
    expect(blockValue(readForm([p], KBIS).blocks[0], 'Nom, prénoms')).toBeUndefined();
  });
});

describe('lines placed by hand', () => {
  /** One item at a position, in a font. */
  const at = (str: string, font: string, x: number, y: number): FormTextItem => ({ str, transform: [SIZE, 0, 0, SIZE, x, y], width: str.length * SIZE * 0.5, fontName: font, hasEOL: false });
  /** "Label : value" as two pieces, label and value in their own fonts. */
  const pair = (label: string, value: string, y: number): FormTextItem[] => [at(`${label} : `, 'L', 60, y), at(value, 'V', 60 + (label.length + 3) * SIZE * 0.5, y)];

  it('drops a header of several lines repeated on each page, below the top band too', () => {
    // The band ends at 757.8: the last two lines of the header are below it.
    const header = (n: number) => [
      at('Service de démonstration', 'V', 60, 820),
      // In the labels' font: read as an unknown label and its value if left.
      at('Document de démonstration, diffusion restreinte.', 'L', 60, 778),
      at('Ne pas reproduire sans autorisation du service', 'L', 60, 766),
      at('de démonstration ni le transmettre à des tiers.', 'L', 60, 754),
      at('Toute impression est enregistrée.', 'L', 60, 742),
      at(`${n}/2`, 'V', 500, 20),
    ];
    const p1: FormPageInput = { items: [...header(1), at('Personnes concernées', 'T', 60, 700), ...pair('Nom', 'Camille ARNOUX', 686)], height: HEIGHT };
    const p2: FormPageInput = { items: [...header(2), ...pair('Téléphone', '06 12 34 56 78', 700)], height: HEIGHT };
    const r = readForm([p1, p2], MODEL);
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
  });

  it('keeps a line repeated on two pages away from the header', () => {
    const p = (value: string): FormPageInput => ({ items: [at('Service de démonstration', 'V', 60, 820), at('Personnes concernées', 'T', 60, 700), ...pair('Nom', value, 500)], height: HEIGHT });
    const r = readForm([p('Camille ARNOUX'), p('Camille ARNOUX')], MODEL);
    expect(r.blocks.map((b) => blockValue(b, 'Nom'))).toEqual(['Camille ARNOUX', 'Camille ARNOUX']);
  });

  it('keeps a title repeated on each page right under the header, written otherwise', () => {
    const p = (value: string): FormPageInput => ({
      items: [at('Service de démonstration', 'L', 60, 770), at('Personnes concernées', 'T', 60, 752), ...pair('Nom', value, 730)],
      height: HEIGHT,
    });
    const r = readForm([p('Camille ARNOUX'), p('Bastien LORIOT')], MODEL);
    expect(r.blocks.map((b) => blockValue(b, 'Nom'))).toEqual(['Camille ARNOUX', 'Bastien LORIOT']);
  });

  it('opens a section at its title followed by a value, not read', () => {
    const model = normalizeFormModel({
      id: 'fiche',
      name: 'Fiche',
      signature: ['Dernière adresse connue'],
      document: { fields: [{ label: 'Téléphone', property: 'Téléphone' }] },
      sections: [
        { id: 'adresse', title: 'Dernière adresse connue', property: 'Dernière adresse connue' },
        { id: 'contact', title: 'Dernier contact connu' },
      ],
    }).model!;
    const p: FormPageInput = {
      items: [
        at('Dernière adresse connue : ', 'T', 60, 700),
        at('14 mars 2026', 'L', 200, 700),
        at('12 rue des Tilleuls Villefictive', 'V', 60, 686),
        at('Dernier contact connu : ', 'T', 60, 672),
        at('14 mars 2026', 'L', 200, 672),
        ...pair('Téléphone', '06 12 34 56 78', 658),
      ],
      height: HEIGHT,
    };
    const r = readForm([p], model);
    expect(r.document.map((v) => [v.label, v.text])).toEqual([
      ['Dernière adresse connue', '12 rue des Tilleuls Villefictive'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
  });

  it('keeps a label of the model a label when a title has the same words', () => {
    const model = normalizeFormModel({
      id: 'fiche',
      name: 'Fiche',
      signature: ['Personnes'],
      sections: [
        { id: 'personnes', title: 'Personnes', block: { startsWith: 'Nom', element: { tag: null, label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }, { label: 'Adresse', property: 'Adresse' }] } },
        { id: 'adresse', title: 'Adresse' },
      ],
    }).model!;
    const p: FormPageInput = { items: [at('Personnes', 'T', 60, 700), ...pair('Nom', 'Camille ARNOUX', 686), ...pair('Adresse', '12 rue des Tilleuls', 672)], height: HEIGHT };
    expect(values(readForm([p], model).blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Adresse', '12 rue des Tilleuls'],
    ]);
  });

  describe('values of the document added to a block', () => {
    const model = normalizeFormModel({
      id: 'fiche',
      name: 'Fiche',
      signature: ['Personne'],
      document: {
        fields: [
          { label: 'Dossier', property: 'Dossier', addTo: 'personne' },
          { label: 'Téléphone', property: 'Téléphone', addTo: 'personne' },
          { label: 'Service', property: 'Service' },
        ],
      },
      sections: [
        { id: 'personne', title: 'Personne', block: { startsWith: 'Nom', element: { tag: 'Personne', label: '{Nom}' }, fields: [{ label: 'Nom', property: 'Nom' }] } },
        { id: 'adresse', title: 'Dernière adresse connue', property: 'Adresse', addTo: 'personne' },
        { id: 'contact', title: 'Contact' },
      ],
    }).model!;
    const sheet = (names: string[]): FormPageInput => {
      let y = 760;
      const next = () => (y -= 14);
      return {
        items: [
          ...pair('Dossier', 'D-0042', next()),
          ...pair('Service', 'Service de démonstration', next()),
          ...names.flatMap((n, i) => [...(i === 0 ? [at('Personne', 'T', 60, next())] : []), ...pair('Nom', n, next())]),
          at('Dernière adresse connue', 'T', 60, next()),
          at('12 rue des Tilleuls Villefictive', 'V', 60, next()),
          at('Contact', 'T', 60, next()),
          ...pair('Téléphone', '06 12 34 56 78', next()),
        ],
        height: HEIGHT,
      };
    };

    it('moves them to the block read before them, else to the first one', () => {
      const r = readForm([sheet(['Camille ARNOUX', 'Bastien LORIOT'])], model);
      expect(r.document.map((v) => [v.label, v.text])).toEqual([['Service', 'Service de démonstration']]);
      expect(r.blocks.map((b) => values(b))).toEqual([
        [['Nom', 'Camille ARNOUX'], ['Dossier', 'D-0042']],
        [['Nom', 'Bastien LORIOT'], ['Dernière adresse connue', '12 rue des Tilleuls Villefictive'], ['Téléphone', '06 12 34 56 78']],
      ]);
    });

    it('leaves them to the document when the section gives no block', () => {
      const r = readForm([sheet([])], model);
      expect(r.blocks).toEqual([]);
      expect(r.document.map((v) => v.label)).toEqual(['Dossier', 'Service', 'Dernière adresse connue', 'Téléphone']);
    });

    it('keeps them through the model editor, and names an unknown section on import', () => {
      expect(normalizeFormModel(draftToRaw(draftFromModel(model))).model).toEqual(model);
      // Saved in the settings as normalized, read again on loading.
      expect(normalizeFormModel(JSON.parse(JSON.stringify(model))).model).toEqual(model);
      const { model: m, dropped } = normalizeFormModel({ name: 'Fiche', signature: ['x'], document: { fields: [{ label: 'Dossier', property: 'Dossier', addTo: 'inconnue' }] } });
      expect(m!.documentFields[0].addTo).toBeUndefined();
      expect(dropped).toEqual([{ reason: 'unknown_add_to', subject: 'inconnue' }]);
    });
  });

  it('names an element after the first line of a value, or the whole value written on one', () => {
    const model = normalizeFormModel({
      id: 'fiche',
      name: 'Fiche',
      signature: ['Personnes'],
      sections: [{ id: 'p', title: 'Personnes', block: { startsWith: 'Identité', element: { tag: null, label: '{Identité|line}' }, fields: [{ label: 'Identité', property: 'Identité' }] } }],
    }).model!;
    const p: FormPageInput = {
      items: [
        at('Personnes', 'T', 60, 700),
        ...pair('Identité', 'Camille ARNOUX', 686),
        at('née le 12/04/1987 à Villefictive', 'V', 112, 672),
        ...pair('Identité', 'Bastien LORIOT', 658),
      ],
      height: HEIGHT,
    };
    const r = readForm([p], model);
    expect(r.blocks.map((b) => [blockValue(b, 'Identité'), blockDraft(b, model).label])).toEqual([
      ['Camille ARNOUX née le 12/04/1987 à Villefictive', 'Camille ARNOUX'],
      ['Bastien LORIOT', 'Bastien LORIOT'],
    ]);
  });
});

// Labels and values side by side, from the contribution of PR 12.
/** Items of one page, each row a line of items side by side (from the top). */
function rowsPage(rows: Row[][]): FormPageInput {
  const items: FormTextItem[] = rows.flatMap((row, i) =>
    row.map((r, j) => ({
      str: r.str,
      transform: [SIZE, 0, 0, SIZE, r.x ?? 60, 780 - i * 14],
      width: r.str.length * SIZE * 0.5,
      fontName: r.font ?? 'V',
      hasEOL: j === row.length - 1,
    })),
  );
  return { items, height: HEIGHT };
}

/** A label and its value side by side, the value in a column of its own. */
const LV = (label: string, value: string): Row[] => [L(label), { str: value, font: 'V', x: 250 }];
/** A value line under the previous one, in the values' column. */
const VC = (str: string): Row[] => [{ str, font: 'V', x: 250 }];

describe('labels beside their values, told apart by their fonts', () => {
  it('reads a label and its value side by side, told apart by their fonts', () => {
    const p = rowsPage([[T('Personnes concernées')], LV('Nom', 'Camille ARNOUX'), LV('Téléphone', '06 12 34 56 78'), VC('poste 12'), LV('Nom', 'Bastien LORIOT')]);
    const r = readForm([p], MODEL);
    expect(r.blocks).toHaveLength(2);
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Téléphone', '06 12 34 56 78 poste 12'],
    ]);
    const text = pdfPageText(p.items).text;
    const name = r.blocks[0].values[0].anchor;
    expect(text.slice(name.start, name.end)).toBe('Camille ARNOUX');
  });

  it('reads an unknown label beside its value as unknown, apart from the value before', () => {
    const r = readForm([rowsPage([[T('Personnes concernées')], LV('Nom', 'Camille ARNOUX'), LV('Profession', 'Menuisière'), LV('Téléphone', '06 12 34 56 78')])], MODEL);
    expect(r.blocks[0].values.map((v) => [v.label, v.text, v.unknown])).toEqual([
      ['Nom', 'Camille ARNOUX', false],
      ['Profession', 'Menuisière', true],
      ['Téléphone', '06 12 34 56 78', false],
    ]);
  });

  it('does not split a line written in one font', () => {
    const r = readForm([rowsPage([[T('Personnes concernées')], LV('Nom', 'Camille ARNOUX'), [V('Téléphone'), { str: '06 12 34 56 78', font: 'V', x: 250 }]])], MODEL);
    // Not cut into a label and its value; out of the value's column, it does not go on with it (extrait Kbis rule).
    expect(values(r.blocks[0])).toEqual([['Nom', 'Camille ARNOUX']]);
    expect(r.blocks[0].values.some((v) => v.label === 'Téléphone')).toBe(false);
  });

  it('drops a running footer that ends with the page number', () => {
    const withFooter = (rows: Row[][], n: number): FormPageInput => {
      const p = rowsPage(rows);
      p.items.push({ str: 'Document fourni à titre informatif.', transform: [SIZE, 0, 0, SIZE, 22, 20], width: 180, fontName: 'L', hasEOL: false });
      p.items.push({ str: `${n}/2`, transform: [SIZE, 0, 0, SIZE, 520, 20], width: 15, fontName: 'V', hasEOL: true });
      return p;
    };
    const r = readForm(
      [withFooter([[T('Personnes concernées')], LV('Nom', 'Camille ARNOUX'), LV('Téléphone', '06 12 34 56 78')], 1), withFooter([[T('Récit')], [V('Texte')]], 2)],
      MODEL,
    );
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
  });

  it('keeps the colon out of a label and its value side by side', () => {
    const p = rowsPage([
      [T('Personnes concernées')],
      [L('Nom'), { str: ': Camille ARNOUX', font: 'V', x: 80 }],
      [L('Téléphone :'), { str: '06 12 34 56 78', font: 'V', x: 250 }],
      [L('Profession :'), { str: 'Menuisière', font: 'V', x: 250 }],
    ]);
    const r = readForm([p], MODEL);
    expect(r.blocks[0].values.map((v) => [v.label, v.text, v.unknown])).toEqual([
      ['Nom', 'Camille ARNOUX', false],
      ['Téléphone', '06 12 34 56 78', false],
      ['Profession', 'Menuisière', true],
    ]);
    const name = r.blocks[0].values[0].anchor;
    expect(pdfPageText(p.items).text.slice(name.start, name.end)).toBe('Camille ARNOUX');
  });

  it('reads an unknown label beside its value after a known label left empty', () => {
    const r = readForm([rowsPage([[T('Personnes concernées')], LV('Nom', 'Camille ARNOUX'), [L('Date de naissance')], LV('Profession', 'Menuisière'), LV('Téléphone', '06 12 34 56 78')])], MODEL);
    expect(r.blocks[0].values.map((v) => [v.label, v.text, v.unknown])).toEqual([
      ['Nom', 'Camille ARNOUX', false],
      ['Profession', 'Menuisière', true],
      ['Téléphone', '06 12 34 56 78', false],
    ]);
  });

  it('keeps a value in two fonts under its label when no label sits beside its value', () => {
    const r = readForm([rowsPage([[T('Personnes concernées')], [L('Nom')], [L('ARNOUX'), { str: 'Camille', font: 'V', x: 120 }], [L('Téléphone')], [V('06 12 34 56 78')]])], MODEL);
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'ARNOUX Camille'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
  });

  it('keeps bottom lines that differ by a number other than a page number', () => {
    const withTotal = (rows: Row[][], total: string): FormPageInput => {
      const p = rowsPage(rows);
      p.items.push({ str: `Total ${total}`, transform: [SIZE, 0, 0, SIZE, 60, 20], width: 60, fontName: 'V', hasEOL: true });
      return p;
    };
    const pages = [withTotal([[T('Personnes concernées')], LV('Nom', 'Camille ARNOUX'), LV('Téléphone', '06 12 34 56 78')], '150'), withTotal([VC('poste 12')], '200')];
    const r = readForm(pages, MODEL);
    // Not dropped as a running line: still in the lines of the form.
    expect(formLines(pages).map((l) => l.text)).toEqual(expect.arrayContaining(['Total 150', 'Total 200']));
    // Out of the values' column, the total ends the value above it (extrait Kbis rule).
    expect(values(r.blocks[0])).toEqual([
      ['Nom', 'Camille ARNOUX'],
      ['Téléphone', '06 12 34 56 78'],
    ]);
  });
});
