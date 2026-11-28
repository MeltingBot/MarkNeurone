// ─── Form model editor ───────────────────────────────────────
//
// Replaces the form panel while a model is built on the open document. The
// page is where the model is built: it frames the sections and the elements
// the model finds, and any text can be clicked to say what it is. The panel
// shows what the model will create (each section with its elements as they
// are read, each field with a value of the document) and what does not hold
// together. What tells the reader how to read is kept apart, under
// "Reading".

import type * as ReactTypes from 'react';
import { getHostAPI } from '../hostAPI.ts';
import { I18N_NS } from '../constants.ts';
import { foldLabel, type FormModel, type ModelIssue } from '../core/formModel.ts';
import type { FormReading, ValueAnchor } from '../core/formReader.ts';
import type { FormCheck } from '../core/formChecks.ts';
import { blockDraft } from '../core/formSession.ts';
import { nameFields, pageTexts, withoutPageText, type DraftField, type DraftFieldType, type DraftSection, type DraftSectionKind, type FormDraft, type PageText } from '../core/formDraft.ts';
import type { ZnTagSet } from '../services/znTypes.ts';
import { TagSetPicker } from './TagSetPicker.tsx';
import * as S from './znStyles.ts';

interface Props {
  draft: FormDraft;
  onChange: (draft: FormDraft) => void;
  /** The draft as the document is read with, and what it reads. */
  model: FormModel | null;
  reading: FormReading | null;
  issues: ModelIssue[];
  /** What does not hold together on the open document. */
  checks: FormCheck[];
  onNextUnread: () => void;
  /** A field hovered: its values are shown on the page. Section null: a field of the document. */
  onHoverField: (field: { sectionId: string | null; label: string } | null) => void;
  /** Section open in the editor ('__header' before the first title); `n` tells a new request from the page. */
  focus: { sectionId: string; n: number } | null;
  onFocus: (sectionId: string | null) => void;
  /** Shows a place of the document. */
  onGoTo: (at: ValueAnchor) => void;
  canSave: boolean;
  onSave: () => void;
  onExport: () => void;
  onClose: () => void;
  onCollapse: () => void;
}

function host() {
  const api = getHostAPI();
  const React = api.React as typeof ReactTypes;
  const t = (key: string, opts?: Record<string, unknown>) => api.i18n.t(key, { ns: I18N_NS, ...opts });
  return { api, React, h: React.createElement, t };
}

const KINDS: DraftSectionKind[] = ['block', 'document', 'list', 'text', 'note'];
const LIST_SEPARATOR = ' ; ';
const splitList = (s: string) => s.split(';').map((x) => x.trim()).filter(Boolean);
const HEADER = '__header';
const SETTINGS = '__settings';
/** Elements of a section listed before "and n more". */
const MAX_LISTED = 6;

const sameLabel = (f: DraftField, label: string) => [f.label, ...(f.aliases ?? [])].some((l) => foldLabel(l) === foldLabel(label));

/** A value of the document for a field, to show what the field reads. */
function sampleOf(reading: FormReading | null, sectionId: string | null, f: DraftField): string {
  if (!reading || !f.label) return '';
  const pool = sectionId === null ? reading.document : reading.blocks.filter((b) => b.sectionId === sectionId).flatMap((b) => b.values);
  return pool.find((v) => sameLabel(f, v.label) || v.field?.labels.some((l) => sameLabel(f, l)))?.text ?? '';
}

/**
 * The informations a section keeps, each on one line as it will be created:
 * the property and a value of the document. A line opens on its settings
 * (label as printed, name of the property, type). Those not kept stay
 * listed apart, to be turned on.
 */
function FieldRows(p: { fields: DraftField[]; allowEvent: boolean; sample: (f: DraftField) => string; onChange: (fields: DraftField[]) => void; onHover: (label: string | null) => void }) {
  const { api, React, h, t } = host();
  const [open, setOpen] = React.useState<number | null>(null);
  const [showOff, setShowOff] = React.useState(false);
  const typesOf = (f: DraftField): DraftFieldType[] =>
    f.type === 'checks' ? ['checks', 'skip']
      : f.template !== undefined ? ['text', 'date', 'number', 'boolean', 'skip']
        : p.allowEvent ? ['text', 'date', 'number', 'boolean', 'event', 'read', 'skip'] : ['text', 'date', 'number', 'boolean', 'read', 'skip'];
  const setAt = (i: number, patch: Partial<DraftField>) => p.onChange(p.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const off = p.fields.map((f, i) => ({ f, i })).filter(({ f }) => f.type === 'skip');
  const row = (f: DraftField, i: number) => {
    const composed = f.template !== undefined;
    const sample = composed ? f.template ?? '' : p.sample(f);
    const opened = open === i;
    return h('div', { key: `${f.label}-${i}`, className: 'rounded border border-border-default', onMouseEnter: () => p.onHover(f.label), onMouseLeave: () => p.onHover(null) },
      h('div', { className: 'flex items-center gap-1 pl-2 pr-1 py-1' },
        h('button', { type: 'button', onClick: () => setOpen(opened ? null : i), 'aria-expanded': opened, className: 'flex-1 min-w-0 flex items-baseline gap-2 text-left' },
          h('span', { className: `text-xs font-medium truncate shrink-0 max-w-[55%] ${f.type === 'read' ? 'text-text-tertiary' : 'text-text-primary'}`, title: f.property || f.label }, f.property || f.label || t('model_composed')),
          h('span', { className: 'text-xs text-text-tertiary truncate min-w-0', title: sample }, sample)),
        f.type !== 'text' ? h('span', { className: `${S.TYPE_BADGE} shrink-0` }, t(`model_type_${f.type}`)) : null,
        h('button', {
          type: 'button',
          onClick: () => (composed ? p.onChange(p.fields.filter((_, j) => j !== i)) : setAt(i, { type: 'skip' })),
          title: t('model_line_skip'),
          'aria-label': t('model_line_skip'),
          className: `${S.ICON_BUTTON_DANGER} shrink-0`,
        }, h(api.icons.X, { size: 12 }))),
      opened
        ? h('div', { className: 'px-2 pb-2 space-y-1.5 border-t border-border-default pt-2' },
            composed
              ? h('input', {
                  className: S.INPUT_COMPACT,
                  value: f.template,
                  placeholder: '{Jour}/{Mois}/{Année}',
                  'aria-label': t('model_template'),
                  title: t('model_template'),
                  onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => setAt(i, { template: e.target.value }),
                })
              : h('div', { className: `${S.HINT} break-words` }, f.label),
            h('div', { className: 'flex items-center gap-1' },
              h('div', { className: 'flex-1 min-w-0' }, h('input', {
                className: S.INPUT_COMPACT,
                value: f.property,
                disabled: f.type === 'read' || f.type === 'event',
                'aria-label': t('model_property'),
                title: t('model_property'),
                onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => setAt(i, { property: e.target.value }),
              })),
              h('div', { className: 'w-28 shrink-0' }, h('select', {
                className: S.INPUT_COMPACT,
                value: f.type,
                'aria-label': t('model_type'),
                onChange: (e: ReactTypes.ChangeEvent<HTMLSelectElement>) => setAt(i, { type: e.target.value as DraftFieldType }),
              }, typesOf(f).map((ty) => h('option', { key: ty, value: ty }, t(`model_type_${ty}`)))))))
        : null);
  };
  return h('div', { className: 'space-y-1' },
    p.fields.map((f, i) => (f.type === 'skip' ? null : row(f, i))),
    h('div', { className: 'flex flex-wrap gap-x-3 gap-y-1 pt-0.5' },
      off.length
        ? h('button', { type: 'button', onClick: () => setShowOff(!showOff), 'aria-expanded': showOff, className: 'text-xs text-text-tertiary hover:text-text-secondary hover:underline' }, t('model_skipped', { count: off.length }))
        : null,
      h('button', {
        type: 'button',
        onClick: () => {
          p.onChange([...p.fields, { label: '', property: '', type: 'text', template: '' }]);
          setOpen(p.fields.length);
        },
        className: 'text-xs text-accent hover:underline',
      }, t('model_add_composed'))),
    showOff
      ? h('div', { className: 'space-y-0.5' },
          off.map(({ f, i }) =>
            h('button', {
              key: `${f.label}-${i}`,
              type: 'button',
              onClick: () => {
                setAt(i, { type: 'text' });
                setOpen(i);
              },
              onMouseEnter: () => p.onHover(f.label),
              onMouseLeave: () => p.onHover(null),
              title: t('model_line_label'),
              className: 'w-full flex items-center gap-1.5 text-left text-xs text-text-tertiary hover:text-text-primary hover:bg-bg-secondary rounded px-1 py-0.5',
            },
              h(api.icons.Plus, { size: 12, className: 'shrink-0' }),
              h('span', { className: 'truncate' }, f.property || f.label))))
      : null);
}

/**
 * The name of a section's elements, made of its fields: one chip per field,
 * removed by its cross, added from the list. A name written by hand with
 * other text between the fields keeps its text field.
 */
function NameBuilder(p: { template: string; fields: DraftField[]; onChange: (template: string) => void }) {
  const { api, h, t } = host();
  const parts = [...p.template.matchAll(/\{([^}|]+)(\|date|\|line)?\}/g)].map((m) => ({ label: m[1].trim(), filter: m[2] ?? '' }));
  const plain = p.template.replace(/\{[^}]*\}/g, '').trim() === '';
  if (!plain) return h('input', { className: S.INPUT, value: p.template, 'aria-label': t('model_name'), onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => p.onChange(e.target.value) });
  const write = (list: typeof parts) => p.onChange(list.map((x) => `{${x.label}${x.filter}}`).join(' '));
  const free = p.fields.filter((f) => f.label && f.type !== 'skip' && f.type !== 'checks' && f.template === undefined && !nameFields(p.template).some((u) => sameLabel(f, u)));
  return h('div', { className: 'flex flex-wrap items-center gap-1' },
    parts.map((x, i) =>
      h('span', { key: `${x.label}-${i}`, className: 'inline-flex items-center gap-1 pl-2 pr-1 py-0.5 text-xs rounded border border-border-default bg-bg-secondary text-text-primary max-w-full' },
        h('span', { className: 'truncate', title: x.label }, x.filter ? `${x.label} (${t(`model_name_${x.filter.slice(1)}`)})` : x.label),
        h('button', { type: 'button', onClick: () => write(parts.filter((_, j) => j !== i)), title: t('model_review_remove'), 'aria-label': t('model_review_remove'), className: S.ICON_BUTTON_DANGER },
          h(api.icons.X, { size: 10 })))),
    free.length
      ? h('div', { className: 'w-32' }, h('select', {
          className: S.INPUT_COMPACT,
          value: '',
          'aria-label': t('model_name_add'),
          onChange: (e: ReactTypes.ChangeEvent<HTMLSelectElement>) => {
            const f = free.find((x) => x.label === e.target.value);
            // A period in a name is told by its first date.
            if (f) write([...parts, { label: f.label, filter: f.type === 'event' ? '|date' : '' }]);
          },
        },
          h('option', { value: '' }, t('model_name_add')),
          free.map((f) => h('option', { key: f.label, value: f.label }, f.label))))
      : null);
}

function SectionBody(p: { draft: FormDraft; section: DraftSection; model: FormModel | null; reading: FormReading | null; tagSets: ZnTagSet[]; onChange: (s: DraftSection) => void; onHover: (label: string | null) => void; onGoTo: (at: ValueAnchor) => void }) {
  const { React, h, t } = host();
  const { section: s } = p;
  const set = (patch: Partial<DraftSection>) => p.onChange({ ...s, ...patch });
  const others = p.draft.sections.filter((o) => o.id !== s.id && (o.kind === 'block' || o.kind === 'list'));
  const blocks = p.reading && p.model?.sections.some((o) => o.id === s.id && o.block) ? p.reading.blocks.filter((b) => b.sectionId === s.id) : [];
  const openers = s.fields.filter((f) => f.label && f.type !== 'skip' && f.type !== 'checks' && f.template === undefined);
  // Read line by line, a label opens each element; in columns the section may hold one element only.
  const repeats = !p.draft.layout || p.draft.layout === 'columns';
  const [more, setMore] = React.useState(false);
  const kindSelect = h('div', { className: 'space-y-1' },
    h('label', { className: S.LABEL }, t('model_kind')),
    h('select', { className: S.INPUT, value: s.kind, onChange: (e: ReactTypes.ChangeEvent<HTMLSelectElement>) => set({ kind: e.target.value as DraftSectionKind }) },
      KINDS.map((k) => h('option', { key: k, value: k }, t(`model_kind_${k}`)))));
  const startSelect = s.kind === 'block' && repeats
    ? h('div', { className: 'space-y-1' },
        h('label', { className: S.LABEL }, t('model_starts_with')),
        h('select', { className: S.INPUT, value: s.startsWith, onChange: (e: ReactTypes.ChangeEvent<HTMLSelectElement>) => set({ startsWith: e.target.value }) },
          p.draft.layout === 'columns' || !s.startsWith ? h('option', { value: '' }, t('model_starts_none')) : null,
          openers.map((f) => h('option', { key: f.label, value: f.label }, f.label))))
    : null;
  const links = (s.kind === 'block' || s.kind === 'list') && others.length
    ? h('div', { className: 'space-y-1' },
        h('label', { className: S.LABEL }, t('form_links')),
        others.map((o) => {
          const link = s.links.find((l) => l.to === o.id);
          const setLink = (label: string | null) =>
            set({ links: label === null ? s.links.filter((l) => l.to !== o.id) : [...s.links.filter((l) => l.to !== o.id), { to: o.id, label }] });
          return h('div', { key: o.id, className: 'flex items-center gap-2' },
            h('input', {
              type: 'checkbox',
              checked: !!link,
              'aria-label': o.title,
              onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => setLink(e.target.checked ? t('model_link_default') : null),
            }),
            h('span', { className: 'text-xs text-text-primary truncate flex-1 min-w-0', title: o.title }, o.title),
            link
              ? h('div', { className: 'w-32 shrink-0' }, h('input', {
                  className: S.INPUT_COMPACT,
                  value: link.label,
                  'aria-label': t('model_link_label'),
                  onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => setLink(e.target.value),
                }))
              : null);
        }))
    : null;
  // What the section creates first; how it is read stays folded.
  return h('div', { className: 'space-y-3 pt-1' },
    blocks.length && p.model
      ? h('div', { className: 'space-y-0.5' },
          h('label', { className: S.LABEL }, t('model_found', { count: blocks.length })),
          blocks.slice(0, MAX_LISTED).map((b) => {
            const d = blockDraft(b, p.model!);
            return h('button', {
              key: b.index,
              type: 'button',
              onClick: () => p.onGoTo(d.nameAnchor),
              title: t('form_goto'),
              className: 'w-full flex items-baseline gap-2 text-left text-xs hover:bg-bg-secondary rounded px-1 py-0.5',
            },
              h('span', { className: 'text-text-tertiary shrink-0 tabular-nums' }, b.index + 1),
              h('span', { className: `truncate ${d.label ? 'text-text-primary' : 'text-warning'}` }, d.label || t('model_unnamed')));
          }),
          blocks.length > MAX_LISTED ? h('div', { className: `${S.HINT} px-1` }, t('model_found_more', { count: blocks.length - MAX_LISTED })) : null)
      : null,
    s.kind === 'block'
      ? h('div', { className: 'space-y-1' },
          h('label', { className: S.LABEL }, t('model_name')),
          h(NameBuilder, { template: s.nameTemplate, fields: s.fields, onChange: (nameTemplate: string) => set({ nameTemplate }) }))
      : null,
    s.kind === 'block' || s.kind === 'list'
      ? h('div', { className: 'space-y-1' },
          h('label', { className: S.LABEL }, t('field_tags')),
          h(TagSetPicker, { value: s.tag || null, tagSets: p.tagSets, allowNone: true, onChange: (tag: string | null) => set({ tag: tag ?? '' }) }))
      : null,
    s.kind === 'block' || s.kind === 'document'
      ? h('div', { className: 'space-y-1' },
          h('label', { className: S.LABEL }, t('model_fields')),
          h(FieldRows, {
            fields: s.fields,
            allowEvent: s.kind === 'block',
            sample: (f: DraftField) => sampleOf(p.reading, s.kind === 'document' ? null : s.id, f),
            onChange: (fields: DraftField[]) => set({ fields }),
            onHover: p.onHover,
          }))
      : null,
    h('button', { type: 'button', onClick: () => setMore(!more), 'aria-expanded': more, className: 'text-xs text-text-tertiary hover:text-text-secondary hover:underline' }, t('model_more')),
    more ? h('div', { className: 'space-y-3' }, kindSelect, startSelect, links) : null);
}

export function FormModelEditor(p: Props) {
  const { api, React, h, t } = host();
  const { draft } = p;
  const { ChevronDown, X } = api.icons;
  const tagSetMap = api.stores.useTagSetStore((st: { tagSets: Map<string, ZnTagSet> }) => st.tagSets);
  const tagSets: ZnTagSet[] = React.useMemo(() => api.stores.useTagSetStore.getState().getAll(), [tagSetMap]);
  /** One section open at a time: the one the page frames. */
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const openId = settingsOpen ? SETTINGS : p.focus?.sectionId ?? null;
  const toggle = (id: string) => {
    if (id === SETTINGS) {
      setSettingsOpen(!settingsOpen);
      return;
    }
    setSettingsOpen(false);
    p.onFocus(openId === id ? null : id);
  };
  const listRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!p.focus) return;
    setSettingsOpen(false);
    const id = p.focus.sectionId;
    // After the section opened.
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-section="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [p.focus?.n]);
  const hoverIn = (sectionId: string | null) => (label: string | null) => p.onHoverField(label ? { sectionId, label } : null);
  const set = (patch: Partial<FormDraft>) => p.onChange({ ...draft, ...patch });
  // Texts clicked on the page may be a name or an address: shown before the model leaves the editor.
  const taken: PageText[] = pageTexts(draft);
  const [reviewing, setReviewing] = React.useState<'save' | 'export' | null>(null);
  const review = (action: 'save' | 'export') => {
    // A second click, the list read, goes on.
    if (taken.length && reviewing !== action) {
      setReviewing(action);
      return;
    }
    setReviewing(null);
    if (action === 'save') p.onSave();
    else p.onExport();
  };
  const setSection = (s: DraftSection) => set({ sections: draft.sections.map((o) => (o.id === s.id ? s : o)) });
  const countOf = (s: DraftSection) => (p.reading ? p.reading.blocks.filter((b) => b.sectionId === s.id).length : 0);
  const issueText = (i: ModelIssue) => t(`form_issue_${i.reason}`, { section: i.section ?? t('form_document'), subject: i.subject ?? '' });
  const titleOf = (id: string) => draft.sections.find((s) => s.id === id)?.title || t('model_start');
  /** "Personne 2": an element of a section, as the page names its frame. */
  const elementOf = (id: string, block: number) => {
    const s = draft.sections.find((o) => o.id === id);
    return `${s?.tag.trim() || s?.title || t('gesture_element')} ${block + 1}`;
  };
  const checkText = (c: FormCheck): string =>
    c.kind === 'unread' ? t('model_unread', { count: c.count })
      : c.kind === 'no_title' || c.kind === 'no_block' ? t(`model_check_${c.kind}`, { section: titleOf(c.sectionId) })
        : c.kind === 'same_name' ? t('model_check_same_name', { section: titleOf(c.sectionId), count: c.count, name: c.name })
          : c.kind === 'no_name' ? t('model_check_no_name', { element: elementOf(c.sectionId, c.block) })
            : t('model_check_missing_field', { element: elementOf(c.sectionId, c.block), label: c.label });
  const goToCheck = (c: FormCheck) => {
    if (c.kind === 'unread') {
      p.onNextUnread();
      return;
    }
    p.onFocus(c.sectionId);
    if ('at' in c && c.at) p.onGoTo(c.at);
  };

  // What the model creates: a section giving nothing is not listed (a click on the document brings it).
  // A section of text whose text goes to a property of the document gives something: listed.
  const shown = draft.sections.filter((s) => s.kind !== 'text' || !!s.textProperty);
  const headerKept = draft.header.some((f) => f.type !== 'skip');
  const nothing = !shown.length && !headerKept;

  const textInput = (label: string, value: string, onChange: (v: string) => void, placeholder?: string) =>
    h('div', { className: 'space-y-1' },
      h('label', { className: S.LABEL }, label),
      h('input', { className: S.INPUT, value, placeholder, onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => onChange(e.target.value) }));

  const header = (id: string, title: string, badge: number | null, hint: string) =>
    h('button', { type: 'button', onClick: () => toggle(id), 'aria-expanded': openId === id, className: `${S.SECTION_HEADER} ${openId === id ? 'bg-bg-secondary' : ''}` },
      h(ChevronDown, { size: 14, className: 'text-text-tertiary transition-transform duration-200 shrink-0', style: openId === id ? undefined : { transform: 'rotate(-90deg)' } }),
      h('span', { className: `${S.SECTION_TITLE} truncate` }, title),
      h('span', { className: `${S.HINT} shrink-0` }, hint),
      badge ? h('span', { className: S.SECTION_BADGE }, badge) : null);

  return h('aside', { className: 'flex flex-col shrink-0 border-l border-border-default bg-bg-primary', style: { width: 'var(--mn-panel-width, 360px)' }, 'aria-label': t('model_editor') },
    h('div', { className: 'flex items-center gap-2 px-4 py-3 border-b border-border-default' },
      h(api.icons.ClipboardList, { size: 14, className: 'text-text-tertiary shrink-0' }),
      h('span', { className: 'flex-1 text-sm font-semibold text-text-primary truncate' }, t('model_editor')),
      h('button', { type: 'button', onClick: p.onClose, title: t('model_close'), 'aria-label': t('model_close'), className: `${S.ICON_BUTTON} shrink-0` }, h(X, { size: 14 })),
      h('button', { type: 'button', onClick: p.onCollapse, title: t('sheet_collapse'), 'aria-label': t('sheet_collapse'), className: `${S.ICON_BUTTON} shrink-0` },
        h(api.icons.PanelRightClose, { size: 14 }))),
    h('div', { ref: listRef, className: 'flex-1 min-h-0 overflow-y-auto' },
      h('div', { className: `${S.SECTION} px-4 py-3` },
        textInput(t('model_title'), draft.name, (name) => set({ name }))),
      nothing ? h('div', { className: 'px-4 py-6 text-xs text-text-tertiary text-center' }, t('model_empty_state')) : null,
      headerKept
        ? h('div', { className: S.SECTION, 'data-section': HEADER },
            header(HEADER, t('model_header'), null, t('model_kind_document')),
            openId === HEADER
              ? h('div', { className: S.SECTION_BODY }, h(FieldRows, {
                  fields: draft.header,
                  allowEvent: false,
                  sample: (f: DraftField) => sampleOf(p.reading, null, f),
                  onChange: (fields: DraftField[]) => set({ header: fields }),
                  onHover: hoverIn(null),
                }))
              : null)
        : null,
      shown.map((s) =>
        h('div', { key: s.id, className: S.SECTION, 'data-section': s.id },
          header(s.id, s.title || t('model_start'), s.kind === 'block' || s.kind === 'list' ? countOf(s) : null, t(`model_kind_${s.kind}`)),
          openId === s.id
            ? h('div', { className: S.SECTION_BODY }, h(SectionBody, { draft, section: s, model: p.model, reading: p.reading, tagSets, onChange: setSection, onHover: hoverIn(s.kind === 'document' ? null : s.id), onGoTo: p.onGoTo }))
            : null)),
      h('div', { className: S.SECTION, 'data-section': SETTINGS },
        header(SETTINGS, t('model_settings'), null, ''),
        openId === SETTINGS
          ? h('div', { className: `${S.SECTION_BODY} space-y-3` },
              draft.layout === 'positional' || draft.layout === 'fields'
                ? null
                : h('div', { className: 'space-y-1' },
                    h('label', { className: S.LABEL }, t('model_layout')),
                    h('select', {
                      className: S.INPUT,
                      value: draft.layout ?? 'lines',
                      onChange: (e: ReactTypes.ChangeEvent<HTMLSelectElement>) => set({ layout: e.target.value === 'columns' ? 'columns' : undefined }),
                    },
                      h('option', { value: 'lines' }, t('model_layout_lines')),
                      h('option', { value: 'columns' }, t('model_layout_columns')))),
              textInput(t('model_signature'), draft.signature.join(LIST_SEPARATOR), (v) => set({ signature: splitList(v) })),
              textInput(t('model_empty'), draft.empty.join(LIST_SEPARATOR), (v) => set({ empty: splitList(v) })),
              draft.layout === 'positional' || draft.layout === 'fields'
                ? null
                : textInput(t('model_ignore'), (draft.ignore ?? []).join(LIST_SEPARATOR), (v) => set({ ignore: splitList(v) })),
              textInput(t('model_document_link'), draft.documentLink, (documentLink) => set({ documentLink }), t('model_document_link_placeholder')))
          : null)),
    h('div', { className: 'px-4 py-3 border-t border-border-default bg-bg-secondary space-y-2' },
      p.issues.length ? h('div', { className: `${S.HINT} text-warning break-words` }, p.issues.map(issueText).join(' ; ')) : null,
      p.checks.length && !reviewing
        ? h('div', { className: 'space-y-0.5 max-h-32 overflow-y-auto', 'aria-label': t('model_checks') },
            h('div', { className: S.SMALL_LABEL }, t('model_checks')),
            p.checks.map((c, i) =>
              h('button', {
                key: i,
                type: 'button',
                onClick: () => goToCheck(c),
                title: c.kind === 'unread' ? t('model_unread_next') : t('form_goto'),
                className: 'block w-full text-left text-xs text-warning hover:underline break-words',
              }, checkText(c))))
        : null,
      reviewing
        ? h('div', { className: 'space-y-1.5 max-h-48 overflow-y-auto' },
            h('div', { className: S.SMALL_LABEL }, t('model_review_heading')),
            taken.map((pt) =>
              h('div', { key: `${pt.kind}:${pt.text}`, className: 'flex items-center gap-2' },
                h('span', { className: `${S.TYPE_BADGE} shrink-0` }, t(`model_review_${pt.kind}`)),
                h('span', { className: 'flex-1 min-w-0 truncate text-xs text-text-primary', title: pt.text }, pt.text),
                h('button', {
                  type: 'button',
                  onClick: () => p.onChange(withoutPageText(draft, pt)),
                  title: t('model_review_remove'),
                  'aria-label': t('model_review_remove'),
                  className: `${S.ICON_BUTTON_DANGER} shrink-0`,
                }, h(X, { size: 12 })))))
        : null,
      h('div', { className: S.BUTTON_ROW },
        reviewing ? h('button', { type: 'button', onClick: () => setReviewing(null), className: S.BUTTON_GHOST_SMALL }, t('cancel')) : null,
        h('button', { type: 'button', onClick: () => review('export'), disabled: !p.canSave, className: S.BUTTON_SECONDARY_SMALL }, t('model_export')),
        h('button', { type: 'button', onClick: () => review('save'), disabled: !p.canSave, className: S.BUTTON_PRIMARY_SMALL }, t('model_save')))));
}
