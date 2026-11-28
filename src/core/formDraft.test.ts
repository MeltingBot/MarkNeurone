import { describe, expect, it } from 'vitest';
import { normalizeFormModel } from './formModel.ts';
import { readForm, type FormPageInput, type FormTextItem } from './formReader.ts';
import { applyExample, applyLineAction, applyMarkAction, blankDraft, draftFromHighlights, exampleActions, markActions, withDocumentTexts, pageTexts, withoutPageText, readableModel, draftFromModel, draftFromPages, draftToRaw, ignoredStart, labelOfLine, lineActions, withDetected, type FormDraft } from './formDraft.ts';

// Fictional form: titles in font T (larger), labels in L, values in V.
type Row = [string, 'T' | 'L' | 'V'];
function page(rows: Row[]): FormPageInput {
  let y = 800;
  const items: FormTextItem[] = rows.map(([str, font]) => {
    const size = font === 'T' ? 13 : 10;
    y -= size + 6;
    return { str, transform: [size, 0, 0, size, 60, y], width: str.length * size * 0.5, fontName: font, hasEOL: true };
  });
  return { items, height: 842 };
}

const ROWS: Row[] = [
  ['Fiche de signalement', 'T'],
  ['Références', 'T'],
  ['Référence', 'L'], ['FS-2026-0417', 'V'],
  ['Date de la fiche', 'L'], ['06/02/2026', 'V'],
  ['Faits signalés', 'T'],
  ['Code', 'L'], ['1234', 'L'],
  ['Qualification', 'L'], ['Vol de matériel', 'V'],
  ['Période', 'L'], ['Entre le 03/02/2026 22:00 et le 04/02/2026 06:30', 'V'],
  ['Commune', 'L'], ['Non renseigné', 'V'],
  ['Code', 'L'], ['5678', 'L'],
  ['Qualification', 'L'], ['Dégradation de bien', 'V'],
  ['Période', 'L'], ['Le 05/02/2026 14:00', 'V'],
  ['Commune', 'L'], ['Autreville', 'V'],
  ['Personne(s) concernée(s)', 'T'],
  ['Nom', 'L'], ['Camille ARNOUX', 'V'],
  ['Téléphone', 'L'], ['Non renseigné', 'V'],
  ['Date de naissance', 'L'], ['Non renseigné', 'V'],
  ['Personnes mises en cause', 'T'],
  ['Nom', 'L'], ['Non renseigné', 'V'],
  ['Objets', 'T'],
  ['* Vélo : Marque : EXEMPLAR - Couleur : Bleu', 'V'],
  ['Récit', 'T'],
  ['Texte libre du récit.', 'V'],
];

describe('draftFromPages', () => {
  const draft = draftFromPages([page(ROWS)], '');

  it('tells sections apart and guesses what each is', () => {
    expect(draft.name).toBe('Fiche de signalement');
    expect(draft.signature).toEqual(['Fiche de signalement', 'Références']);
    expect(draft.sections.map((s) => [s.title, s.kind, s.startsWith])).toEqual([
      ['Références', 'document', 'Référence'],
      ['Faits signalés', 'block', 'Code'],
      ['Personne(s) concernée(s)', 'block', 'Nom'],
      // Empty here, but opened by the label of the blocks above.
      ['Personnes mises en cause', 'block', 'Nom'],
      ['Objets', 'list', ''],
      ['Récit', 'text', ''],
    ]);
    expect(draft.empty).toEqual(['Non renseigné']);
  });

  it('names blocks after a field with letters and their date, and finds periods and dates', () => {
    const faits = draft.sections[1];
    expect(faits.nameTemplate).toBe('{Qualification} {Période|date}');
    expect(faits.fields.map((f) => [f.label, f.type])).toEqual([
      ['Code', 'text'],
      ['Qualification', 'text'],
      ['Période', 'event'],
      ['Commune', 'text'],
    ]);
    expect(draft.sections[0].fields.find((f) => f.label === 'Date de la fiche')?.type).toBe('date');
    expect(draft.sections[2].tag).toBe('Personne concernée');
    // A date of birth is not part of a name, a period is.
    expect(draft.sections[2].nameTemplate).toBe('{Nom}');
  });

  it('gives a model that reads the document', () => {
    const { model, dropped } = normalizeFormModel(draftToRaw(draft));
    expect(dropped).toEqual([]);
    const r = readForm([page(ROWS)], model!);
    expect(r.blocks.map((b) => b.sectionId)).toEqual(['faits-signales', 'faits-signales', 'personne-s-concernee-s', 'objets']);
    expect(r.document.map((v) => v.text)).toEqual(['FS-2026-0417', '06/02/2026']);
  });

  it('comes back from a saved model unchanged, with the labels it lacks offered unused', () => {
    const raw = draftToRaw(draft);
    const model = normalizeFormModel(raw).model!;
    const back = draftFromModel(model);
    expect(normalizeFormModel(draftToRaw(back)).model).toEqual(model);
    // Back in the editor, the document's fields return to their section.
    const shown = withDetected(back, draft);
    expect(shown.header).toEqual([]);
    expect(shown.sections[0]).toMatchObject({ kind: 'document', fields: [{ label: 'Référence' }, { label: 'Date de la fiche' }] });
    expect(normalizeFormModel(draftToRaw(shown)).model).toEqual(model);
    back.sections[1].fields = back.sections[1].fields.filter((f) => f.label !== 'Commune');
    const merged = withDetected(back, draft);
    expect(merged.sections[1].fields.at(-1)).toMatchObject({ label: 'Commune', type: 'skip' });
  });
});

describe('draftFromModel', () => {
  it('keeps a role kept as value and the other wordings of the label opening blocks', () => {
    const model = normalizeFormModel({
      name: 'Extrait',
      signature: ['Extrait'],
      sections: [
        { id: 'societe', title: 'Société', block: { startsWith: 'Dénomination', element: { tag: null, label: '{Dénomination}' }, fields: [{ label: 'Dénomination', property: 'Dénomination' }] } },
        {
          id: 'dirigeants',
          title: 'Dirigeants',
          block: {
            startsWith: ['Président', 'Gérant'],
            element: { tag: null, label: '{Nom}' },
            fields: [{ label: ['Président', 'Gérant'], property: 'Qualité', labelIsValue: true }, { label: 'Nom', property: 'Nom' }],
            links: [{ to: 'societe', label: '{Qualité} de' }],
          },
        },
      ],
    }).model!;
    expect(normalizeFormModel(draftToRaw(draftFromModel(model))).model).toEqual(model);
  });
});

describe('lines of the page qualified in the editor', () => {
  const base: FormDraft = {
    id: 'fiche',
    name: 'Fiche',
    signature: ['Fiche'],
    empty: [],
    documentLink: '',
    header: [{ label: 'Référence', property: 'Référence', type: 'text' }],
    sections: [
      { id: 'personnes', title: 'Personnes', kind: 'document', fields: [{ label: 'Profession', property: 'Profession', type: 'skip' }], startsWith: '', tag: '', nameTemplate: '', links: [] },
      { id: 'recit', title: 'Récit', kind: 'text', fields: [], startsWith: '', tag: '', nameTemplate: '', links: [] },
    ],
  };
  const reread = (d: FormDraft) => normalizeFormModel(draftToRaw(d)).model!;

  it('takes the label of a "Label : value" line, and a beginning without the digits to ignore', () => {
    expect(labelOfLine('Service : Brigade fictive')).toBe('Service');
    expect(labelOfLine('Capital social')).toBe('Capital social');
    expect(labelOfLine('Heure 12:30')).toBe('Heure 12:30');
    expect(ignoredStart('R.C.S. Niort - 18/10/2026 09:12:44')).toBe('R.C.S. Niort -');
    expect(ignoredStart('2026-0417')).toBe('2026-0417');
  });

  it('adds a label before the first title to the fields of the document', () => {
    const d = applyLineAction(base, { text: 'Service : Brigade fictive', sectionId: null }, 'label');
    expect(d.header.map((f) => f.label)).toEqual(['Référence', 'Service']);
    // Profession, listed unused, is offered unchecked.
    expect(reread(d).documentFields.map((f) => `${f.labels[0]}${f.unchecked ? ' (décoché)' : ''}`)).toEqual(['Référence', 'Service', 'Profession (décoché)']);
  });

  it('takes the label the reader told from its value', () => {
    const d = applyLineAction(base, { text: 'Capital social 20 000,00 Euros', label: 'Capital social', sectionId: null }, 'label');
    expect(d.header.map((f) => f.label)).toEqual(['Référence', 'Capital social']);
  });

  it('turns on a field listed unused instead of adding it twice', () => {
    const d = applyLineAction(base, { text: 'Profession', sectionId: 'personnes' }, 'label');
    expect(d.sections[0].fields).toEqual([{ label: 'Profession', property: 'Profession', type: 'text' }]);
  });

  it('makes a section of blocks from the label that opens them', () => {
    const d = applyLineAction(base, { text: 'Nom', sectionId: 'personnes' }, 'opensBlock');
    expect(d.sections[0]).toMatchObject({ kind: 'block', startsWith: 'Nom', tag: 'Personnes', nameTemplate: '{Nom}' });
    expect(reread(d).sections[0].block?.startsWith).toEqual(['Nom']);
    expect(lineActions({ text: 'Nom', sectionId: null }, base)).not.toContain('opensBlock');
    expect(lineActions({ text: 'Nom', sectionId: 'personnes' }, { ...base, layout: 'columns' })).toContain('opensBlock');
    expect(lineActions({ text: 'Nom', sectionId: 'personnes' }, { ...base, layout: 'positional' })).not.toContain('opensBlock');
  });

  it('adds a section after the one the line lies in, once', () => {
    const d = applyLineAction(base, { text: 'Objets :', sectionId: 'personnes' }, 'title');
    expect(d.sections.map((s) => s.title)).toEqual(['Personnes', 'Objets', 'Récit']);
    expect(applyLineAction(d, { text: 'OBJETS', sectionId: null }, 'title')).toBe(d);
  });

  it('adds a text of the first page to the signature, offered on the first page only', () => {
    const d = applyLineAction({ ...base, signature: [] }, { text: ' Fiche de démonstration ', sectionId: null, page: 1 }, 'signature');
    expect(d.signature).toEqual(['Fiche de démonstration']);
    expect(applyLineAction(d, { text: 'FICHE DE DÉMONSTRATION', sectionId: null, page: 1 }, 'signature')).toBe(d);
    expect(lineActions({ text: 'x', sectionId: null, page: 1 }, base)).toContain('signature');
    expect(lineActions({ text: 'x', sectionId: null, page: 2 }, base)).not.toContain('signature');
  });

  it('reads the document with a draft that has neither name nor signature yet, not saved as such', () => {
    const bare = { ...base, name: '', signature: [] };
    expect(normalizeFormModel(draftToRaw(bare)).model).toBeNull();
    expect(readableModel(bare)?.documentFields.filter((f) => !f.unchecked).map((f) => f.labels[0])).toEqual(['Référence']);
  });

  it('lists the texts taken from the document that the model would export, each removable', () => {
    let d = applyLineAction(base, { text: 'Camille ARNOUX', sectionId: null, page: 1 }, 'signature');
    d = applyLineAction(d, { text: '12 rue des Tilleuls', sectionId: null }, 'ignore');
    d = applyLineAction(d, { text: 'Villefictive', sectionId: 'personnes' }, 'label');
    d = applyLineAction(d, { text: 'Objets', sectionId: null }, 'title');
    d = applyLineAction(d, { text: 'Profession', sectionId: 'personnes' }, 'label');
    expect(pageTexts(d).map((p) => `${p.kind}:${p.text}`)).toEqual(['signature:Camille ARNOUX', 'ignore:12 rue des Tilleuls', 'label:Villefictive', 'title:Objets', 'label:Profession']);
    expect(draftToRaw(d).fromPage).toBeUndefined();

    const removed = pageTexts(d).reduce(withoutPageText, d);
    expect(pageTexts(removed)).toEqual([]);
    expect(removed.signature).toEqual(['Fiche']);
    expect(removed.ignore).toEqual([]);
    expect(removed.sections.map((s) => s.title)).toEqual(['Personnes', 'Récit']);
    expect(removed.sections[0].fields).toEqual([]);
  });

  it('lists what a draft made from the document copied from it, not what the model already had', () => {
    const detected: FormDraft = {
      ...base,
      empty: ['Non renseigné'],
      header: [...base.header, { label: 'Tél : 06 12 34 56 78', property: 'Tél : 06 12 34 56 78', type: 'text' }, { label: '', property: 'Date', type: 'date', template: '{Jour}/{Mois}' }],
    };
    const fresh = withDocumentTexts(detected, detected);
    expect(pageTexts(fresh).map((p) => `${p.kind}:${p.text}`)).toEqual([
      'signature:Fiche', 'empty:Non renseigné', 'title:Personnes', 'title:Récit', 'label:Référence', 'label:Tél : 06 12 34 56 78', 'label:Profession',
    ]);
    // Profession was already the model's: not listed again.
    const changed = withDocumentTexts(detected, detected, base);
    expect(pageTexts(changed).map((p) => `${p.kind}:${p.text}`)).toEqual(['empty:Non renseigné', 'label:Tél : 06 12 34 56 78']);
    expect(withDocumentTexts(base, base, base)).toBe(base);
  });

  it('no longer lists a text the user changed, still lists one turned off (it stays in the model, offered unchecked)', () => {
    let d = applyLineAction(base, { text: 'Édité le 06/02/2026', sectionId: null }, 'ignore');
    d = applyLineAction(d, { text: 'Service', sectionId: null }, 'label');
    d = { ...d, ignore: ['Édité'], header: d.header.map((f) => (f.label === 'Service' ? { ...f, type: 'skip' as const } : f)) };
    expect(pageTexts(d)).toEqual([{ kind: 'label', text: 'Service' }]);
    expect(pageTexts(withoutPageText(d, pageTexts(d)[0]))).toEqual([]);
    // A form read from its positions does not export what is turned off.
    expect(pageTexts({ ...d, layout: 'positional' })).toEqual([]);
  });

  it('keeps the beginnings to ignore in the model, once', () => {
    const d = applyLineAction(applyLineAction(base, { text: 'Édité le 06/02/2026', sectionId: null }, 'ignore'), { text: 'édité le 07/02/2026', sectionId: null }, 'ignore');
    expect(d.ignore).toEqual(['Édité le']);
    expect(reread(d).ignore).toEqual(['Édité le']);
    expect(draftFromModel(reread(d)).ignore).toEqual(['Édité le']);
  });
});

describe('texts of the page the model already reads', () => {
  const field = (label: string): FormDraft['header'][number] => ({ label, property: label, type: 'text' });
  const draft: FormDraft = {
    id: 'fiche',
    name: 'Fiche',
    signature: ['Fiche'],
    empty: [],
    documentLink: '',
    header: [field('Référence')],
    sections: [
      { id: 'faits', title: 'Faits', kind: 'block', fields: [field('Qualification'), field('Commune')], startsWith: 'Qualification', tag: 'Fait', nameTemplate: '{Qualification}', links: [] },
      { id: 'personnes', title: 'Personnes', kind: 'document', fields: [field('Nom')], startsWith: '', tag: '', nameTemplate: '', links: [{ to: 'faits', label: 'concernée par' }] },
    ],
    fromPage: [{ kind: 'title', text: 'Faits' }],
  };
  const mark = (role: 'title' | 'label' | 'value', sectionId: string | null, label?: string) => ({ page: 1, start: 0, end: 1, text: label ?? 'x', role, sectionId, ...(label ? { label } : {}) });

  it('offers what fits the text', () => {
    expect(markActions(mark('title', 'faits'), draft)).toEqual(['notTitle']);
    expect(markActions(mark('label', 'faits', 'Qualification'), draft)).toEqual(['notOpens', 'skip']);
    expect(markActions(mark('label', 'faits', 'Commune'), draft)).toEqual(['opens', 'name', 'addName', 'skip']);
    expect(markActions(mark('value', 'faits', 'Commune'), draft)).toEqual(['name', 'addName', 'empty', 'title', 'skip']);
    expect(markActions(mark('label', 'personnes', 'Nom'), draft)).toEqual(['opens', 'skip']);
    expect(markActions(mark('value', null, 'Référence'), draft)).toEqual(['empty', 'title', 'skip']);
    expect(markActions(mark('label', 'faits', 'Pays'), draft)).toEqual(['label', 'opensBlock']);
  });

  it('removes a section whose title is none, with what pointed to it', () => {
    const d = applyMarkAction(draft, mark('title', 'faits'), 'notTitle');
    expect(d.sections.map((s) => s.id)).toEqual(['personnes']);
    expect(d.sections[0].links).toEqual([]);
    expect(d.fromPage).toEqual([]);
  });

  it('starts a new element at a label, or no longer', () => {
    const d = applyMarkAction(draft, mark('label', 'personnes', 'Nom'), 'opens');
    expect(d.sections[1]).toMatchObject({ kind: 'block', startsWith: 'Nom', tag: 'Personnes', nameTemplate: '{Nom}' });
    expect(applyMarkAction(draft, mark('label', 'faits', 'Qualification'), 'notOpens').sections[0]).toMatchObject({ kind: 'document', startsWith: '' });
    expect(applyMarkAction({ ...draft, layout: 'columns' }, mark('label', 'faits', 'Qualification'), 'notOpens').sections[0]).toMatchObject({ kind: 'block', startsWith: '' });
  });

  it('names the element from the field of the clicked text, never from the text', () => {
    const value = { ...mark('value', 'faits', 'Commune'), text: 'Villefictive' };
    expect(applyMarkAction(draft, value, 'name').sections[0].nameTemplate).toBe('{Commune}');
    expect(applyMarkAction(draft, value, 'addName').sections[0].nameTemplate).toBe('{Qualification} {Commune}');
  });

  it('takes a value as the title it is', () => {
    const d = applyMarkAction(draft, { ...mark('value', 'faits', 'Commune'), text: 'Commune Suites données' }, 'title', 'Suites données');
    expect(d.sections.map((s) => s.title)).toEqual(['Faits', 'Suites données', 'Personnes']);
    expect(pageTexts(d).map((p) => p.text)).toContain('Suites données');
  });

  it('keeps a value read as empty for review, and turns a field off', () => {
    const d = applyMarkAction(draft, mark('value', 'faits', 'Commune'), 'empty', ' Non  renseigné ');
    expect(d.empty).toEqual(['Non renseigné']);
    expect(pageTexts(d).map((p) => p.kind)).toContain('empty');
    expect(applyMarkAction(draft, mark('label', 'faits', 'Commune'), 'skip').sections[0].fields[1].type).toBe('skip');
    expect(applyMarkAction(draft, mark('value', null, 'Référence'), 'skip').header[0].type).toBe('skip');
  });
});

describe('a model built from examples', () => {
  const field = (label: string, type: FormDraft['header'][number]['type'] = 'text'): FormDraft['header'][number] => ({ label, property: label, type });
  const detected: FormDraft = {
    id: 'fiche',
    name: 'Fiche',
    signature: ['Fiche'],
    empty: ['Non renseigné'],
    documentLink: '',
    header: [field('Référence')],
    sections: [
      { id: 'faits', title: 'Faits', kind: 'block', fields: [field('Qualification'), field('Période', 'event'), field('Commune')], startsWith: 'Qualification', tag: 'Faits', nameTemplate: '{Qualification} {Période|date}', links: [] },
      { id: 'suites', title: 'Suites', kind: 'document', fields: [field('Mesure'), field('Délai', 'event')], startsWith: '', tag: '', nameTemplate: '', links: [] },
    ],
  };
  const blank = blankDraft(detected);
  const mark = (sectionId: string | null, label: string, role: 'value' | 'label' = 'value') => ({ page: 1, start: 0, end: 1, text: 'x', role, sectionId, label });

  it('starts with nothing kept, and reads nothing', () => {
    expect(blank.sections.map((s) => `${s.kind}:${s.startsWith}:${s.nameTemplate}`)).toEqual(['text::', 'text::']);
    expect([...blank.header, ...blank.sections.flatMap((s) => s.fields)].every((f) => f.type === 'skip')).toBe(true);
    const model = readableModel(blank)!;
    // Nothing is checked: what the form holds is offered unchecked only.
    expect(model.documentFields.every((f) => f.unchecked)).toBe(true);
    expect(model.sections.every((s) => !s.block)).toBe(true);
    expect(blank.empty).toEqual(['Non renseigné']);
  });

  it('offers an element or a property for a text not kept yet, nothing once it is', () => {
    expect(exampleActions(mark('faits', 'Commune'), blank)).toEqual(['element', 'property']);
    expect(exampleActions(mark(null, 'Référence'), blank)).toEqual(['element', 'property']);
    const d = applyExample(blank, detected, mark('faits', 'Qualification'), 'element');
    expect(exampleActions(mark('faits', 'Qualification'), d)).toEqual([]);
    expect(exampleActions(mark('faits', 'Commune'), d)).toEqual(['addName', 'property']);
  });

  it('makes elements of a section from the text that names one, starting where the first reading saw them start', () => {
    const d = applyExample(blank, detected, mark('faits', 'Commune'), 'element');
    expect(d.sections[0]).toMatchObject({ kind: 'block', startsWith: 'Qualification', tag: 'Faits', nameTemplate: '{Commune}' });
    expect(d.sections[0].fields.map((f) => f.type)).toEqual(['skip', 'skip', 'text']);
    const named = applyExample(d, detected, mark('faits', 'Qualification'), 'addName');
    expect(named.sections[0].nameTemplate).toBe('{Commune} {Qualification}');
    expect(readableModel(named)!.sections[0].block?.fields.map((f) => `${f.labels[0]}${f.unchecked ? ' (décoché)' : ''}`)).toEqual(['Qualification', 'Période (décoché)', 'Commune']);
  });

  it('keeps a property with the type the first reading gave it', () => {
    const d = applyExample(applyExample(blank, detected, mark('faits', 'Commune'), 'element'), detected, mark('faits', 'Période'), 'property');
    expect(d.sections[0].fields[1].type).toBe('event');
    const doc = applyExample(blank, detected, mark('suites', 'Délai'), 'property');
    expect(doc.sections[1]).toMatchObject({ kind: 'document' });
    expect(doc.sections[1].fields[1].type).toBe('date');
    expect(applyExample(blank, detected, mark(null, 'Référence'), 'property').header[0].type).toBe('text');
  });

  it('starts an element at the first label of a section read line by line, when the first reading saw no element there', () => {
    const d = applyExample(blank, detected, mark('suites', 'Délai'), 'element');
    expect(d.sections[1]).toMatchObject({ kind: 'block', startsWith: 'Mesure', nameTemplate: '{Délai}' });
    expect(d.sections[1].fields[1].type).toBe('event');
    expect(applyExample({ ...blank, layout: 'columns' }, detected, mark('suites', 'Délai'), 'element').sections[1].startsWith).toBe('');
  });
});

describe('an element described before the first title', () => {
  const field = (label: string): FormDraft['header'][number] => ({ label, property: label, type: 'text' });
  const detected: FormDraft = {
    id: 'fiche', name: 'Fiche', signature: ['Fiche'], empty: [], documentLink: '',
    header: [field('Nom'), field('Adresse'), field('Référence')],
    sections: [{ id: 'suites', title: 'Suites', kind: 'document', fields: [field('Mesure')], startsWith: '', tag: '', nameTemplate: '', links: [] }],
  };
  const blank = blankDraft(detected);
  const mark = (label: string, role: 'value' | 'label' = 'value') => ({ page: 1, start: 0, end: 1, text: 'x', role, sectionId: null, label });

  it('makes a section of the start of the document, with the fields not kept before the first title', () => {
    const kept = applyExample(blank, detected, mark('Référence'), 'property');
    expect(kept.sections.map((s) => s.id)).toEqual(['suites']);
    const d = applyExample(kept, detected, mark('Nom'), 'element');
    expect(d.sections[0]).toMatchObject({ id: 'debut', fromStart: true, title: '', kind: 'block', startsWith: 'Nom', nameTemplate: '{Nom}' });
    expect(d.sections[0].fields.map((f) => `${f.label}:${f.type}`)).toEqual(['Nom:text', 'Adresse:skip']);
    // What was kept for the document stays the document's.
    expect(d.header.map((f) => f.label)).toEqual(['Référence']);
    expect(exampleActions(mark('Adresse'), d)).toEqual(['addName', 'property']);
    expect(applyExample(d, detected, mark('Adresse'), 'property').sections[0].fields[1].type).toBe('text');
  });

  it('goes through the model file and back', () => {
    const d = applyExample(blank, detected, mark('Nom'), 'element');
    const model = readableModel(d)!;
    expect(model.sections[0]).toMatchObject({ id: 'debut', titles: [], fromStart: true });
    expect(model.sections[0].block?.startsWith).toEqual(['Nom']);
    expect(draftFromModel(model).sections[0]).toMatchObject({ id: 'debut', fromStart: true, title: '', kind: 'block' });
    expect(pageTexts(withDocumentTexts(d, d)).some((p) => p.kind === 'title' && !p.text)).toBe(false);
  });
});

describe('a model from the highlights of a document', () => {
  const field = (label: string, type: FormDraft['header'][number]['type'] = 'text'): FormDraft['header'][number] => ({ label, property: label, type });
  const detected: FormDraft = {
    id: 'registre', name: 'Registre', signature: ['Registre'], empty: [], documentLink: '', header: [field('Siège')],
    sections: [
      { id: 'associes', title: 'Associés', kind: 'block', fields: [field('Nom'), field('Adresse'), field('Entrée', 'event'), field('Parts')], startsWith: 'Nom', tag: 'Associés', nameTemplate: '{Nom}', links: [] },
      { id: 'suites', title: 'Suites', kind: 'document', fields: [field('Mesure')], startsWith: '', tag: '', nameTemplate: '', links: [] },
    ],
  };
  // Texts of the page: [start, end) by tens.
  const value = (start: number, sectionId: string | null, label: string) => ({ page: 1, start, end: start + 8, text: 'x', role: 'value' as const, sectionId, label });
  const marks = [
    value(0, null, 'Siège'),
    { page: 1, start: 10, end: 14, text: 'Nom :', role: 'label' as const, sectionId: 'associes', label: 'Nom' },
    value(20, 'associes', 'Nom'), value(30, 'associes', 'Adresse'), value(40, 'associes', 'Adresse'), value(50, 'associes', 'Entrée'), value(60, 'associes', 'Parts'),
    value(70, 'associes', 'Nom'),
    value(80, 'suites', 'Mesure'),
    { page: 1, start: 90, end: 98, text: 'REG-42', role: 'unread' as const, sectionId: 'suites', answers: 'Numéro' },
    { page: 1, start: 100, end: 108, text: 'Texte libre', role: 'unread' as const, sectionId: 'suites' },
  ];
  const at = (start: number, kind: 'element' | 'property' | 'event', extra: object = {}) => ({ page: 1, start, end: start + 8, kind, ...extra });

  it('keeps what was highlighted, with the tag, the property names and the types the user chose', () => {
    const { draft, placed, unplaced } = draftFromHighlights(detected, marks, [
      at(30, 'property', { property: 'Domicile' }),
      at(20, 'element', { tag: 'Personne' }),
      at(50, 'event'),
      at(60, 'property', { property: 'Parts', type: 'number' }),
    ]);
    expect([placed, unplaced]).toEqual([4, 0]);
    expect(draft.sections[0]).toMatchObject({ kind: 'block', startsWith: 'Nom', tag: 'Personne', nameTemplate: '{Nom}' });
    expect(draft.sections[0].fields.map((f) => `${f.label}>${f.property}:${f.type}`)).toEqual(['Nom>Nom:text', 'Adresse>Domicile:text', 'Entrée>Entrée:event', 'Parts>Parts:number']);
    expect(draft.sections[1].kind).toBe('text');
    expect(draft.header[0].type).toBe('skip');
  });

  it('takes a second element of the section for what it is: one more of the same', () => {
    const { draft, placed } = draftFromHighlights(detected, marks, [at(20, 'element', { tag: 'Personne' }), at(70, 'element', { tag: 'Société' })]);
    expect(placed).toBe(2);
    expect(draft.sections[0]).toMatchObject({ tag: 'Personne', nameTemplate: '{Nom}' });
  });

  it('names an element by every information its highlight covers', () => {
    const { draft } = draftFromHighlights(detected, marks, [{ page: 1, start: 20, end: 38, kind: 'element' }]);
    expect(draft.sections[0].nameTemplate).toBe('{Nom} {Adresse}');
  });

  it('gives the document what is highlighted where no element is', () => {
    const { draft } = draftFromHighlights(detected, marks, [at(0, 'property', { property: 'Siège social' }), at(80, 'property'), at(90, 'property', { property: 'Numéro de registre' })]);
    expect(draft.header[0]).toMatchObject({ property: 'Siège social', type: 'text' });
    expect(draft.sections[1]).toMatchObject({ kind: 'document' });
    // A text the first reading did not understand, given its label by the page.
    expect(draft.sections[1].fields.map((f) => `${f.label}>${f.property}:${f.type}`)).toEqual(['Mesure>Mesure:text', 'Numéro>Numéro de registre:text']);
    expect(pageTexts(draft).map((p) => p.text)).toContain('Numéro');
  });

  it('sends to its element a property written outside the section of that element', () => {
    const { draft } = draftFromHighlights(detected, marks, [
      at(0, 'property', { property: 'Siège', target: 'el-1' }),
      at(20, 'element', { target: 'el-1' }),
      at(30, 'property', { property: 'Domicile', target: 'el-1' }),
      at(80, 'property', { property: 'Mesure', target: 'el-doc' }),
    ]);
    expect(draft.header[0]).toMatchObject({ property: 'Siège', addTo: 'associes' });
    // In its own section, or belonging to another element (the one carrying the document): where it is.
    expect(draft.sections[0].fields[1].addTo).toBeUndefined();
    expect(draft.sections[1].fields[0].addTo).toBeUndefined();
    const model = normalizeFormModel(draftToRaw(draft));
    expect(model.dropped).toEqual([]);
    expect(model.model!.documentFields[0]).toMatchObject({ property: 'Siège', addTo: 'associes' });
  });

  it('counts the highlights no label was found for', () => {
    const { draft, placed, unplaced } = draftFromHighlights(detected, marks, [at(100, 'property'), at(200, 'element')]);
    expect([placed, unplaced]).toEqual([0, 2]);
    expect(draft.sections.every((s) => s.kind === 'text')).toBe(true);
  });
});
