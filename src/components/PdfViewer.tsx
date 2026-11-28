// ─── PDF viewer ──────────────────────────────────────────────
//
// Continuous vertical view. Pages are laid out from their sizes at once,
// and rendered (canvas + selectable text layer) only near the viewport.
//
// Layout values that ZN's Tailwind build may not contain are inline styles:
// plugin-only utility classes are not generated in ZN's compiled CSS.

import type * as ReactTypes from 'react';
import { getHostAPI } from '../hostAPI.ts';
import { I18N_NS } from '../constants.ts';
import type { DocumentAsset } from '../services/documentAssets.ts';
import type { OpenedPdf, PDFDocumentProxy } from '../services/pdfjs.ts';
import { analyseTextLayer, countTextChars, type TextLayerReport } from '../core/textLayerDetection.ts';
import { fitTextStyles } from '../core/textLayerFonts.ts';
import { targetsLink, type Annotation, type Quad } from '../core/model.ts';
import { applyTransform, linkArc, pdfQuadToViewport, scaleTransform, viewportRectToPdf, type Rect, type Transform } from '../core/geometry.ts';
import {
  annotationAt,
  capturePassage,
  rangeBoxes,
  passageFromOffsets,
  type PageInfo,
  type Passage,
} from '../services/selectionCapture.ts';
import { trimPunctuation } from '../core/sentences.ts';
import { findInPages, type SearchHit } from '../core/search.ts';
import { buildOcrPage, ocrPageText, rangeConfidence, rangeInBox, wordsInRange, type OcrPage } from '../core/ocrLayout.ts';
import { deleteOcr, loadOcr, saveOcrPage } from '../services/ocrStore.ts';
import { pdfPageText, type PdfTextItem } from '../core/pageText.ts';
import { sendToExtraction, useExtraction } from '../services/oneneurone.ts';
import { guardTextSelection } from '../services/textSelection.ts';
import { renderOcrLayer } from '../services/ocrLayer.ts';
import { renderTextBlocks, TEXT_SHEET_CSS, TEXT_SHEET_WIDTH } from '../services/textSheet.ts';
import { blocksText, textFormatOf, type TextBlock } from '../core/textDocument.ts';
import { getAnnotations, getVersion, loadAnnotations, saveAnnotation, subscribe, writeDocument } from '../services/annotationStore.ts';
import { reconcile } from '../core/integrity.ts';
import { isGraphElement, type ZnElement, type ZnLink, type ZnTagSet } from '../services/znTypes.ts';
import { SelectionBar, type Gesture } from './SelectionBar.tsx';
import { ElementSheet, type Draft, type LinkDraft } from './ElementSheet.tsx';
import { revealOnCanvas } from '../services/graphWriter.ts';
import { applyRelabel, clearDocument, deleteAnnotation, planClear, planRelabel, reattachToElement, rejectSuggestion, relabelCount, validatePassage, type ClearPlan, type RelabelPlan } from '../services/qualify.ts';
import { getReferencesVersion, loadReference, saveReference, subscribeReferences } from '../services/documentRef.ts';
import { cleanReference, detectReference } from '../core/reference.ts';
import { buildSuggestions, type Suggestion } from '../core/suggestions.ts';
import { cooccurrences, elementHighlights, pairKey, verbEnds } from '../core/linkAssist.ts';
import { loadDismissedPairs, saveDismissedPairs } from '../services/linkAssistStore.ts';
import type { NamedElement } from '../core/dictionary.ts';
import { loadViewPrefs, saveViewPrefs } from '../services/viewPrefs.ts';
import { getProfile, getSettings, getSettingsVersion, subscribeSettings } from '../services/settingsStore.ts';
import { isMapPickerOpen } from '../services/mapPicker.ts';
import { ReaderContextMenu, type MenuItem } from './ReaderContextMenu.tsx';
import { formMarks as marksOfForm, matchesSignature, readForm, valuesOfField, type FormMark, type FormPageInput, type FormTextItem, type ValueAnchor } from '../core/formReader.ts';
import { formChecks, type FormCheck } from '../core/formChecks.ts';
import { blockDraft, documentRows, formHighlights, type FormHighlight } from '../core/formSession.ts';
import { DOCUMENT_KEY, FormPanel } from './FormPanel.tsx';
import { FormModelEditor } from './FormModelEditor.tsx';
import { FormModelsPanel } from './FormModelsPanel.tsx';
import { widgetsOf } from '../core/formPositional.ts';
import { downloadModel, readModelFile, removeModel, storeModel } from '../services/formModelFiles.ts';
import type { ModelIssue } from '../core/formModel.ts';
import { applyExample, applyMarkAction, applyZone, blankDraft, exampleActions, readableModel, withDocumentTexts, draftFromModel, draftFromPages, draftToRaw, markActions, withDetected, type ExampleAction, type FormDraft, type MarkAction } from '../core/formDraft.ts';
import { normalizeFormModel, type FormModel } from '../core/formModel.ts';
import { handOverView, isElement, readerDocument, readerWindow, takeView } from '../services/readerWindow.ts';

const PANEL_WIDTH_KEY = 'markneurone:panel-width';
const PANEL_DEFAULT = 360;
const PANEL_MIN = 300;
const PAGE_GAP = 12;
const PADDING = 16;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** Default zoom: fit to width, but no larger than this (pdf.js' "auto" does the same). */
const AUTO_MAX_ZOOM = 1.25;
/** pdf.js scale 1 is 72 dpi; 100 % zoom is real size at CSS 96 dpi. */
const PDF_TO_CSS = 96 / 72;

const TEXT_LAYER_STYLE_ID = 'mark-neurone-text-layer';
// Subset of pdf.js' pdf_viewer.css needed by TextLayer (v6), scoped to our pages.
const TEXT_LAYER_CSS = `
.mn-page { --user-unit: 1; --total-scale-factor: calc(var(--scale-factor) * var(--user-unit)); --scale-round-x: 1px; --scale-round-y: 1px; }
.mn-page .textLayer { position: absolute; text-align: initial; inset: 0; overflow: clip; opacity: 1; line-height: 1;
  letter-spacing: normal; word-spacing: normal; text-size-adjust: none; forced-color-adjust: none; transform-origin: 0 0; z-index: 0;
  --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size)); --min-font-size-inv: calc(1 / var(--min-font-size)); }
.mn-page .textLayer :is(span, br) { color: transparent; position: absolute; white-space: pre; cursor: text; transform-origin: 0% 0%; user-select: text; }
.mn-page .textLayer > :not(.markedContent), .mn-page .textLayer .markedContent span:not(.markedContent) { z-index: 1; --font-height: 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height)); --scale-x: 1; --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.mn-page .textLayer .markedContent { display: contents; }
.mn-page .textLayer ::selection { background: rgba(0 0 255 / 0.25); color: transparent; }
.mn-page .textLayer br::selection { background: transparent; }
.mn-page .textLayer .endOfContent { display: block; position: absolute; inset: 100% 0 0; z-index: 0; cursor: default; user-select: none; }
.mn-page .textLayer.selecting .endOfContent { top: 0; }
.mn-pan, .mn-pan * { cursor: grab !important; user-select: none; }
.mn-grabbing, .mn-grabbing * { cursor: grabbing !important; user-select: none; }
.mn-masked .mn-page { background: var(--color-text-tertiary) !important; }
.mn-masked .mn-page canvas, .mn-masked .mn-page .textLayer { visibility: hidden; }
.mn-masked .mn-page .textLayer, .mn-masked .mn-page .textLayer * { user-select: none !important; pointer-events: none; }
`;

function ensureTextLayerStyle(): void {
  // In the window that shows the reader, which may be a window of its own.
  const doc = readerDocument();
  let style = doc.getElementById(TEXT_LAYER_STYLE_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = TEXT_LAYER_STYLE_ID;
    doc.head.appendChild(style);
  }
  // Rewritten each time, so that a plugin update applies without a reload.
  style.textContent = TEXT_LAYER_CSS + TEXT_SHEET_CSS;
}

/** A highlight to draw: PDF quads, a color and a style per annotation kind. */
interface Highlight {
  id: string;
  quads: Quad[];
  color: string;
  kind: Annotation['kind'];
  selected: boolean;
  /** Passage accepted all at once in OneNeurone: still to be checked. */
  toCheck?: boolean;
}

/** A link shown in the document: dotted arc between two highlights of one page. */
interface LinkArcInfo {
  id: string;
  from: Quad;
  to: Quad;
  color: string;
  /** The link, or one of its ends, is the current selection. */
  emphasis: boolean;
}

// Fallbacks when no tag color applies; events use ZN's "Événement" tag color if any.
const ORPHAN_COLOR = '#9ca3af';
const LINK_COLOR = 'var(--color-text-secondary)';
const EVENT_FALLBACK_COLOR = '#a855f7';

/**
 * A link whose passage was deduced, in earlier versions, from the text
 * between its two highlights: neither drawn nor clickable, the arc between
 * the highlights shows it. Only the verb mode, and OneNeurone (the sentence
 * naming both ends), give a link its own passage.
 */
const isDeducedLinkPassage = (a: Annotation) => a.kind === 'link' && a.quads.length > 0 && !a.relationWords && a.origin !== 'oneneurone';

// ─── Single page ─────────────────────────────────────────────

interface PageProps {
  /** A PDF page, or the single sheet of a text document (`blocks`). */
  doc: PDFDocumentProxy | null;
  blocks: TextBlock[] | null;
  /** Text documents: called with the sheet height (page units) when it changes. */
  onHeight?: (height: number) => void;
  /** The page's text layer was (re)rendered. */
  onTextLayer?: () => void;
  pageNumber: number;
  size: PageInfo;
  scale: number;
  root: HTMLElement;
  highlights: Highlight[];
  arcs: LinkArcInfo[];
  /** Search results on this page; `current` is the one selected in the bar. */
  searchHits: { start: number; end: number; current: boolean }[];
  /** Pre-highlighting suggestions on this page, drawn faintly under the text. */
  suggestions: PageSuggestion[];
  /** Zone reading: a rectangle drawn on the page is sent for OCR. */
  zoneMode: boolean;
  onZone: (page: number, rect: Rect, client: Rect) => void;
  /** OCR result of a scanned page: it replaces pdf.js' text layer. */
  ocr: OcrPage | null;
  /** Possible links (co-occurrence setting), marked in the left margin. */
  marks: PageMark[];
  onMark: (key: string) => void;
  /** Model editor: the sections and the elements the model finds on this page. */
  frames: PageFrame[];
}

/** A frame around the texts of a section, or of one element read in it. */
interface PageFrame {
  key: string;
  level: 'section' | 'block';
  sectionId: string;
  /** Shown on the frame: the element and its rank ("Personne 2"). */
  label?: string;
  ranges: { start: number; end: number }[];
  /** Its section is the one open in the editor. */
  selected?: boolean;
}

interface PageMark {
  key: string;
  quads: Quad[];
  title: string;
}

/** Text of a page as pdf.js lays it out, with where each text item starts. */
interface PageText {
  text: string;
  /** Offset of each item in `text`. */
  starts: number[];
  /** Top of each item, page units at scale 1. */
  ys: number[];
}

function highlightStyle(hl: Highlight): ReactTypes.CSSProperties {
  // To check: the usual look of its kind (tag color kept), framed with a
  // dashed line until the user validates it.
  const base = kindStyle(hl);
  return hl.toCheck ? { ...base, outline: `1px dashed ${hl.color}`, outlineOffset: 1 } : base;
}

function kindStyle(hl: Highlight): ReactTypes.CSSProperties {
  // Highlighter look: tinted background multiplied over the page.
  const tint = `color-mix(in srgb, ${hl.color} 38%, transparent)`;
  if (hl.kind === 'property') {
    return { background: `color-mix(in srgb, ${hl.color} 14%, transparent)`, borderBottom: `2px solid ${hl.color}` };
  }
  if (hl.kind === 'link') {
    return { borderBottom: `2px dotted ${hl.color}` };
  }
  if (hl.kind === 'location') {
    return { background: `color-mix(in srgb, ${hl.color} 14%, transparent)`, borderBottom: `3px double ${hl.color}` };
  }
  if (hl.kind === 'event') {
    return { background: `color-mix(in srgb, ${hl.color} 14%, transparent)`, borderBottom: `2px dashed ${hl.color}` };
  }
  return { background: tint, mixBlendMode: 'multiply' };
}

/** Outline of the highlight whose element is shown in the sheet. */
function selectedStyle(hl: Highlight): ReactTypes.CSSProperties {
  return hl.selected ? { outline: `2px solid ${hl.color}`, outlineOffset: 1, borderRadius: 2 } : {};
}

interface PageSuggestion {
  key: string;
  start: number;
  end: number;
  color: string;
  /** Text the form model being edited does not read. */
  unread?: true;
  /** Value of the field hovered in the model editor. */
  focused?: true;
}

function PdfPage({ doc, blocks, onHeight, onTextLayer, pageNumber, size, scale, root, highlights, arcs, searchHits, suggestions, zoneMode, onZone, ocr, marks, onMark, frames }: PageProps) {
  const api = getHostAPI();
  const React = api.React as typeof ReactTypes;
  const h = React.createElement;
  const pageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const textRef = React.useRef<HTMLDivElement>(null);
  const [near, setNear] = React.useState(false);
  /** Bumped when the text layer has been (re)built, to place search boxes. */
  const [textVersion, setTextVersion] = React.useState(0);
  const [searchBoxes, setSearchBoxes] = React.useState<{ rect: Rect; current: boolean }[]>([]);
  const [suggestionBoxes, setSuggestionBoxes] = React.useState<{ key: string; rect: Rect; color: string; unread?: true; focused?: true }[]>([]);
  /** Rectangle being drawn in zone mode, in page CSS pixels. */
  const [drawing, setDrawing] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const scaleRef = React.useRef(scale);
  scaleRef.current = scale;

  React.useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    if (blocks) {
      // A text sheet is always rendered; its height follows its content and the zoom.
      setNear(true);
      const observer = new (readerWindow().ResizeObserver)(() => {
        onHeight?.(el.clientHeight / scaleRef.current);
        setTextVersion((v) => v + 1);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }
    // Pages within about one screen of the viewport stay rendered.
    const observer = new (readerWindow().IntersectionObserver)(([entry]) => setNear(entry.isIntersecting), {
      root,
      rootMargin: '100% 0px',
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root, blocks]);

  React.useEffect(() => {
    const textDiv = textRef.current;
    if (!blocks || !textDiv) return;
    renderTextBlocks(textDiv, blocks);
    const unguard = guardTextSelection(textDiv);
    setTextVersion((v) => v + 1);
    return () => {
      unguard();
      textDiv.replaceChildren();
    };
  }, [blocks]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const textDiv = textRef.current;
    if (!doc || !canvas || !textDiv) return;
    if (!near) {
      // Free the bitmap of pages far from the viewport.
      canvas.width = 0;
      canvas.height = 0;
      textDiv.replaceChildren();
      return;
    }
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let textLayer: { cancel: () => void; render: () => Promise<unknown> } | null = null;
    let unguard: (() => void) | null = null;
    (async () => {
      const { pdfjs } = await import('../services/pdfjs.ts');
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const ratio = readerWindow().devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      // Boxes of a PDF form: drawn from their value, as other readers do. A form
      // filled by software may keep the value and leave the box drawn empty.
      const annotations = (await page.getAnnotations().catch(() => [])) as { id: string; checkBox?: boolean; radioButton?: boolean; fieldValue?: unknown; exportValue?: unknown; buttonValue?: unknown }[];
      if (cancelled) return;
      for (const a of annotations) {
        if (!a.checkBox && !a.radioButton) continue;
        const on = a.checkBox ? a.fieldValue === a.exportValue : a.fieldValue === a.buttonValue;
        doc.annotationStorage.setValue(a.id, { value: on });
      }
      renderTask = page.render({
        canvas,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
        annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE,
      });
      textDiv.replaceChildren();
      delete textDiv.dataset.ocr;
      if (ocr) {
        // Scanned page: selectable text from the OCR word boxes.
        renderOcrLayer(textDiv, ocr, scale);
        await renderTask.promise;
      } else {
        // The PDF font names are known once the page is drawn.
        const [, content] = await Promise.all([renderTask.promise, page.getTextContent()]);
        if (cancelled) return;
        fitTextStyles(content.styles, (key) =>
          page.commonObjs.has(key) ? (page.commonObjs.get(key) as { name?: string } | null)?.name : undefined);
        textLayer = new pdfjs.TextLayer({ textContentSource: content, container: textDiv, viewport });
        await textLayer.render();
      }
      if (cancelled) return;
      unguard = guardTextSelection(textDiv);
      setTextVersion((v) => v + 1);
      onTextLayer?.();
    })().catch((err: unknown) => {
      if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
        console.error('MarkNeurone: page rendering failed', pageNumber, err);
      }
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      unguard?.();
    };
  }, [near, scale, doc, pageNumber, ocr]);

  // Search results are framed from the rendered text layer, at the current zoom.
  React.useEffect(() => {
    const textDiv = textRef.current;
    if (!textDiv || !near || !searchHits.length || !textDiv.childNodes.length) {
      setSearchBoxes([]);
      return;
    }
    setSearchBoxes(searchHits.flatMap((hit) => rangeBoxes(textDiv, hit.start, hit.end).map((rect) => ({ rect, current: hit.current }))));
  }, [searchHits, textVersion, near, scale]);

  React.useEffect(() => {
    const textDiv = textRef.current;
    if (!textDiv || !near || !suggestions.length || !textDiv.childNodes.length) {
      setSuggestionBoxes([]);
      return;
    }
    setSuggestionBoxes(suggestions.flatMap((s) => rangeBoxes(textDiv, s.start, s.end).map((rect, i) => ({ key: `${s.key}-${i}`, rect, color: s.color, unread: s.unread, focused: s.focused }))));
  }, [suggestions, textVersion, near, scale]);

  const [frameBoxes, setFrameBoxes] = React.useState<{ frame: PageFrame; rect: Rect }[]>([]);
  React.useEffect(() => {
    const textDiv = textRef.current;
    if (!textDiv || !near || !frames.length || !textDiv.childNodes.length) {
      setFrameBoxes([]);
      return;
    }
    const found = frames.flatMap((frame) => {
      const boxes = frame.ranges.flatMap((r) => rangeBoxes(textDiv, r.start, r.end));
      if (!boxes.length) return [];
      const rect = { left: Math.min(...boxes.map((b) => b.left)), top: Math.min(...boxes.map((b) => b.top)), right: Math.max(...boxes.map((b) => b.right)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
      return [{ frame, rect }];
    });
    // The elements of a section share its width: frames of one kind line up.
    for (const box of found) {
      if (box.frame.level !== 'block') continue;
      const section = found.find((o) => o.frame.level === 'section' && o.frame.sectionId === box.frame.sectionId);
      if (section) box.rect = { ...box.rect, left: section.rect.left, right: section.rect.right };
    }
    setFrameBoxes(found);
  }, [frames, textVersion, near, scale]);

  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  return h(
    'div',
    {
      ref: pageRef,
      'data-page-number': pageNumber,
      className: 'mn-page relative bg-white border border-border-default',
      style: {
        width,
        // A text sheet grows with its content.
        height: blocks ? undefined : height,
        margin: `0 auto ${PAGE_GAP}px`,
        '--scale-factor': scale,
      } as ReactTypes.CSSProperties,
    },
    blocks ? null : h('canvas', { ref: canvasRef, style: { width, height, display: 'block' } }),
    // Below the (transparent) text layer, so that text stays selectable.
    h('div', { style: { position: 'absolute', inset: 0, pointerEvents: 'none' } },
      highlights.flatMap((hl) => {
        const transform = scaleTransform(size.transform, scale);
        return hl.quads.map((quad, i) => {
          const r = pdfQuadToViewport(quad, transform);
          return h('div', {
            key: `${hl.id}-${i}`,
            'data-annotation-id': hl.id,
            style: { position: 'absolute', left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top, ...highlightStyle(hl), ...selectedStyle(hl) },
          });
        });
      })),
    frameBoxes.length
      ? h('div', { style: { position: 'absolute', inset: 0, pointerEvents: 'none' } },
          frameBoxes.map(({ frame, rect }) => {
            const pad = frame.level === 'section' ? FRAME_PAD_SECTION : FRAME_PAD_BLOCK;
            const color = frame.level === 'block' ? FORM_COLOR : 'var(--color-text-tertiary)';
            return h('div', {
              key: frame.key,
              'data-form-frame': frame.level,
              style: {
                position: 'absolute',
                left: rect.left - pad,
                top: rect.top - pad,
                width: rect.right - rect.left + pad * 2,
                height: rect.bottom - rect.top + pad * 2,
                border: `1px ${frame.level === 'section' && !frame.selected ? 'dashed' : 'solid'} color-mix(in srgb, ${color} ${frame.selected ? 90 : 45}%, transparent)`,
                ...(frame.level === 'block' ? { background: `color-mix(in srgb, ${color} 5%, transparent)` } : {}),
                borderRadius: 2,
              },
            },
              frame.label
                ? h('span', {
                    style: { position: 'absolute', top: -8, right: 8, padding: '0 4px', fontSize: 10, lineHeight: '14px', whiteSpace: 'nowrap', color: FORM_COLOR, background: 'var(--color-bg-primary)', border: `1px solid color-mix(in srgb, ${FORM_COLOR} 45%, transparent)`, borderRadius: 2 },
                  }, frame.label)
                : null);
          }))
      : null,
    suggestionBoxes.length
      ? h('div', { style: { position: 'absolute', inset: 0, pointerEvents: 'none' } },
          suggestionBoxes.map((box) =>
            h('div', {
              key: box.key,
              'data-suggestion': '',
              style: {
                position: 'absolute',
                left: box.rect.left - 1,
                top: box.rect.top - 1,
                width: box.rect.right - box.rect.left + 2,
                height: box.rect.bottom - box.rect.top + 2,
                background: `color-mix(in srgb, ${box.color} ${box.unread ? 18 : box.focused ? 24 : 12}%, transparent)`,
                ...(box.unread ? {} : box.focused ? { outline: `2px solid ${box.color}` } : { outline: `1px dashed color-mix(in srgb, ${box.color} 70%, transparent)` }),
                borderRadius: 2,
              },
            })))
      : null,
    searchBoxes.length
      ? h('div', { style: { position: 'absolute', inset: 0, pointerEvents: 'none' } },
          searchBoxes.map((box, i) =>
            h('div', {
              key: i,
              'data-search-current': box.current || undefined,
              style: {
                position: 'absolute',
                left: box.rect.left - 1,
                top: box.rect.top - 1,
                width: box.rect.right - box.rect.left + 2,
                height: box.rect.bottom - box.rect.top + 2,
                background: box.current ? 'rgba(249, 115, 22, 0.35)' : 'rgba(250, 204, 21, 0.35)',
                outline: box.current ? '2px solid rgb(249, 115, 22)' : undefined,
                borderRadius: 2,
              },
            })))
      : null,
    arcs.length
      ? h('svg', {
          width,
          height,
          style: { position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' },
          'aria-hidden': true,
        },
        arcs.map((arc) => {
          const transform = scaleTransform(size.transform, scale);
          const { d, head } = linkArc(pdfQuadToViewport(arc.from, transform), pdfQuadToViewport(arc.to, transform));
          // CSS variables only resolve in style, not in SVG presentation attributes.
          const stroke = { stroke: arc.color, fill: 'none', strokeWidth: arc.emphasis ? 1.6 : 1.2, opacity: arc.emphasis ? 0.95 : 0.55, strokeLinecap: 'round' as const };
          return h('g', { key: arc.id, 'data-link-annotation-id': arc.id },
            h('path', { d, style: { ...stroke, strokeDasharray: '2 3' } }),
            h('path', { d: head, style: { ...stroke, strokeLinejoin: 'round' as const } }));
        }))
      : null,
    h('div', { ref: textRef, className: blocks ? 'textLayer mn-flow' : 'textLayer' }),
    // Possible links: a thin bar in the left margin over the lines of both passages.
    marks.length
      ? h('div', { style: { position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2 } },
          marks.map((mark, i) => {
            const transform = scaleTransform(size.transform, scale);
            const rects = mark.quads.map((q) => pdfQuadToViewport(q, transform));
            if (!rects.length) return null;
            const top = Math.min(...rects.map((r) => r.top));
            const bottom = Math.max(...rects.map((r) => r.bottom));
            return h('button', {
              key: mark.key,
              type: 'button',
              'data-cooccurrence': '',
              title: mark.title,
              'aria-label': mark.title,
              onClick: () => onMark(mark.key),
              className: 'absolute rounded-sm bg-accent/40 hover:bg-accent',
              style: { left: 3 + i * 6, top, width: 3, height: Math.max(bottom - top, 8), pointerEvents: 'auto', cursor: 'pointer' },
            });
          }))
      : null,
    zoneMode ? zoneLayer() : null,
  );

  // Above the text layer while the zone tool is on: drag draws the rectangle.
  function zoneLayer() {
    const at = (e: ReactTypes.PointerEvent) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const rect = drawing
      ? { left: Math.min(drawing.x0, drawing.x1), top: Math.min(drawing.y0, drawing.y1), right: Math.max(drawing.x0, drawing.x1), bottom: Math.max(drawing.y0, drawing.y1) }
      : null;
    return h('div', {
      'data-zone-layer': '',
      style: { position: 'absolute', inset: 0, zIndex: 3, cursor: 'crosshair' },
      onPointerDown: (e: ReactTypes.PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const p = at(e);
        setDrawing({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      },
      onPointerMove: (e: ReactTypes.PointerEvent) => {
        if (!drawing) return;
        const p = at(e);
        setDrawing({ ...drawing, x1: p.x, y1: p.y });
      },
      onPointerUp: (e: ReactTypes.PointerEvent) => {
        if (!drawing || !rect) return;
        setDrawing(null);
        // A click without drag is not a zone.
        if (rect.right - rect.left < 6 || rect.bottom - rect.top < 6) return;
        const origin = (e.currentTarget as HTMLElement).getBoundingClientRect();
        onZone(pageNumber, rect, { left: origin.left + rect.left, top: origin.top + rect.top, right: origin.left + rect.right, bottom: origin.top + rect.bottom });
      },
    },
    rect
      ? h('div', {
          style: {
            position: 'absolute',
            left: rect.left,
            top: rect.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
            outline: '1px dashed var(--color-accent)',
            background: 'color-mix(in srgb, var(--color-accent) 8%, transparent)',
          },
        })
      : null);
  }
}

// ─── Viewer ──────────────────────────────────────────────────

interface ViewerProps {
  dossierId: string;
  asset: DocumentAsset;
  /** Passage to scroll to and select, e.g. clicked in ZN's side panel. */
  focus?: { annotationId: string; target: object } | null;
  /** Hides the reader, to look at the canvas. */
  onMinimize: () => void;
}

type Zoom = number | 'auto' | 'fit';

const NO_HIGHLIGHTS: Highlight[] = [];
const NO_ARCS: LinkArcInfo[] = [];
const NO_SEARCH_HITS: { start: number; end: number; current: boolean }[] = [];
const NO_SUGGESTIONS: PageSuggestion[] = [];
const NO_MARKS: PageMark[] = [];
const SUGGESTION_COLOR = 'var(--color-text-tertiary)';
const FORM_COLOR = 'var(--color-accent)';
/** Space between a frame of the model editor and the texts it holds, in CSS pixels. */
const FRAME_PAD_SECTION = 12;
const FRAME_PAD_BLOCK = 5;
const NO_FRAMES: PageFrame[] = [];
const UNREAD_COLOR = 'var(--color-warning)';

/**
 * Image of quads (page units) from the page as rendered on screen, with a
 * small margin, as a PNG data URL. Null when the page has no canvas.
 */
function cropPage(root: HTMLElement, page: number, quads: Quad[], size: PageInfo | undefined, scale: number): string | null {
  const canvas = root.querySelector(`.mn-page[data-page-number="${page}"] canvas`) as HTMLCanvasElement | null;
  if (!canvas || !size || !quads.length || !canvas.width) return null;
  const ratio = canvas.width / (size.width * scale);
  const rects = quads.map((q) => pdfQuadToViewport(q, size.transform));
  const margin = 4;
  const left = Math.max(0, (Math.min(...rects.map((r) => r.left)) * scale - margin) * ratio);
  const top = Math.max(0, (Math.min(...rects.map((r) => r.top)) * scale - margin) * ratio);
  const right = Math.min(canvas.width, (Math.max(...rects.map((r) => r.right)) * scale + margin) * ratio);
  const bottom = Math.min(canvas.height, (Math.max(...rects.map((r) => r.bottom)) * scale + margin) * ratio);
  if (right <= left || bottom <= top) return null;
  const out = document.createElement('canvas');
  out.width = Math.round(right - left);
  out.height = Math.round(bottom - top);
  out.getContext('2d')!.drawImage(canvas, left, top, right - left, bottom - top, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/** An element that holds a document and is named after its file: not a name to look for in texts. */
function isDocumentCarrier(el: ZnElement, assets: { id: string; filename: string }[]): boolean {
  const label = el.label.trim().toLowerCase();
  return (el.assetIds ?? []).some((id) => {
    const name = assets.find((a) => a.id === id)?.filename.toLowerCase();
    return !!name && (label === name || label === name.replace(/\.[^.]+$/, ''));
  });
}
/** Pages are recognized at 300 dpi, the resolution the bench was run at. */
const OCR_SCALE = 300 / 72;
/** Framed zone: table rules erased from about 1 cm at 300 dpi, longer than any character. */
const ZONE_RULE_MIN_RUN = 120;
/** How long a new passage waits for its object before it can be taken for an orphan. */
const SETTLING_MS = 10_000;
/** Framed picture: longest side in pixels, and JPEG quality. */
const AREA_MAX_PX = 1600;
const AREA_JPEG_QUALITY = 0.9;

export function PdfViewer({ dossierId, asset, focus, onMinimize }: ViewerProps) {
  const api = getHostAPI();
  const React = api.React as typeof ReactTypes;
  const h = React.createElement;
  const { ZoomIn, ZoomOut, MoveHorizontal, TriangleAlert } = api.icons;
  const t = (key: string, opts?: Record<string, unknown>) => api.i18n.t(key, { ns: I18N_NS, ...opts });

  const [opened, setOpened] = React.useState<OpenedPdf | null>(null);
  /** Text document (DOCX, ODT, TXT, Markdown), shown as one continuous sheet. */
  const [textDoc, setTextDoc] = React.useState<{ blocks: TextBlock[]; text: string } | null>(null);
  /** Bumped when the sheet of a text document is laid out again. */
  const [layoutVersion, setLayoutVersion] = React.useState(0);
  const textFormat = textFormatOf(asset);
  const ready = !!opened || !!textDoc;
  const [sizes, setSizes] = React.useState<PageInfo[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<TextLayerReport | null>(null);
  // Moved to another window: zoom and position as they were.
  const [handedOver] = React.useState(() => takeView(asset.id));
  const [zoom, setZoom] = React.useState<Zoom>(() => (handedOver?.zoom as Zoom | undefined) ?? 'auto');
  const [root, setRoot] = React.useState<HTMLDivElement | null>(null);
  const [rootWidth, setRootWidth] = React.useState(0);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [pageTexts, setPageTexts] = React.useState<PageText[]>([]);
  /** Text items with their positions and fonts, for form reading (PDF only). */
  const [formPages, setFormPages] = React.useState<FormPageInput[]>([]);
  // ─── OCR ──
  const [ocrPages, setOcrPages] = React.useState<Record<string, OcrPage>>({});
  const [ocrLoaded, setOcrLoaded] = React.useState(false);
  const [ocrPaused, setOcrPaused] = React.useState(false);
  /** Asking to confirm the deletion of the recognized text. */
  const [ocrClearing, setOcrClearing] = React.useState(false);
  const [ocrCurrent, setOcrCurrent] = React.useState<number | null>(null);
  /** Progress of the page being recognized, in percent. */
  const [ocrPercent, setOcrPercent] = React.useState(0);
  const [ocrFailed, setOcrFailed] = React.useState<number[]>([]);
  // ─── Search ──
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [hitIndex, setHitIndex] = React.useState(0);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  /** Selection waiting for a gesture (E, P, V). */
  const [pending, setPending] = React.useState<Passage | null>(null);
  /** Zone reading tool: the next rectangle drawn on a page is read by OCR. */
  // Framing tool: 'text' reads the zone by OCR, 'image' keeps it as a picture.
  const [zoneMode, setZoneMode] = React.useState<false | 'text' | 'image'>(false);
  /** Hand tool: a drag anywhere moves the document instead of selecting text. */
  const [panMode, setPanMode] = React.useState(false);
  /** Sheet folded into a narrow rail, as ZN's side panel; a form opens it again. */
  const [sheetCollapsed, setSheetCollapsed] = React.useState(false);
  /** Width of the right panel, dragged by its left edge; remembered on this computer. */
  const [panelWidth, setPanelWidth] = React.useState<number>(() => {
    try {
      const w = Number(localStorage.getItem(PANEL_WIDTH_KEY));
      return w >= PANEL_MIN ? w : PANEL_DEFAULT;
    } catch {
      return PANEL_DEFAULT;
    }
  });
  const startPanelResize = (e: ReactTypes.PointerEvent<HTMLDivElement>) => {
    const handle = e.currentTarget;
    const row = handle.parentElement;
    const startX = e.clientX;
    const startWidth = panelWidth;
    let width = startWidth;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      // The document keeps room enough to be read.
      const max = Math.max(PANEL_MIN, (row?.clientWidth ?? 1200) - 320);
      width = Math.round(Math.min(max, Math.max(PANEL_MIN, startWidth + startX - ev.clientX)));
      setPanelWidth(width);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      try {
        localStorage.setItem(PANEL_WIDTH_KEY, String(width));
      } catch {
        // Not remembered: the width still applies until the reader closes.
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    e.preventDefault();
  };
  /** Text hidden (confidentiality, screen sharing): pages shown as plain blocks. Never stored. */
  const [masked, setMasked] = React.useState(false);
  const toggleMasked = () => {
    setPending(null);
    readerWindow().getSelection()?.removeAllRanges();
    setMasked((on) => !on);
  };
  /** Zone being read, shown on its page until the reading is done. */
  const [zoneBusy, setZoneBusy] = React.useState<{ page: number; quad: Quad } | null>(null);
  /** Gesture being filled in the sheet. */
  const [draft, setDraft] = React.useState<Draft | null>(null);
  /** Element shown in the sheet; with none, the sheet lists the document's elements. */
  const [activeElementId, setActiveElementId] = React.useState<string | null>(null);
  /** Selected highlights, in click order; Ctrl+click adds one (to link two elements). */
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const selectedAnnotationId = selectedIds.length ? selectedIds[selectedIds.length - 1] : null;
  const setSelectedAnnotationId = React.useCallback((id: string | null) => setSelectedIds(id ? [id] : []), []);
  const [menu, setMenu] = React.useState<{ x: number; y: number; header?: string; sections: MenuItem[][] } | null>(null);
  /** Link shown in the sheet instead of an element. */
  const [activeLinkId, setActiveLinkId] = React.useState<string | null>(null);
  /** Orphan highlight whose reattachment card is shown in the sheet. */
  const [activeOrphanId, setActiveOrphanId] = React.useState<string | null>(null);
  const showElement = React.useCallback((id: string | null) => {
    setActiveLinkId(null);
    setActiveOrphanId(null);
    setActiveElementId(id);
  }, []);
  const showLink = React.useCallback((id: string) => {
    setActiveOrphanId(null);
    setActiveLinkId(id);
  }, []);
  const [linkDraft, setLinkDraft] = React.useState<LinkDraft | null>(null);
  // A gesture needs its form: the folded sheet opens.
  React.useEffect(() => {
    if (draft || linkDraft || activeOrphanId) setSheetCollapsed(false);
  }, [draft, linkDraft, activeOrphanId]);

  const onSheetHeight = React.useCallback((height: number) => {
    setSizes((s) => (s.length === 1 && Math.abs(s[0].height - height) > 0.5 ? [{ ...s[0], height }] : s));
    setLayoutVersion((v) => v + 1);
  }, []);

  React.useSyncExternalStore(subscribe, getVersion);
  // Settings changed in the settings window: profile and OCR option follow.
  const settingsVersion = React.useSyncExternalStore(subscribeSettings, getSettingsVersion);
  const annotations = getAnnotations(dossierId, asset.hash);

  // Reference of the document, written in sources instead of the file name.
  const [reference, setReference] = React.useState('');
  const [referenceDraft, setReferenceDraft] = React.useState<string | null>(null);
  const referenceCancelled = React.useRef(false);
  /** Sources to rewrite after the reference changed, until the user answers. */
  const [relabel, setRelabel] = React.useState<RelabelPlan | null>(null);
  /** Clearing the document's highlights, waiting for the user's confirmation. */
  const [clearing, setClearing] = React.useState<{ plan: ClearPlan; objects: boolean } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    setReference('');
    setReferenceDraft(null);
    setRelabel(null);
    loadReference(dossierId, asset.hash)
      .then((value) => {
        if (!cancelled) setReference(value);
      })
      .catch((err: unknown) => console.error('MarkNeurone: cannot load the document reference', err));
    return () => {
      cancelled = true;
    };
  }, [dossierId, asset.id, asset.hash]);
  // Given or changed by another member of the dossier.
  const referencesVersion = React.useSyncExternalStore(subscribeReferences, getReferencesVersion);
  React.useEffect(() => {
    let cancelled = false;
    loadReference(dossierId, asset.hash)
      .then((value) => {
        if (!cancelled) setReference(value);
      })
      .catch((err: unknown) => console.error('MarkNeurone: cannot load the document reference', err));
    return () => {
      cancelled = true;
    };
  }, [referencesVersion]);
  const docCtx = React.useMemo(() => ({ dossierId, asset, reference }), [dossierId, asset, reference]);
  const elements: ZnElement[] = api.stores.useDossierStore((s: { elements: ZnElement[] }) => s.elements);
  // OneNeurone installed, enabled and licensed for extraction (ZN 2.64 and later).
  const extraction = useExtraction();
  const links: ZnLink[] = api.stores.useDossierStore((s: { links: ZnLink[] }) => s.links);

  React.useEffect(() => {
    loadAnnotations(dossierId, asset.hash).catch((err: unknown) => {
      console.error('MarkNeurone: cannot load annotations', err);
      api.toast.error(t('annotations_load_error'));
    });
  }, [dossierId, asset.hash]);

  React.useEffect(ensureTextLayerStyle, []);

  // Load the document, then its page sizes; text layer analysis follows in the background.
  React.useEffect(() => {
    let cancelled = false;
    let current: OpenedPdf | null = null;
    setOpened(null);
    setTextDoc(null);
    setSizes([]);
    setReport(null);
    setError(null);
    setPageTexts([]);
    setFormPages([]);
    (async () => {
      const file = await api.fileService.getAssetFile(asset);
      const data = new Uint8Array(await file.arrayBuffer());
      if (textFormat) {
        const { readTextDocument } = await import('../services/textDocuments.ts');
        const blocks = await readTextDocument(data, textFormat);
        if (cancelled) return;
        if (!blocks.length) {
          setError(t('viewer_text_empty'));
          return;
        }
        const text = blocksText(blocks);
        setSizes([{ width: TEXT_SHEET_WIDTH, height: 842, transform: [1, 0, 0, 1, 0, 0] }]);
        setTextDoc({ blocks, text });
        // Block positions are measured on the rendered sheet (see scrollToHit).
        setPageTexts([{ text, starts: [], ys: [] }]);
        return;
      }
      const { openPdf } = await import('../services/pdfjs.ts');
      current = await openPdf(data, readerDocument());
      if (cancelled) return;
      const pageSizes: PageInfo[] = [];
      for (let n = 1; n <= current.doc.numPages; n++) {
        const vp = (await current.doc.getPage(n)).getViewport({ scale: 1 });
        pageSizes.push({ width: vp.width, height: vp.height, transform: vp.transform as Transform });
      }
      if (cancelled) return;
      setSizes(pageSizes);
      setOpened(current);
      const chars: number[] = [];
      const texts: PageText[] = [];
      const formInputs: FormPageInput[] = [];
      for (let n = 1; n <= current.doc.numPages; n++) {
        const pdfPage = await current.doc.getPage(n);
        const content = await pdfPage.getTextContent();
        // Fields of a PDF form keep their values outside the text.
        const widgets = widgetsOf(await pdfPage.getAnnotations().catch(() => []));
        if (cancelled) return;
        const items = content.items as PdfTextItem[];
        chars.push(countTextChars(items));
        formInputs.push({ items: items as FormTextItem[], height: pageSizes[n - 1].height, ...(widgets.length ? { widgets } : {}) });
        // Built like the text layer (shared with passages found without the reader).
        const { text, starts, kept } = pdfPageText(items);
        const transform = pageSizes[n - 1].transform;
        const ys = kept.map((it) => applyTransform(transform, it.transform?.[4] ?? 0, it.transform?.[5] ?? 0)[1]);
        texts.push({ text, starts, ys });
      }
      setReport(analyseTextLayer(chars));
      setPageTexts(texts);
      setFormPages(formInputs);
    })().catch((err: unknown) => {
      if (!cancelled) {
        console.error('MarkNeurone: cannot open document', err);
        setError(t('viewer_error'));
      }
    });
    return () => {
      cancelled = true;
      current?.close();
    };
  }, [asset.id]);

  React.useEffect(() => {
    if (!root) return;
    const observer = new (readerWindow().ResizeObserver)(([entry]) => {
      if (entry.contentRect.width > 0) setRootWidth(entry.contentRect.width);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [root]);

  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 0);
  const fitScale = maxWidth && rootWidth ? (rootWidth - 2 * PADDING) / maxWidth : 1;
  const scale =
    zoom === 'fit' ? fitScale : zoom === 'auto' ? Math.min(fitScale, AUTO_MAX_ZOOM * PDF_TO_CSS) : zoom * PDF_TO_CSS;
  const percent = Math.round((scale / PDF_TO_CSS) * 100);

  /** Top of each page in the scrolled content, at the current scale (as onScroll counts them). */
  const pageTop = React.useCallback((index: number) => {
    let top = PADDING;
    for (let i = 0; i < index && i < sizes.length; i++) top += Math.floor(sizes[i].height * scale) + PAGE_GAP;
    return top;
  }, [sizes, scale]);

  /** Line at the top of the view, in document units: kept across a change of scale or of window. */
  const lastView = React.useRef<{ page: number; offset: number; left: number } | null>(null);
  const rememberView = React.useCallback(() => {
    if (!root || !sizes.length || !scale) return;
    let page = 0;
    while (page < sizes.length - 1 && pageTop(page + 1) <= root.scrollTop) page++;
    const view = { page, offset: (root.scrollTop - pageTop(page)) / scale, left: root.scrollLeft / scale };
    lastView.current = view;
    handOverView({ assetId: asset.id, zoom, ...view });
  }, [root, sizes, scale, zoom, asset.id, pageTop]);
  React.useEffect(rememberView, [rememberView]);

  const onScroll = React.useCallback(() => {
    if (!root) return;
    rememberView();
    const probe = root.scrollTop + root.clientHeight / 3;
    let top = PADDING;
    let page = 1;
    for (let i = 0; i < sizes.length; i++) {
      const bottom = top + Math.floor(sizes[i].height * scale) + PAGE_GAP;
      if (probe < bottom) {
        page = i + 1;
        break;
      }
      top = bottom;
      page = i + 1;
    }
    setCurrentPage(page);
  }, [root, sizes, scale, rememberView]);

  const stepZoom = (direction: 1 | -1) => {
    const now = scale / PDF_TO_CSS;
    const next = direction > 0 ? ZOOM_STEPS.find(z => z > now + 0.01) : [...ZOOM_STEPS].reverse().find(z => z < now - 0.01);
    if (next !== undefined) setZoom(next);
  };

  // Ctrl+wheel (or a trackpad pinch) zooms the document, as in a browser,
  // keeping the point under the pointer in place. A native listener: React's
  // wheel events are passive and cannot stop the page zoom.
  const wheelZoom = React.useRef({ stepZoom, scale, delta: 0 });
  wheelZoom.current.stepZoom = stepZoom;
  wheelZoom.current.scale = scale;
  /** Point to keep under the pointer once the new zoom is laid out. */
  const zoomAnchor = React.useRef<{ x: number; y: number; contentX: number; contentY: number; from: number } | null>(null);
  React.useEffect(() => {
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const w = wheelZoom.current;
      // A pinch sends many small deltas: one step per notch of a mouse wheel.
      w.delta += e.deltaMode === 0 ? e.deltaY : e.deltaY * 40;
      if (Math.abs(w.delta) < 40) return;
      const box = root.getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      zoomAnchor.current = { x, y, contentX: root.scrollLeft + x, contentY: root.scrollTop + y, from: w.scale };
      w.stepZoom(w.delta < 0 ? 1 : -1);
      w.delta = 0;
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [root]);
  // Keeps the reading position when the scale changes: around the pointer
  // for Ctrl+wheel, otherwise the line at the top of the view (zoom buttons,
  // a fitted zoom after the window was resized, a move to another window).
  const restoreScroll = React.useRef(handedOver);
  const prevScale = React.useRef(scale);
  React.useLayoutEffect(() => {
    if (!root) return;
    const moved = restoreScroll.current;
    if (moved) {
      // After a move, once the new window's width (hence the scale) is known.
      if (!sizes.length || rootWidth <= 0) return;
      restoreScroll.current = null;
      prevScale.current = scale;
      root.scrollTop = pageTop(moved.page) + moved.offset * scale;
      root.scrollLeft = moved.left * scale;
      return;
    }
    const from = prevScale.current;
    if (from === scale) return;
    prevScale.current = scale;
    const anchor = zoomAnchor.current;
    if (anchor) {
      zoomAnchor.current = null;
      const ratio = scale / anchor.from;
      root.scrollLeft = PADDING + (anchor.contentX - PADDING) * ratio - anchor.x;
      root.scrollTop = PADDING + (anchor.contentY - PADDING) * ratio - anchor.y;
      return;
    }
    const last = lastView.current;
    if (!last || !sizes.length) return;
    root.scrollTop = pageTop(last.page) + last.offset * scale;
    root.scrollLeft = last.left * scale;
  }, [root, sizes, scale, rootWidth, pageTop]);

  // ─── Highlights ──────────────────────────────────────────

  /**
   * Annotations as drawn. On a text document the sheet reflows (zoom, fonts of
   * the machine), so highlight boxes come from the text offsets, measured on
   * the rendered sheet; stored quads are only used on a PDF.
   */
  const placed = React.useMemo<Annotation[]>(() => {
    if (!textDoc || !root) return annotations;
    const layer = root.querySelector('.mn-page[data-page-number="1"] .textLayer') as HTMLElement | null;
    if (!layer || !layer.childNodes.length) return annotations;
    return annotations.map((a) => {
      if (!a.textRange || a.textRange[1] > textDoc.text.length) return a;
      const quads = rangeBoxes(layer, a.textRange[0], a.textRange[1]).map(
        (r): Quad => [r.left / scale, r.top / scale, r.right / scale, r.bottom / scale],
      );
      return { ...a, quads };
    });
  }, [annotations, textDoc, root, layoutVersion, scale]);

  // Passages found without the reader (OneNeurone) only have offsets: their
  // boxes are measured once their page's text layer is rendered, then kept.
  const [textLayers, setTextLayers] = React.useState(0);
  const onTextLayer = React.useCallback(() => setTextLayers((v) => v + 1), []);
  const unmeasurable = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (textDoc || !root || !sizes.length) return;
    for (const a of annotations) {
      // A link with words (OneNeurone: the sentence naming both ends) is underlined like one drawn by hand.
      if (a.quads.length || !a.textRange || a.status === 'rejected' || unmeasurable.current.has(a.id)) continue;
      const layer = root.querySelector(`.mn-page[data-page-number="${a.page}"] .textLayer`) as HTMLElement | null;
      if (!layer?.childNodes.length) continue;
      const passage = passageFromOffsets(root, a.page, a.textRange[0], a.textRange[1], sizes, scale);
      if (!passage?.quads.length) {
        unmeasurable.current.add(a.id);
        continue;
      }
      saveAnnotation(dossierId, { ...a, quads: passage.quads }).catch((err: unknown) => {
        console.error('MarkNeurone: cannot keep the boxes of a passage', err);
      });
    }
  }, [annotations, textLayers, textDoc, root, sizes, scale]);

  /** What a highlight is, shown when the pointer rests on it. */
  const describeHighlight = (a: Annotation): string => {
    const parts: string[] = [];
    if (targetsLink(a)) {
      const link = links.find((l) => l.id === a.targetId);
      parts.push(link ? `${nameOf(link.fromId)} → ${link.label || t('link_unnamed')} → ${nameOf(link.toId)}` : t('link_unnamed'));
      if (a.kind === 'property' && a.propertyKey) parts.push(a.propertyKey);
    } else if (a.kind === 'event') {
      // The event first: its passage may not name the element (a date alone).
      const el = elements.find((x) => x.id === a.targetId);
      const ev = el?.events?.find((e) => e.id === a.eventIds?.[el.id]);
      parts.push(`${t('gesture_event')} : ${ev?.label || a.text}`);
      if (el) parts.push(nameOf(el.id));
    } else {
      const el = elements.find((x) => x.id === a.targetId);
      parts.push(el ? nameOf(el.id) : a.text);
      if (a.kind === 'property' && a.propertyKey) parts.push(a.propertyKey);
      else if (el?.tags[0]) parts.push(el.tags[0]);
    }
    if (a.origin === 'oneneurone') parts.push(t('origin_oneneurone'));
    if (a.status === 'suggested') parts.push(t('passage_to_check'));
    if (a.orphan) parts.push(t('tip_orphan'));
    return parts.join(' · ');
  };
  const hoveredId = React.useRef<string | null>(null);
  const onMouseMove = (e: ReactTypes.MouseEvent) => {
    if (zoneMode || e.buttons) return;
    const hit = annotationAt(e.target, e.clientX, e.clientY, sizes, scale, clickable);
    if ((hit?.id ?? null) === hoveredId.current) return;
    hoveredId.current = hit?.id ?? null;
    (e.currentTarget as HTMLElement).title = hit ? describeHighlight(hit) : '';
  };

  /** Highlights a click can hit: what is drawn. */
  const clickable = React.useMemo(() => placed.filter((a) => !isDeducedLinkPassage(a)), [placed]);

  // Tag colors can change from the sheet or from ZN: highlights follow.
  const tagSetMap = api.stores.useTagSetStore((s: { tagSets: Map<string, ZnTagSet> }) => s.tagSets);
  const highlightsByPage = React.useMemo(() => {
    const tagSets: ZnTagSet[] = api.stores.useTagSetStore.getState().getAll();
    const tagColor = (tag: string | undefined) =>
      tag ? tagSets.find((ts) => ts.name.toLowerCase() === tag.toLowerCase())?.defaultVisual.color ?? null : null;
    const byPage = new Map<number, Highlight[]>();
    for (const a of placed) {
      if (a.status === 'rejected') continue;
      if (isDeducedLinkPassage(a)) continue;
      const target = a.targetId ? elements.find((el) => el.id === a.targetId) : undefined;
      let color: string;
      if (targetsLink(a)) color = links.some((l) => l.id === a.targetId) ? LINK_COLOR : ORPHAN_COLOR;
      else if (!target) color = ORPHAN_COLOR;
      else if (a.kind === 'event') color = tagColor('Événement') ?? EVENT_FALLBACK_COLOR;
      else color = tagColor(target.tags[0]) ?? 'var(--color-accent)';
      const list = byPage.get(a.page) ?? [];
      list.push({ id: a.id, quads: a.quads, color, kind: a.kind, selected: selectedIds.includes(a.id), toCheck: a.status === 'suggested' });
      byPage.set(a.page, list);
    }
    // The passage being qualified stays visible while the form has the focus
    // (the browser selection is gone by then).
    if (draft) {
      const { page, quads, textRange } = draft.passage;
      const layer = textDoc && root ? (root.querySelector(`.mn-page[data-page-number="${page}"] .textLayer`) as HTMLElement | null) : null;
      const shown = layer && textRange
        ? rangeBoxes(layer, textRange[0], textRange[1]).map((r): Quad => [r.left / scale, r.top / scale, r.right / scale, r.bottom / scale])
        : quads;
      const list = byPage.get(page) ?? [];
      list.push({ id: 'draft', quads: shown, color: 'var(--color-accent)', kind: draft.gesture, selected: true });
      byPage.set(page, list);
    }
    if (zoneBusy) {
      const list = byPage.get(zoneBusy.page) ?? [];
      list.push({ id: 'zone', quads: [zoneBusy.quad], color: 'var(--color-accent)', kind: 'event', selected: false });
      byPage.set(zoneBusy.page, list);
    }
    return byPage;
  }, [placed, elements, links, selectedIds, tagSetMap, draft, textDoc, root, layoutVersion, scale, zoneBusy]);

  // Keep annotations on the graph as it changes (merge, deletion, undo,
  // collaborators). Nothing is rewritten before the dossier is fully loaded.
  const dossierReady = api.stores.useDossierStore(
    (s: { currentDossier: { id: string } | null; isLoading: boolean }) => s.currentDossier?.id === dossierId && !s.isLoading,
  );
  React.useEffect(() => {
    if (!dossierReady || !annotations.length || (!elements.length && !links.length)) return;
    // A passage just recorded (e.g. by OneNeurone while the reader is minimized)
    // may come before its object reaches ZN's store: not taken for an orphan.
    const settling = (a: Annotation) => Date.now() - Date.parse(a.createdAt) < SETTLING_MS;
    const { annotations: next, changed, moved } = reconcile(annotations, { elements, links }, { settling });
    if (!changed) return;
    // The sheet follows a merged element to its target.
    setActiveElementId((id) => (id && moved[id] ? moved[id] : id));
    writeDocument(dossierId, asset.hash, next).catch((err: unknown) => {
      console.error('MarkNeurone: cannot update annotations after a graph change', err);
    });
  }, [dossierReady, annotations, elements, links]);

  const sheetElementId = activeElementId;

  // Links between two highlights of one page are drawn as arcs, for the current selection only.
  const arcsByPage = React.useMemo(() => {
    const byId = new Map(placed.map((a) => [a.id, a]));
    const selected = selectedAnnotationId ? byId.get(selectedAnnotationId) : undefined;
    /** Highlight of an element: the recorded one, else the nearest on the link's page. */
    const endOf = (link: Annotation, index: 0 | 1): Annotation | undefined => {
      const recorded = link.linkAnchors?.[index];
      if (recorded && byId.has(recorded)) return byId.get(recorded);
      const elementId = link.linkEnds?.[index];
      const at = link.textRange?.[0] ?? 0;
      return placed
        .filter((a) => a.kind === 'element' && a.targetId === elementId && a.page === link.page && a.quads.length)
        .sort((a, b) => Math.abs((a.textRange?.[0] ?? 0) - at) - Math.abs((b.textRange?.[0] ?? 0) - at))[0];
    };
    const byPage = new Map<number, LinkArcInfo[]>();
    for (const a of placed) {
      if (a.kind !== 'link' || !a.linkEnds || !links.some((l) => l.id === a.targetId)) continue;
      // The direction can be swapped in the sheet: follow the link as it is now.
      const reversed = links.find((l) => l.id === a.targetId)?.fromId === a.linkEnds[1];
      const from = endOf(a, reversed ? 1 : 0);
      const to = endOf(a, reversed ? 0 : 1);
      if (!from || !to || from.page !== to.page || !from.quads.length || !to.quads.length) continue;
      // Shown only for what the user is looking at: the link, or one of its ends.
      const visible =
        (!!selected && (selected.id === a.id || selected.id === from.id || selected.id === to.id)) ||
        activeLinkId === a.targetId ||
        (!activeLinkId && !!sheetElementId && a.linkEnds.includes(sheetElementId));
      if (!visible) continue;
      const list = byPage.get(from.page) ?? [];
      list.push({ id: a.id, from: from.quads[0], to: to.quads[0], color: 'var(--color-accent)', emphasis: activeLinkId === a.targetId || selected?.id === a.id });
      byPage.set(from.page, list);
    }
    return byPage;
  }, [placed, links, selectedAnnotationId, activeLinkId, sheetElementId]);


  // ─── Selection and clicks ────────────────────────────────

  const elementOf = (a: Annotation): string | null => (!targetsLink(a) && a.targetId ? a.targetId : null);

  /**
   * Link draft between two elements. Nothing is deduced from the text between
   * their passages: the label is typed, and the link shows as the arc between
   * both highlights.
   */
  const buildLinkDraft = (fromId: string, from: Annotation | null, toId: string, to: Annotation): LinkDraft => {
    const name = (id: string) => elements.find((el) => el.id === id)?.label ?? '';
    return {
      fromId,
      toId,
      place: { page: from?.page ?? to.page, text: `${name(fromId)} → ${name(toId)}`, ...(to.context ? { context: to.context } : {}) },
      label: '',
      anchorsByElement: Object.fromEntries([...(from ? [from] : []), to].filter((a) => a.targetId).map((a) => [a.targetId!, a.id])),
    };
  };

  const nameOf = (id: string) => elements.find((el) => el.id === id)?.label ?? '';

  /** Two highlights of distinct elements selected with Ctrl+click, in click order. */
  const linkPair = React.useMemo(() => {
    const picked = selectedIds
      .map((id) => annotations.find((a) => a.id === id))
      .filter((a): a is Annotation => !!a && !!elementOf(a) && elements.some((el) => el.id === elementOf(a)));
    const first = picked[0];
    const last = [...picked].reverse().find((a) => elementOf(a) !== (first && elementOf(first)));
    return first && last ? { from: first, to: last } : null;
  }, [selectedIds, annotations, elements]);

  /**
   * Verb mode: the highlighted words of a relation, between the nearest
   * elements highlighted before and after them in the sentence. Either end
   * may be missing; the form lets the user set or correct both.
   */
  const linkFromWords = (passage: Passage) => {
    const ends = passage.textRange && passage.sentenceRange
      ? verbEnds(elementHighlights(placed, passage.page), passage.textRange, passage.sentenceRange)
      : { from: null, to: null };
    setPending(null);
    setDraft(null);
    setLinkDraft({
      fromId: ends.from?.elementId ?? '',
      toId: ends.to?.elementId ?? '',
      place: { passage },
      label: trimPunctuation(passage.text),
      anchorsByElement: Object.fromEntries([ends.from, ends.to].filter((x) => x !== null).map((x) => [x!.elementId, x!.annotation.id])),
    });
  };

  // ─── Possible links (co-occurrence, off by default) ───────
  const [dismissedPairs, setDismissedPairs] = React.useState<Set<string>>(new Set());
  React.useEffect(() => {
    let cancelled = false;
    setDismissedPairs(new Set());
    loadDismissedPairs(dossierId, asset.hash)
      .then((pairs) => {
        if (!cancelled) setDismissedPairs(pairs);
      })
      .catch((err: unknown) => console.error('MarkNeurone: cannot load dismissed links', err));
    return () => {
      cancelled = true;
    };
  }, [dossierId, asset.hash]);
  const openPossibleLink = (key: string, page: number) => {
    const c = possibleLinks.find((x) => x.key === key && x.page === page);
    if (!c) return;
    setPending(null);
    setDraft(null);
    setLinkDraft({ ...buildLinkDraft(c.from.targetId!, c.from, c.to.targetId!, c.to), dismissKey: key });
  };
  const dismissPair = (key: string) => {
    const next = new Set(dismissedPairs).add(key);
    setDismissedPairs(next);
    setLinkDraft(null);
    saveDismissedPairs(dossierId, asset.hash, next).catch((err: unknown) => console.error('MarkNeurone: cannot save dismissed links', err));
  };

  const openLinkDraft = (from: Annotation, to: Annotation) => {
    setPending(null);
    setDraft(null);
    setLinkDraft(buildLinkDraft(elementOf(from)!, from, elementOf(to)!, to));
  };

  /** Click on a highlight: select it (Ctrl/Cmd adds to the selection) and show its sheet. */
  const selectHighlight = (hit: Annotation, additive: boolean) => {
    if (additive) {
      setSelectedIds((ids) => (ids.includes(hit.id) ? ids.filter((id) => id !== hit.id) : [...ids, hit.id]));
      return;
    }
    setSelectedAnnotationId(hit.id);
    if (hit.orphan) setActiveOrphanId(hit.id);
    else if (targetsLink(hit) && hit.targetId) showLink(hit.targetId);
    else if (hit.targetId) showElement(hit.targetId);
  };

  /**
   * Reads a rectangle drawn on a page: rendered at 300 dpi, cleaned (without
   * deskew, unreliable on a few words, and without table rules), recognized.
   * The passage keeps what was read; the form shows the image so that the
   * user corrects it, or types a handwritten passage the OCR could not read.
   */
  const onZone = (pageNumber: number, rect: Rect, client: Rect) => {
    const mode = zoneMode;
    setZoneMode(false);
    // While a model is built, a zone frames one element: the model finds the others.
    if (modelDraft) {
      frameElement(pageNumber, rect);
      return;
    }
    const unit = { left: rect.left / scale, top: rect.top / scale, right: rect.right / scale, bottom: rect.bottom / scale };
    if (mode === 'image') void captureImageArea(pageNumber, unit, client);
    else void readArea(pageNumber, [unit], client);
  };

  /** Reads the rectangle of a selection again, at high resolution: same passage, better reading. */
  const rereadSelection = (passage: Passage) => {
    const size = sizes[passage.page - 1];
    if (!size || !passage.quads.length) return;
    // One rectangle per line of the selection, with a small margin.
    const margin = 2;
    const parts = passage.quads.map((q) => {
      const r = pdfQuadToViewport(q, size.transform);
      return { left: Math.max(0, r.left - margin), top: Math.max(0, r.top - margin), right: Math.min(size.width, r.right + margin), bottom: Math.min(size.height, r.bottom + margin) };
    });
    setPending(null);
    void readArea(passage.page, parts, passage.clientBox, {
      quads: passage.quads,
      ...(passage.textRange ? { textRange: passage.textRange } : {}),
      ...(passage.origin ? { origin: passage.origin } : {}),
      ...(passage.suggestion ? { suggestion: passage.suggestion } : {}),
    });
  };

  /** Rectangle of a page (page units at scale 1) rendered at `factor`. */
  const renderArea = async (pageNumber: number, unit: Rect, factor: number): Promise<HTMLCanvasElement> => {
    const page = await opened!.doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: factor });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((unit.right - unit.left) * factor));
    canvas.height = Math.max(1, Math.round((unit.bottom - unit.top) * factor));
    await page.render({ canvas, viewport, transform: [1, 0, 0, 1, -unit.left * factor, -unit.top * factor] }).promise;
    return canvas;
  };

  /**
   * Framed picture (photo, signature, stamp, diagram): no OCR, the user names
   * the element, and the picture can go onto it.
   */
  const captureImageArea = async (pageNumber: number, unit: Rect, client: Rect) => {
    const size = sizes[pageNumber - 1];
    if (!opened || !size) return;
    const quad = viewportRectToPdf(unit, size.transform) as Quad;
    setZoneBusy({ page: pageNumber, quad });
    try {
      // High enough for a photo, capped so that a whole page stays a small file.
      const longest = Math.max(unit.right - unit.left, unit.bottom - unit.top);
      const canvas = await renderArea(pageNumber, unit, Math.min(OCR_SCALE, AREA_MAX_PX / longest));
      setPending({
        page: pageNumber,
        quads: [quad],
        text: '',
        area: true,
        preview: { image: canvas.toDataURL('image/jpeg', AREA_JPEG_QUALITY), lines: [], framed: true },
        clientBox: client,
      });
    } catch (err) {
      console.error('MarkNeurone: picture capture failed', err);
      api.toast.error(t('area_error'));
    } finally {
      setZoneBusy(null);
    }
  };

  /**
   * OCR of rectangles of a page (page units at scale 1): a framed zone, or the
   * lines of a selection, each read on its own so that a selection over two
   * lines does not take in the rest of them.
   */
  const readArea = async (pageNumber: number, parts: Rect[], client: Rect, keep: Partial<Passage> = {}) => {
    const size = sizes[pageNumber - 1];
    if (!opened || !size || !parts.length) return;
    const unit = {
      left: Math.min(...parts.map((r) => r.left)),
      top: Math.min(...parts.map((r) => r.top)),
      right: Math.max(...parts.map((r) => r.right)),
      bottom: Math.max(...parts.map((r) => r.bottom)),
    };
    const quad = viewportRectToPdf(unit, size.transform) as Quad;
    setZoneBusy({ page: pageNumber, quad });
    try {
      const engine = await import('../services/ocrEngine.ts');
      const canvas = await renderArea(pageNumber, unit, OCR_SCALE);
      const image = canvas.toDataURL('image/png');
      const texts: string[] = [];
      const lines: { t: string; c: number }[][] = [];
      let sum = 0;
      let count = 0;
      for (const part of parts) {
        const piece = document.createElement('canvas');
        const x = Math.round((part.left - unit.left) * OCR_SCALE);
        const y = Math.round((part.top - unit.top) * OCR_SCALE);
        piece.width = Math.max(1, Math.round((part.right - part.left) * OCR_SCALE));
        piece.height = Math.max(1, Math.round((part.bottom - part.top) * OCR_SCALE));
        piece.getContext('2d')!.drawImage(canvas, x, y, piece.width, piece.height, 0, 0, piece.width, piece.height);
        const prepared = await engine.preprocessImage(piece, { deskew: false, dropColor: getSettings().ocr.dropColor, ruleMinRun: ZONE_RULE_MIN_RUN });
        const read = buildOcrPage(await engine.recognize(prepared.canvas), { width: prepared.canvas.width, height: prepared.canvas.height, scale: OCR_SCALE, skew: 0 });
        const text = ocrPageText(read).text.trim();
        if (text) texts.push(text);
        for (const l of read.lines) {
          lines.push(l.w.map((w) => ({ t: w.t, c: w.c })));
          for (const w of l.w) {
            sum += w.c;
            count++;
          }
        }
      }
      const text = texts.join(' ');
      const pageOcr = ocrPages[String(pageNumber)];
      const range = pageOcr ? rangeInBox(pageOcr, [unit.left, unit.top, unit.right, unit.bottom]) : null;
      setPending({
        page: pageNumber,
        quads: [quad],
        text,
        ...(range ? { textRange: range } : {}),
        ...(text ? { context: text } : {}),
        ocr: { rawText: text, confidence: count ? Math.round(sum / count) : 0 },
        preview: { image, lines, framed: true },
        clientBox: client,
        ...keep,
      });
    } catch (err) {
      console.error('MarkNeurone: zone reading failed', err);
      api.toast.error(t('zone_error'));
    } finally {
      setZoneBusy(null);
    }
  };

  /**
   * On a scanned page, the passage keeps what the machine read and how sure it
   * was, with the image of the passage to check the reading against.
   */
  const withOcrReading = (passage: Passage): Passage => {
    const ocr = ocrPages[String(passage.page)];
    if (!ocr || !passage.textRange) return passage;
    const [start, end] = passage.textRange;
    const image = root ? cropPage(root, passage.page, passage.quads, sizes[passage.page - 1], scale) : null;
    return {
      ...passage,
      ocr: { rawText: passage.text, confidence: rangeConfidence(ocr, start, end) ?? ocr.confidence },
      ...(image ? { preview: { image, lines: wordsInRange(ocr, start, end) } } : {}),
    };
  };

  /** The press began on the scrollbar: its release is no click on the document. */
  const pressOnScrollbar = React.useRef(false);
  /** Drag that moves the document; `moved` once it went past a click. */
  const panning = React.useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [grabbing, setGrabbing] = React.useState(false);
  const onMouseDown = (e: ReactTypes.MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    pressOnScrollbar.current =
      e.clientX - box.left >= e.currentTarget.clientLeft + e.currentTarget.clientWidth ||
      e.clientY - box.top >= e.currentTarget.clientTop + e.currentTarget.clientHeight;
    if (pressOnScrollbar.current || zoneMode) return;
    // The hand tool, the middle button, or the margin around the pages move
    // the document; elsewhere a drag selects text.
    const onPage = isElement(e.target) && !!e.target.closest('.mn-page');
    if (!(e.button === 1 || (e.button === 0 && (panMode || !onPage)))) return;
    // No text selection, and no autoscroll for the middle button.
    e.preventDefault();
    const root = e.currentTarget;
    const win = root.ownerDocument.defaultView ?? window;
    panning.current = { x: e.clientX, y: e.clientY, left: root.scrollLeft, top: root.scrollTop, moved: false };
    const onMove = (ev: MouseEvent) => {
      const p = panning.current;
      if (!p) return;
      if (!p.moved && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 4) return;
      if (!p.moved) setGrabbing(true);
      p.moved = true;
      root.scrollLeft = p.left - (ev.clientX - p.x);
      root.scrollTop = p.top - (ev.clientY - p.y);
    };
    const onUp = () => {
      win.removeEventListener('mousemove', onMove);
      win.removeEventListener('mouseup', onUp);
      setGrabbing(false);
      // After the document's own mouseup, which needs to know the drag moved.
      setTimeout(() => {
        panning.current = null;
      });
    };
    win.addEventListener('mousemove', onMove);
    win.addEventListener('mouseup', onUp);
  };

  const onMouseUp = (e: ReactTypes.MouseEvent) => {
    if (e.button !== 0) return;
    // Dragging the scrollbar to a far page keeps the selection (a link across pages).
    if (pressOnScrollbar.current) {
      pressOnScrollbar.current = false;
      return;
    }
    // The end of a pan, not a click.
    if (panning.current?.moved) return;
    // The end of a zone drag, handled by the zone layer.
    if (isElement(e.target) && e.target.closest('[data-zone-layer], [data-cooccurrence]')) return;
    const selection = readerWindow().getSelection();
    if (!selection || selection.isCollapsed) {
      const hit = annotationAt(e.target, e.clientX, e.clientY, sizes, scale, clickable);
      if (hit) {
        // The element's sheet takes the panel back from the form.
        setFormModelId(null);
        setFormSelected(null);
        selectHighlight(hit, e.ctrlKey || e.metaKey);
        return;
      }
      if (modelDraft) {
        const hit = modelTextAt(e.target, e.clientX, e.clientY);
        if (hit && openModelMenu(hit, e.clientX, e.clientY)) return;
      }
      const formHit = modelDraft ? null : formMarkAt(e.target, e.clientX, e.clientY);
      if (formHit) {
        setFormSelected(formHit.blockKey ?? DOCUMENT_KEY);
        setSheetCollapsed(false);
        return;
      }
      const suggestion = suggestionAt(e.target, e.clientX, e.clientY);
      const passage = suggestion ? suggestionPassage(suggestion) : null;
      if (passage) {
        dropWaitingDraft();
        setPending(passage);
      }
      // A click on nothing clears the selection and the sheet, unless a form is being filled.
      else if (!e.ctrlKey && !e.metaKey && !draft && !linkDraft) {
        setSelectedIds([]);
        showElement(null);
      }
      return;
    }
    // Hidden text is not selected, even by a double click under the mask.
    if (masked) {
      selection.removeAllRanges();
      return;
    }
    const result = capturePassage(selection, sizes, scale);
    // While a model is built, the selection is never left on the page, read or not: nothing there
    // cancels it, and it would be taken again at each click.
    if (modelDraft) selection.removeAllRanges();
    if (!result) return;
    if ('error' in result) {
      api.toast.warning(t('selection_multipage'));
      return;
    }
    // While a model is built, a selected text is an example given to the model, not a highlight.
    if (modelDraft) {
      const { page, textRange: range } = result.passage;
      if (!range) return;
      const within = modelTexts().filter(({ mark: m }) => m.page === page && m.start < range[1] && range[0] < m.end);
      const told = new Set(within.map(({ mark: m }) => `${m.sectionId}|${m.role === 'title' ? `title:${m.text}` : (m.label ?? m.answers ?? m.text)}`));
      // Over several texts, the selection describes a zone like a frame drawn around them.
      if (told.size > 1) describeElement(page, (m) => m.start < range[1] && range[0] < m.end);
      else {
        const hit = within.find((h) => h.mark.role === 'value') ?? within[0];
        if (hit) openModelMenu(hit, e.clientX, e.clientY);
      }
      return;
    }
    dropWaitingDraft();
    setPending(withOcrReading(result.passage));
  };

  /**
   * A property, event or location still waiting for its element is given up
   * when another passage is selected: its highlight would otherwise stay on
   * the page with no form in sight to finish or cancel it.
   */
  const dropWaitingDraft = () => {
    if (draft && draft.gesture !== 'element' && !activeElementId) setDraft(null);
  };

  const cancelPending = React.useCallback(() => setPending(null), []);
  const applyGesture = (gesture: Gesture, passage: Passage) => {
    setLinkDraft(null);
    setDraft({ gesture, passage });
    setPending(null);
  };
  const chooseGesture = (gesture: Gesture) => {
    if (pending) applyGesture(gesture, pending);
  };
  const draftDone = React.useCallback(() => {
    setDraft(null);
    readerWindow().getSelection()?.removeAllRanges();
  }, []);

  /** Shows every occurrence of a highlight's text in the document. */
  const selectSameText = (hit: Annotation) => {
    // Every occurrence, converted or not, through the search: framed, counted
    // and browsable, starting from the clicked one.
    const query = trimPunctuation(hit.text);
    const found = findInPages(effectiveTexts.map((p) => p.text), query);
    const here = found.findIndex((f) => f.page === hit.page && hit.textRange && f.start < hit.textRange[1] && f.end > hit.textRange[0]);
    setSearchOpen(true);
    setQuery(query);
    setHitIndex(Math.max(0, here));
  };

  /** Scrolls the document to a passage and marks it. */
  const gotoAnnotation = (annotation: Annotation) => {
    setSelectedAnnotationId(annotation.id);
    // A link drawn between two highlights has no passage of its own: go to the first of them.
    const own = placed.find((x) => x.id === annotation.id) ?? annotation;
    const a = own.quads.length && !isDeducedLinkPassage(own)
      ? own
      : (annotation.linkAnchors ?? []).map((id) => placed.find((x) => x.id === id)).find((x): x is Annotation => !!x) ?? annotation;
    if (!root || !sizes[a.page - 1]) return;
    // The highlight as drawn, when it is: what the user sees is where we go.
    const drawn = [...root.querySelectorAll<HTMLElement>(`[data-annotation-id="${CSS.escape(a.id)}"]`)];
    if (drawn.length) {
      const rootTop = root.getBoundingClientRect().top;
      const highest = Math.min(...drawn.map((el) => el.getBoundingClientRect().top));
      root.scrollTo({ top: Math.max(0, root.scrollTop + highest - rootTop - root.clientHeight / 3), behavior: 'smooth' });
      return;
    }
    let top = PADDING;
    for (let i = 0; i < a.page - 1; i++) top += Math.floor(sizes[i].height * scale) + PAGE_GAP;
    const first = (placed.find((p) => p.id === a.id) ?? a).quads[0];
    const offset = first ? pdfQuadToViewport(first, scaleTransform(sizes[a.page - 1].transform, scale)).top : 0;
    root.scrollTo({ top: Math.max(0, top + offset - root.clientHeight / 3), behavior: 'smooth' });
  };

  // A passage asked from outside (ZN's side panel): shown once the document,
  // its annotations and, for a text document, the laid out sheet are ready.
  const focusDone = React.useRef<object | null>(null);
  React.useEffect(() => {
    if (!focus || focusDone.current === focus.target || !root || !sizes.length) return;
    const a = placed.find((x) => x.id === focus.annotationId);
    if (!a || (textDoc && !a.quads.length)) return;
    focusDone.current = focus.target;
    selectHighlight(a, false);
    gotoAnnotation(a);
  });

  // L links the two selected elements; Escape clears a multiple selection.
  // Capture phase on document: runs before the reader's own Escape handling.
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // An open context menu, or ZN's map picker, handles its own keys.
      if (menu || isMapPickerOpen()) return;
      // Ctrl+F searches the whole document (the browser's find only sees rendered pages).
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        openSearch();
        return;
      }
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.key === 'Escape' && zoneMode) {
        e.stopImmediatePropagation();
        setZoneMode(false);
        return;
      }
      if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey && !pending) {
        e.stopImmediatePropagation();
        e.preventDefault();
        toggleMasked();
        return;
      }
      if ((e.key === 'z' || e.key === 'Z') && !e.ctrlKey && !e.metaKey && !e.altKey && !pending && opened) {
        e.stopImmediatePropagation();
        e.preventDefault();
        setZoneMode((on) => (on === 'text' ? false : 'text'));
        return;
      }
      if ((e.key === 'i' || e.key === 'I') && !e.ctrlKey && !e.metaKey && !e.altKey && !pending && opened) {
        e.stopImmediatePropagation();
        e.preventDefault();
        setZoneMode((on) => (on === 'image' ? false : 'image'));
        return;
      }
      if (e.key === 'Escape' && selectedIds.length > 1) {
        e.stopImmediatePropagation();
        setSelectedIds([]);
        return;
      }
      if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey && !pending && linkPair) {
        e.stopImmediatePropagation();
        e.preventDefault();
        openLinkDraft(linkPair.from, linkPair.to);
      }
    };
    const doc = readerDocument();
    doc.addEventListener('keydown', onKeyDown, true);
    return () => doc.removeEventListener('keydown', onKeyDown, true);
  });

  const linkDone = React.useCallback(() => {
    setLinkDraft(null);
    setSelectedIds([]);
  }, []);

  // ─── Context menu ────────────────────────────────────────

  const { Highlighter, Tag, Calendar, Link2, Copy, PanelRightOpen, Trash2 } = api.icons;

  const onContextMenu = (e: ReactTypes.MouseEvent) => {
    e.preventDefault();
    setPending(null);
    // Right-click leaves the zone tool, as Escape does.
    if (zoneMode) {
      setZoneMode(false);
      return;
    }
    const at = { x: e.clientX, y: e.clientY };
    const selection = readerWindow().getSelection();
    if (selection && !selection.isCollapsed) {
      const result = capturePassage(selection, sizes, scale);
      if (result && 'passage' in result) {
        const passage = result.passage;
        setMenu({
          ...at,
          header: `« ${passage.text.length > 40 ? `${passage.text.slice(0, 40)}…` : passage.text} »`,
          sections: [
            [
              { id: 'element', label: t('gesture_element'), icon: Highlighter, shortcut: 'E', action: () => applyGesture('element', passage) },
              { id: 'property', label: t('gesture_property'), icon: Tag, shortcut: 'P', action: () => applyGesture('property', passage) },
              { id: 'event', label: t('gesture_event'), icon: Calendar, shortcut: 'V', action: () => applyGesture('event', passage) },
              { id: 'location', label: t('gesture_location'), icon: api.icons.MapPin, shortcut: 'G', action: () => applyGesture('location', passage) },
            ],
            [{ id: 'copy', label: t('menu_copy'), icon: Copy, shortcut: 'Ctrl+C', action: () => void navigator.clipboard.writeText(passage.text) }],
          ],
        });
        return;
      }
    }
    const hit = annotationAt(e.target, e.clientX, e.clientY, sizes, scale, clickable);
    if (hit) {
      if (hit.orphan) {
        // Quick reattachment onto the element shown in the sheet, when there is one.
        const shown = sheetElementId && elements.some((el) => el.id === sheetElementId) ? sheetElementId : null;
        const quick: MenuItem[] =
          shown && hit.kind !== 'link' && hit.kind !== 'event'
            ? [{
                id: 'reattach-shown',
                label: t('menu_reattach_to', { name: nameOf(shown) }),
                icon: Link2,
                action: () => {
                  reattachToElement(docCtx, hit, shown)
                    .then(() => showElement(shown))
                    .catch((err: unknown) => {
                      console.error('MarkNeurone: reattachment failed', err);
                      api.toast.error(t('write_error'));
                    });
                },
              }]
            : [];
        setMenu({
          ...at,
          header: t('orphan_title'),
          sections: [
            [{ id: 'reattach', label: t('menu_reattach'), icon: PanelRightOpen, action: () => selectHighlight(hit, false) }, ...quick],
            [{
              id: 'remove',
              label: t('menu_remove_highlight'),
              icon: Trash2,
              danger: true,
              action: () => {
                deleteAnnotation(docCtx, hit).catch((err: unknown) => {
                  console.error('MarkNeurone: cannot remove highlight', err);
                  api.toast.error(t('write_error'));
                });
              },
            }],
          ],
        });
        return;
      }
      const hitElement = elementOf(hit);
      const selected = selectedAnnotationId ? annotations.find((a) => a.id === selectedAnnotationId) : undefined;
      const selectedElement = selected ? elementOf(selected) : null;
      const linkItems: MenuItem[] = [];
      const pair = linkPair && (hit.id === linkPair.from.id || hit.id === linkPair.to.id) ? linkPair : null;
      if (pair) {
        // Right-click on one of two Ctrl+clicked highlights: offer that pair.
        linkItems.push({
          id: 'link-pair',
          label: t('menu_link_to', { from: nameOf(elementOf(pair.from)!), to: nameOf(elementOf(pair.to)!) }),
          icon: Link2,
          shortcut: 'L',
          action: () => openLinkDraft(pair.from, pair.to),
        });
      } else if (hitElement && selected && selectedElement && selectedElement !== hitElement && elements.some((el) => el.id === selectedElement)) {
        linkItems.push({
          id: 'link',
          label: t('menu_link_to', { from: nameOf(selectedElement), to: nameOf(hitElement) }),
          icon: Link2,
          action: () => openLinkDraft(selected, hit),
        });
      }
      const label = targetsLink(hit) ? (links.find((l) => l.id === hit.targetId)?.label || t('link_unnamed')) : nameOf(hit.targetId ?? '');
      setMenu({
        ...at,
        header: label,
        sections: [
          [
            { id: 'open', label: t('menu_open_sheet'), icon: PanelRightOpen, action: () => selectHighlight(hit, false) },
            ...(hit.kind === 'link' || hit.area ? [] : [{ id: 'same', label: t('menu_select_same'), icon: api.icons.ListChecks, action: () => selectSameText(hit) }]),
          ],
          linkItems,
          // Found by OneNeurone, accepted all at once: kept or rejected here, one by one.
          ...(hit.status === 'suggested'
            ? [[{
                id: 'validate',
                label: t('passage_validate'),
                icon: api.icons.Check,
                action: () => {
                  validatePassage(docCtx, hit).catch((err: unknown) => {
                    console.error('MarkNeurone: cannot validate a passage', err);
                    api.toast.error(t('write_error'));
                  });
                },
              }]]
            : []),
          [{
            id: 'remove',
            label: t(hit.status === 'suggested' ? 'passage_reject' : 'menu_remove_highlight'),
            icon: hit.status === 'suggested' ? api.icons.X : Trash2,
            danger: true,
            title: t('delete_passage'),
            action: () => {
              deleteAnnotation(docCtx, hit).catch((err: unknown) => {
                console.error('MarkNeurone: cannot remove highlight', err);
                api.toast.error(t('write_error'));
              });
            },
          }],
        ],
      });
      return;
    }
    const suggestion = suggestionAt(e.target, e.clientX, e.clientY);
    const suggested = suggestion ? suggestionPassage(suggestion) : null;
    if (suggested) {
      setMenu({
        ...at,
        header: suggestionTitle(suggested),
        sections: [
          [
            { id: 'element', label: t('gesture_element'), icon: Highlighter, shortcut: 'E', action: () => applyGesture('element', suggested) },
            { id: 'property', label: t('gesture_property'), icon: Tag, shortcut: 'P', action: () => applyGesture('property', suggested) },
            { id: 'event', label: t('gesture_event'), icon: Calendar, shortcut: 'V', action: () => applyGesture('event', suggested) },
            { id: 'location', label: t('gesture_location'), icon: api.icons.MapPin, shortcut: 'G', action: () => applyGesture('location', suggested) },
          ],
          [{ id: 'reject', label: t('suggestion_reject'), icon: api.icons.X, action: () => reject(suggested) }],
        ],
      });
      return;
    }
    setMenu({
      ...at,
      sections: [
        ...(opened
          ? [[
              { id: 'zone', label: t('zone_read'), icon: api.icons.SquareDashed, shortcut: 'Z', action: () => setZoneMode('text') },
              { id: 'area', label: t('area_read'), icon: api.icons.Image, shortcut: 'I', action: () => setZoneMode('image') },
            ]]
          : []),
        [
        { id: 'zoom-in', label: t('viewer_zoom_in'), icon: ZoomIn, action: () => stepZoom(1) },
        { id: 'zoom-out', label: t('viewer_zoom_out'), icon: ZoomOut, action: () => stepZoom(-1) },
        { id: 'fit', label: t('viewer_fit_width'), icon: MoveHorizontal, action: () => setZoom('fit') },
        ],
      ],
    });
  };

  const reveal = (elementId: string) => {
    onMinimize();
    revealOnCanvas(elementId);
  };

  /** ZN's map picker lives in its detail panel; the plugin only leads there. */
  const pickOnMap = (elementId: string) => {
    reveal(elementId);
    api.stores.useUIStore.getState().setSidePanelTab('detail');
    api.toast.info(t('geo_pick_toast'));
  };

  // ─── OCR ─────────────────────────────────────────────────

  // Cached results first: a document is never recognized twice. Reset and
  // reload on every document, including the same file added again (new
  // asset id, same hash): a reset without reload left the OCR waiting.
  React.useEffect(() => {
    let cancelled = false;
    setOcrPages({});
    setOcrLoaded(false);
    setOcrFailed([]);
    setOcrCurrent(null);
    setOcrClearing(false);
    loadOcr(dossierId, asset.hash)
      .then((doc) => {
        if (cancelled) return;
        setOcrPages(doc.pages);
        setOcrLoaded(true);
      })
      .catch((err: unknown) => {
        console.error('MarkNeurone: cannot load OCR cache', err);
        if (!cancelled) setOcrLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [dossierId, asset.id, asset.hash]);

  const currentPageRef = React.useRef(currentPage);
  currentPageRef.current = currentPage;
  const engineUsed = React.useRef(false);

  // Background OCR of scanned pages, one at a time, starting from the page
  // on screen when each page starts (scrolling does not interrupt a page).
  React.useEffect(() => {
    if (!opened || !report || !ocrLoaded || ocrPaused) return;
    const pending = report.imagePages.filter((n) => !ocrPages[String(n)] && !ocrFailed.includes(n));
    if (!pending.length) return;
    const from = currentPageRef.current;
    const pageNumber = pending.find((n) => n >= from) ?? pending[0];
    let cancelled = false;
    setOcrCurrent(pageNumber);
    setOcrPercent(0);
    // Rendering and preprocessing count for the first 10 %, recognition for the rest.
    const progress = (fraction: number) => {
      if (!cancelled) setOcrPercent(Math.round(10 + fraction * 90));
    };
    (async () => {
      engineUsed.current = true;
      const engine = await import('../services/ocrEngine.ts');
      const page = await opened.doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: OCR_SCALE });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      if (cancelled) return;
      const prepared = await engine.preprocessImage(canvas, { dropColor: getSettings().ocr.dropColor });
      if (cancelled) return;
      progress(0);
      const lines = await engine.recognize(prepared.canvas, progress);
      if (cancelled) return;
      const result = buildOcrPage(lines, { width: prepared.canvas.width, height: prepared.canvas.height, scale: OCR_SCALE, skew: prepared.skew });
      await saveOcrPage(dossierId, asset.hash, pageNumber, result);
      if (!cancelled) setOcrPages((prev) => ({ ...prev, [String(pageNumber)]: result }));
    })()
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error('MarkNeurone: OCR failed on page', pageNumber, err);
        setOcrFailed((failed) => [...failed, pageNumber]);
      });
    // ocrCurrent is not cleared when a page ends: the next run sets it at
    // once, and clearing it showed "starting" for a frame between pages.
    return () => {
      cancelled = true;
    };
  }, [opened, report, ocrLoaded, ocrPaused, ocrPages, ocrFailed]);

  // The engine (several megabytes of WASM and model) is released with the reader.
  React.useEffect(
    () => () => {
      if (engineUsed.current) import('../services/ocrEngine.ts').then((m) => m.stopOcr());
    },
    [],
  );

  /** Page texts for search: OCR text replaces the (empty) text of scanned pages. */
  const effectiveTexts = React.useMemo<PageText[]>(
    () =>
      pageTexts.map((p, i) => {
        const ocr = ocrPages[String(i + 1)];
        return ocr ? ocrPageText(ocr) : p;
      }),
    [pageTexts, ocrPages],
  );

  const cooccurrenceScope = getSettings().links.cooccurrence;
  const possibleLinks = React.useMemo(() => {
    if (cooccurrenceScope === 'off') return [];
    const linked = new Set(links.map((l) => pairKey(l.fromId, l.toId)));
    return cooccurrences(effectiveTexts.map((p) => p.text), placed, cooccurrenceScope, linked, dismissedPairs)
      .filter((c) => elements.some((el) => el.id === c.from.targetId) && elements.some((el) => el.id === c.to.targetId));
  }, [cooccurrenceScope, effectiveTexts, placed, links, elements, dismissedPairs, settingsVersion]);
  const marksByPage = React.useMemo(() => {
    const byPage = new Map<number, PageMark[]>();
    for (const c of possibleLinks) {
      const list = byPage.get(c.page) ?? [];
      list.push({ key: c.key, quads: [...c.from.quads, ...c.to.quads], title: t('cooccurrence_mark', { from: nameOf(c.from.targetId!), to: nameOf(c.to.targetId!) }) });
      byPage.set(c.page, list);
    }
    return byPage;
  }, [possibleLinks, elements]);

  // ─── Pre-highlighting ────────────────────────────────────

  // Off when a document is first read, then as the user leaves it.
  const [suggestionsOn, setSuggestionsOn] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    setSuggestionsOn(false);
    loadViewPrefs(dossierId, asset.hash)
      .then((prefs) => {
        if (!cancelled) setSuggestionsOn(prefs.suggestions);
      })
      .catch((err: unknown) => console.error('MarkNeurone: cannot load reader preferences', err));
    return () => {
      cancelled = true;
    };
  }, [dossierId, asset.hash]);
  const toggleSuggestions = () => {
    const next = !suggestionsOn;
    setSuggestionsOn(next);
    saveViewPrefs(dossierId, asset.hash, { suggestions: next }).catch((err: unknown) =>
      console.error('MarkNeurone: cannot save reader preferences', err));
  };

  /** Names the dictionary looks for: labels, and values of the profile's alias properties. */
  const assets: { id: string; filename: string }[] = api.stores.useDossierStore((s: { assets: { id: string; filename: string }[] }) => s.assets);
  const named = React.useMemo<NamedElement[]>(
    () =>
      elements
        .filter((el) => isGraphElement(el) && el.label?.trim() && !isDocumentCarrier(el, assets))
        .map((el) => ({
          id: el.id,
          label: el.label,
          aliases: el.properties
            .filter((pr) => typeof pr.value === 'string' && getProfile().aliasKeys.some((k) => k.toLowerCase() === pr.key.toLowerCase()))
            .map((pr) => pr.value as string),
        })),
    [elements, assets, settingsVersion],
  );

  // ─── Form reading ────────────────────────────────────────
  // Offered when the first page matches an imported model, applied on request.

  const [formModelId, setFormModelId] = React.useState<string | null>(null);
  const [formSelected, setFormSelected] = React.useState<string | null>(null);
  /** A model being drafted or changed: the reader shows what it reads. */
  const [modelDraft, setModelDraft] = React.useState<FormDraft | null>(null);
  /**
   * A new model is built from examples: what the first reading of the
   * document understood, kept to answer the texts the user designates.
   * Null while an existing model is changed.
   */
  const [modelDetected, setModelDetected] = React.useState<FormDraft | null>(null);
  /** The models panel: every model of the settings, managed from the reader. */
  const [modelsOpen, setModelsOpen] = React.useState(false);
  React.useEffect(() => {
    setFormModelId(null);
    setFormSelected(null);
    setModelDraft(null);
    setModelDetected(null);
    setModelsOpen(false);
  }, [asset.id]);
  const allModels = React.useMemo(() => getSettings().formModels, [settingsVersion]);
  const matchingModels = React.useMemo(
    () => (formPages.length ? getSettings().formModels.filter((m) => matchesSignature(formPages[0], m)) : []),
    [formPages, settingsVersion],
  );
  const savedModel = matchingModels.find((m) => m.id === formModelId) ?? null;
  const drafted = React.useMemo(() => (modelDraft ? normalizeFormModel(draftToRaw(modelDraft)) : null), [modelDraft]);
  // While editing, the document is read before the model can be saved (no name or first page text yet).
  const readable = React.useMemo(() => (modelDraft ? readableModel(modelDraft) : null), [modelDraft]);
  const formModel: FormModel | null = modelDraft ? readable : savedModel;
  const formReading = React.useMemo(() => (formModel ? readForm(formPages, formModel) : null), [formModel, formPages]);
  const formMarks = React.useMemo<FormHighlight[]>(
    () => (formModel && formReading ? formHighlights(formReading.blocks.map((b) => blockDraft(b, formModel)), documentRows(formReading), modelDraft ? [] : annotations) : []),
    [formModel, formReading, annotations, modelDraft],
  );
  /** While a model is edited: what it makes of each text of the document, those it does not read included. */
  const modelMarks = React.useMemo<FormMark[]>(() => {
    if (!modelDraft || !formModel) return [];
    // Sections of text are left to the usual highlighting; a section of the document is meant to have fields.
    const textSections = new Set(modelDraft.sections.filter((s) => s.kind === 'text' || s.kind === 'note' || s.kind === 'list').map((s) => s.id));
    return marksOfForm(formPages, formModel, textSections);
  }, [modelDraft, formModel, formPages]);
  /** Texts the first reading understood and the model does not keep yet: offered as examples. */
  const candidateMarks = React.useMemo<FormMark[]>(() => {
    const candidate = modelDraft && modelDetected ? readableModel(modelDetected) : null;
    if (!candidate) return [];
    const understood = marksOfForm(formPages, candidate).filter((m) => exampleActions(m, modelDraft!).length > 0);
    // What the first reading did not understand: a value is told by the text left of it on its row.
    const deduced = formModel
      ? marksOfForm(formPages, formModel, new Set())
          .filter((m) => m.role === 'unread' && exampleActions(m, modelDraft!).length > 0)
          .filter((m) => !understood.some((u) => u.page === m.page && u.start < m.end && m.start < u.end))
      : [];
    return [...understood, ...deduced];
  }, [modelDraft, modelDetected, formModel, formPages]);
  /**
   * Texts the model does not read. Built from examples, a model reports them
   * only in the sections the user began to describe, and not the texts
   * still offered as examples: a page nothing was said of stays plain.
   */
  const unreadMarks = React.useMemo(() => {
    const unread = modelMarks.filter((m) => m.role === 'unread');
    if (!modelDetected) return unread;
    return unread.filter((m) => m.sectionId !== null && !candidateMarks.some((c) => c.page === m.page && c.start < m.end && m.start < c.end));
  }, [modelMarks, modelDetected, candidateMarks]);
  const modelChecks = React.useMemo<FormCheck[]>(
    () => (modelDraft && formModel && formReading ? formChecks(formModel, formReading, [...modelMarks.filter((m) => m.role !== 'unread'), ...unreadMarks]) : []),
    [modelDraft, formModel, formReading, modelMarks, unreadMarks],
  );
  const [unreadIndex, setUnreadIndex] = React.useState(0);
  const [hoveredField, setHoveredField] = React.useState<{ sectionId: string | null; label: string } | null>(null);
  const [editorFocus, setEditorFocus] = React.useState<{ sectionId: string; n: number } | null>(null);
  const focusedValues = React.useMemo(
    () => (modelDraft && hoveredField && formReading ? valuesOfField(formReading, hoveredField.sectionId, hoveredField.label) : []),
    [modelDraft, hoveredField, formReading],
  );
  /** Frames of the sections and of the elements the edited model finds, by page. */
  const framesByPage = React.useMemo(() => {
    const byPage = new Map<number, PageFrame[]>();
    if (!modelDraft) return byPage;
    const frames = new Map<string, PageFrame & { page: number; titleOnly: boolean }>();
    const labelled = new Set<string>();
    for (const m of modelMarks) {
      const section = m.sectionId ? modelDraft.sections.find((s) => s.id === m.sectionId) : undefined;
      // A text the model does not read belongs to no frame: it may be the title of a section to come.
      if (!section || m.role === 'unread') continue;
      const add = (key: string, level: PageFrame['level'], label?: string) => {
        const frame = frames.get(key) ?? { key, page: m.page, level, sectionId: section.id, ranges: [], titleOnly: true, ...(label ? { label } : {}), ...(editorFocus?.sectionId === section.id ? { selected: true } : {}) };
        frame.ranges.push({ start: m.start, end: m.end });
        if (m.role !== 'title') frame.titleOnly = false;
        frames.set(key, frame);
      };
      add(`s:${m.page}:${section.id}`, 'section');
      if (m.block === undefined) continue;
      // Named on the first page it is on.
      const id = `${section.id}:${m.block}`;
      const first = !labelled.has(id) || frames.has(`b:${m.page}:${id}`);
      labelled.add(id);
      add(`b:${m.page}:${id}`, 'block', first ? `${section.tag.trim() || section.title || t('gesture_element')} ${m.block + 1}` : undefined);
    }
    for (const frame of frames.values()) {
      // A section of text has nothing but its title to frame.
      if (frame.titleOnly) continue;
      byPage.set(frame.page, [...(byPage.get(frame.page) ?? []), frame]);
    }
    return byPage;
  }, [modelDraft, modelMarks, editorFocus?.sectionId]);
  /** A new model from the document's fonts, or the open model with the labels it lacks. */
  const editModel = (model: FormModel | null) => {
    const detected = draftFromPages(formPages, model?.name ?? '');
    // What the draft copied from the document is reviewed before the model is saved or exported.
    const known = model ? draftFromModel(model) : undefined;
    // Forms with boxes and PDF form fields are not read text by text: nothing to frame or to
    // designate on their pages, their first model is shown whole.
    const byExample = !model && (!detected.layout || detected.layout === 'columns');
    let next = withDocumentTexts(known ? withDetected(known, detected) : byExample ? blankDraft(detected) : detected, detected, known);
    setModelDetected(byExample ? detected : null);
    // A new model starts by framing one element of the document.
    if (byExample) setZoneMode('text');
    if (!model) {
      const taken = new Set(getSettings().formModels.map((m) => m.id));
      let id = next.id;
      for (let n = 2; taken.has(id); n++) id = `${next.id}-${n}`;
      next = { ...next, id };
    }
    setModelDraft(next);
    setFormSelected(null);
    setSheetCollapsed(false);
  };
  const saveModel = () => {
    const model = drafted?.model;
    if (!model) return;
    storeModel(model)
      .then(() => {
        setModelDraft(null);
        setModelDetected(null);
        setModelsOpen(false);
        setFormModelId(model.id);
        api.toast.success(t('model_saved', { name: model.name }));
      })
      .catch((err: unknown) => {
        console.error('MarkNeurone: cannot save the form model', err);
        api.toast.error(t('write_error'));
      });
  };
  const exportModel = () => {
    if (drafted?.model) downloadModel(drafted.model);
  };
  const issueText = (i: ModelIssue) => t(`form_issue_${i.reason}`, { section: i.section ?? t('form_document'), subject: i.subject ?? '' });
  const importModel = async (file: File) => {
    const { model, dropped } = await readModelFile(file);
    if (!model) {
      api.toast.error(`${t('settings_forms_invalid')} ${dropped.map(issueText).join(' ; ')}`.trim());
      return;
    }
    try {
      await storeModel(model);
    } catch (err) {
      console.error('MarkNeurone: cannot save the form model', err);
      api.toast.error(t('write_error'));
      return;
    }
    if (dropped.length) api.toast.warning(t('settings_forms_dropped', { name: model.name, list: dropped.map(issueText).join(' ; ') }));
    else api.toast.success(t('model_saved', { name: model.name }));
  };
  const deleteModel = (model: FormModel) => {
    if (formModelId === model.id) setFormModelId(null);
    removeModel(model.id).catch((err: unknown) => {
      console.error('MarkNeurone: cannot delete the form model', err);
      api.toast.error(t('write_error'));
    });
  };
  const closeForms = () => {
    setModelDraft(null);
    setModelDetected(null);
    setModelsOpen(false);
    setFormModelId(null);
    setFormSelected(null);
  };
  const openForm = (id: string) => {
    setFormModelId(id);
    setFormSelected(null);
    setSheetCollapsed(false);
  };
  const toggleForm = () => {
    if (modelDraft || modelsOpen || formModel) closeForms();
    else if (matchingModels.length === 1) openForm(matchingModels[0].id);
    else {
      setModelsOpen(true);
      setSheetCollapsed(false);
    }
  };

  // A value of the form says more than a pattern on the same passage.
  const suggestions = React.useMemo<Suggestion[]>(() => {
    const all = suggestionsOn ? buildSuggestions(effectiveTexts.map((p) => p.text), named, annotations, getSettings().identifiers.countries) : [];
    return formMarks.length ? all.filter((s) => !formMarks.some((f) => f.page === s.page && f.start < s.end && s.start < f.end)) : all;
  }, [suggestionsOn, effectiveTexts, named, annotations, settingsVersion, formMarks]);

  const suggestionsByPage = React.useMemo(() => {
    const tagSets: ZnTagSet[] = api.stores.useTagSetStore.getState().getAll();
    const tagColorOf = (elementId: string) => {
      const tag = elements.find((el) => el.id === elementId)?.tags[0];
      return tag ? tagSets.find((ts) => ts.name.toLowerCase() === tag.toLowerCase())?.defaultVisual.color ?? null : null;
    };
    const byPage = new Map<number, PageSuggestion[]>();
    for (const s of suggestions) {
      // A known name takes its element's tag color; homonyms of different colors stay neutral.
      const colors = new Set((s.elementIds ?? []).map(tagColorOf));
      const color = colors.size === 1 ? [...colors][0] ?? SUGGESTION_COLOR : SUGGESTION_COLOR;
      const list = byPage.get(s.page) ?? [];
      list.push({ key: s.key, start: s.start, end: s.end, color });
      byPage.set(s.page, list);
    }
    // While a model is built, what names an element stands out from its properties.
    const names = modelDraft && formModel && formReading ? formReading.blocks.map((b) => blockDraft(b, formModel).nameAnchor) : [];
    const focused = (f: { page: number; start: number; end: number }) => [...focusedValues, ...names].some((v) => v.page === f.page && v.start === f.start && v.end === f.end);
    for (const f of formMarks) {
      const list = byPage.get(f.page) ?? [];
      list.push({ key: f.key, start: f.start, end: f.end, color: FORM_COLOR, ...(focused(f) ? { focused: true as const } : {}) });
      byPage.set(f.page, list);
    }
    // A field read but not offered has no mark of its own: its values drawn here.
    for (const v of focusedValues) {
      if (formMarks.some((f) => f.page === v.page && f.start === v.start && f.end === v.end)) continue;
      const list = byPage.get(v.page) ?? [];
      list.push({ key: `focus:${v.page}:${v.start}:${v.end}`, start: v.start, end: v.end, color: FORM_COLOR, focused: true });
      byPage.set(v.page, list);
    }
    for (const u of unreadMarks) {
      const list = byPage.get(u.page) ?? [];
      list.push({ key: `unread:${u.page}:${u.start}`, start: u.start, end: u.end, color: UNREAD_COLOR, unread: true });
      byPage.set(u.page, list);
    }
    // Values the model could keep, shown like any suggestion waiting for an answer.
    for (const c of candidateMarks) {
      if (c.role !== 'value' && !c.answers) continue;
      const list = byPage.get(c.page) ?? [];
      list.push({ key: `candidate:${c.page}:${c.start}:${c.end}`, start: c.start, end: c.end, color: SUGGESTION_COLOR });
      byPage.set(c.page, list);
    }
    return byPage;
  }, [suggestions, elements, tagSetMap, formMarks, unreadMarks, focusedValues, candidateMarks, modelDraft, formModel, formReading]);

  /** Form value under a click, measured on the rendered text layer. */
  const formMarkAt = (target: EventTarget | null, x: number, y: number): FormHighlight | null => {
    const pageEl = isElement(target) ? (target.closest('.mn-page') as HTMLElement | null) : null;
    const layer = pageEl?.querySelector('.textLayer') as HTMLElement | null;
    if (!pageEl || !layer || !formMarks.length) return null;
    const page = Number(pageEl.dataset.pageNumber);
    const origin = layer.getBoundingClientRect();
    const px = x - origin.left;
    const py = y - origin.top;
    return (
      formMarks.find(
        (f) => f.page === page && rangeBoxes(layer, f.start, f.end).some((r) => px >= r.left - 1 && px <= r.right + 1 && py >= r.top - 1 && py <= r.bottom + 1),
      ) ?? null
    );
  };

  /**
   * A text of the document while a model is built: what the model makes of
   * it, or (`example`) what the first reading understood and the model
   * does not keep yet. What the model could keep comes first (a label read
   * only to bound the values around it is still to be kept), then what it
   * keeps, then the texts nothing reads.
   */
  interface ModelText { mark: FormMark; example: boolean }
  const modelTexts = (): ModelText[] => [
    ...candidateMarks.map((mark) => ({ mark, example: true })),
    ...modelMarks.filter((m) => m.role !== 'unread').map((mark) => ({ mark, example: false })),
    ...modelMarks.filter((m) => m.role === 'unread').map((mark) => ({ mark, example: false })),
  ];
  /** Under a click, measured on the rendered text layer. */
  const modelTextAt = (target: EventTarget | null, x: number, y: number): ModelText | null => {
    const pageEl = isElement(target) ? (target.closest('.mn-page') as HTMLElement | null) : null;
    const layer = pageEl?.querySelector('.textLayer') as HTMLElement | null;
    if (!pageEl || !layer) return null;
    const page = Number(pageEl.dataset.pageNumber);
    const origin = layer.getBoundingClientRect();
    const px = x - origin.left;
    const py = y - origin.top;
    return (
      modelTexts().find(
        ({ mark: u }) => u.page === page && rangeBoxes(layer, u.start, u.end).some((r) => px >= r.left - 1 && px <= r.right + 1 && py >= r.top - 1 && py <= r.bottom + 1),
      ) ?? null
    );
  };
  /** Texts of a page with where they are drawn, in reading order: rows from the top, each from the left. */
  const placedOnPage = (pageNumber: number, marks: FormMark[]): { mark: FormMark; box: Rect }[] => {
    const layer = root?.querySelector(`.mn-page[data-page-number="${pageNumber}"] .textLayer`) as HTMLElement | null;
    if (!layer) return [];
    return marks
      .filter((mark) => mark.page === pageNumber)
      .flatMap((mark) => {
        const box = rangeBoxes(layer, mark.start, mark.end)[0];
        return box ? [{ mark, box }] : [];
      })
      .sort((a, b) => (Math.abs(a.box.top - b.box.top) > (a.box.bottom - a.box.top) / 2 ? a.box.top - b.box.top : a.box.left - b.box.left));
  };

  /**
   * One element of the document described by the texts it holds: a zone
   * drawn around it, or a selection running over several texts. `inZone`
   * tells the texts of the zone among those of the page.
   */
  const describeElement = (pageNumber: number, inZone: (mark: FormMark, box: Rect) => boolean) => {
    if (!modelDraft) return;
    const within = (marks: FormMark[]) => placedOnPage(pageNumber, marks).filter((x) => inZone(x.mark, x.box)).map((x) => x.mark);
    const nothingYet = !modelDraft.sections.some((s) => s.kind !== 'text') && !modelDraft.header.some((f) => f.type !== 'skip');
    let next = applyZone(modelDraft, modelDetected ?? modelDraft, within(modelTexts().map((x) => x.mark)));
    if (next === modelDraft && modelDetected && !modelDraft.layout && nothingYet) {
      // Nothing told a label in the zone, read line by line: the document may have its labels left of
      // their values. The zone is read again in columns, and the model follows. Only before anything
      // is described, and never back from columns, which the first reading chose on firm grounds: a
      // zone on a title page must not change how the rest of the document is read.
      const other: FormDraft = { ...modelDraft, layout: 'columns' };
      const model = readableModel(other);
      const again = model ? applyZone(other, modelDetected, within(marksOfForm(formPages, model, new Set()).filter((m) => m.role === 'unread'))) : other;
      if (again !== other) {
        next = again;
        // What the first reading understood was told the other way: its titles stay, its labels do not.
        setModelDetected({ ...modelDetected, layout: 'columns', header: [], sections: modelDetected.sections.map((s) => ({ ...s, fields: [], startsWith: '' })) });
      }
    }
    if (next === modelDraft) {
      api.toast.warning(t('model_zone_nothing'));
      // Nothing described yet: the next drag frames again, it does not select text.
      if (modelDetected && nothingYet) setZoneMode('text');
      return;
    }
    setModelDraft(next);
    const changed = next.sections.find((s, i) => s !== modelDraft.sections[i]);
    if (changed) setEditorFocus((f) => ({ sectionId: changed.id, n: (f?.n ?? 0) + 1 }));
  };

  /** A zone drawn around one element of the document, in page CSS pixels. */
  const frameElement = (pageNumber: number, rect: Rect) =>
    describeElement(pageNumber, (_, box) => {
      const x = (box.left + box.right) / 2;
      const y = (box.top + box.bottom) / 2;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    });

  /** The menu of a text of the document, for the model being built. False when nothing can be said of it. */
  const openModelMenu = ({ mark, example }: ModelText, x: number, y: number): boolean => {
    if (!modelDraft) return false;
    const icons: Record<MarkAction | ExampleAction, ReactTypes.ElementType> = {
      label: api.icons.Tag, opensBlock: api.icons.Rows3, title: api.icons.Heading, signature: api.icons.Fingerprint, ignore: api.icons.EyeOff,
      notTitle: api.icons.X, opens: api.icons.Rows3, notOpens: api.icons.X, name: api.icons.Type ?? api.icons.Tag, addName: api.icons.Plus ?? api.icons.Tag, skip: api.icons.EyeOff, empty: api.icons.CircleSlash ?? api.icons.X,
      element: api.icons.Box ?? api.icons.Tag, property: api.icons.Tag,
    };
    // The text itself, without the rest of its line.
    const own = effectiveTexts[mark.page - 1]?.text.slice(mark.start, mark.end) ?? mark.text;
    // Before the first title: the section that opens with the document, when the model has it.
    const sectionOf = (d: FormDraft) => d.sections.find((s) => (s.id === mark.sectionId || (mark.sectionId === null && s.fromStart)) && s.kind !== 'text' && s.kind !== 'note')?.id ?? '__header';
    const focus = (sectionId: string) => setEditorFocus((f) => ({ sectionId, n: (f?.n ?? 0) + 1 }));
    const examples = example && modelDetected ? exampleActions(mark, modelDraft) : [];
    // A text nothing read may also be a title the first reading missed.
    const all: MarkAction[] = example ? (mark.role === 'unread' ? ['title'] : []) : markActions(mark, modelDraft);
    // "Do not report" only for a text that is reported.
    const actions = all.filter((action) => action !== 'ignore' || unreadMarks.includes(mark));
    // The page answers the click: the editor shows the section of a text the model keeps.
    if (!example && mark.role !== 'unread') focus(sectionOf(modelDraft));
    if (!examples.length && !actions.length) return false;
    const label = (action: MarkAction | ExampleAction) => (action === 'element' || action === 'property' ? t(`gesture_${action}`) : t(`model_line_${action}`));
    setMenu({
      x,
      y,
      header: `« ${own.length > 40 ? `${own.slice(0, 40)}…` : own} »`,
      sections: [
        [
          ...examples.map((action) => ({
            id: action,
            label: label(action),
            icon: icons[action],
            action: () => {
              const next = applyExample(modelDraft, modelDetected!, mark, action);
              setModelDraft(next);
              focus(sectionOf(next));
            },
          })),
          ...actions.map((action) => ({
            id: action,
            label: label(action),
            icon: icons[action],
            action: () => {
              const next = applyMarkAction(modelDraft, mark, action, own);
              setModelDraft(next);
              // What the first reading understood follows a title added or removed.
              if (modelDetected && (action === 'title' || action === 'notTitle')) setModelDetected(applyMarkAction(modelDetected, mark, action, own));
              if (action === 'ignore' || action === 'notTitle' || action === 'empty' || next === modelDraft) return;
              // The section the text went to, opened in the editor.
              const into = action === 'title' ? next.sections.find((s) => !modelDraft.sections.some((o) => o.id === s.id))?.id : sectionOf(next);
              if (into) focus(into);
            },
          })),
        ],
      ],
    });
    return true;
  };

  /** Suggestion under a click, measured on the rendered text layer. */
  const suggestionAt = (target: EventTarget | null, x: number, y: number): Suggestion | null => {
    const pageEl = isElement(target) ? (target.closest('.mn-page') as HTMLElement | null) : null;
    const layer = pageEl?.querySelector('.textLayer') as HTMLElement | null;
    if (!pageEl || !layer || !suggestions.length) return null;
    const page = Number(pageEl.dataset.pageNumber);
    const origin = layer.getBoundingClientRect();
    const px = x - origin.left;
    const py = y - origin.top;
    return (
      suggestions.find(
        (s) => s.page === page && rangeBoxes(layer, s.start, s.end).some((r) => px >= r.left - 1 && px <= r.right + 1 && py >= r.top - 1 && py <= r.bottom + 1),
      ) ?? null
    );
  };

  /** The suggested passage, ready for the same choices as a manual selection. */
  const suggestionPassage = (s: Suggestion): Passage | null => {
    if (!root) return null;
    const passage = passageFromOffsets(root, s.page, s.start, s.end, sizes, scale);
    if (!passage) return null;
    return withOcrReading({
      ...passage,
      origin: s.source,
      suggestion: {
        kind: s.kind,
        ...(s.checksumOk !== undefined ? { checksumOk: s.checksumOk } : {}),
        ...(s.suspect ? { suspect: true } : {}),
        ...(s.elementIds ? { elementIds: s.elementIds } : {}),
      },
    });
  };

  /**
   * What a suggestion was recognized as: its type, or the element already in
   * the dossier, shown with its tag color as on the canvas.
   */
  const suggestionLabel = (p: Passage): { title: string; titleColor?: string | null; titleHint?: string } | null => {
    const s = p.suggestion;
    if (!s) return null;
    if (s.kind !== 'name') return { title: t(`suggestion_kind_${s.kind}`) };
    const ids = s.elementIds ?? [];
    if (ids.length > 1) return { title: t('suggestion_homonyms', { count: ids.length }), titleColor: null };
    const element = elements.find((el) => el.id === ids[0]);
    const tag = element?.tags[0];
    const tagSets: ZnTagSet[] = api.stores.useTagSetStore.getState().getAll();
    const color = tag ? tagSets.find((ts) => ts.name.toLowerCase() === tag.toLowerCase())?.defaultVisual.color ?? null : null;
    return { title: element?.label ?? '', titleColor: color, titleHint: t('suggestion_known', { name: element?.label ?? '' }) };
  };
  const suggestionTitle = (p: Passage) => {
    const label = suggestionLabel(p);
    return label?.titleHint ?? label?.title;
  };

  const reject = (p: Passage) => {
    setPending(null);
    rejectSuggestion(docCtx, p).catch((err: unknown) => {
      console.error('MarkNeurone: cannot dismiss suggestion', err);
      api.toast.error(t('write_error'));
    });
  };

  // ─── Search ──────────────────────────────────────────────

  const hits = React.useMemo<SearchHit[]>(
    () => (searchOpen && query.trim() ? findInPages(effectiveTexts.map((p) => p.text), query) : []),
    [searchOpen, query, effectiveTexts],
  );
  const currentHit = hits.length ? hits[Math.min(hitIndex, hits.length - 1)] : null;
  const hitsByPage = React.useMemo(() => {
    const byPage = new Map<number, { start: number; end: number; current: boolean }[]>();
    for (const hit of hits) {
      const list = byPage.get(hit.page) ?? [];
      list.push({ start: hit.start, end: hit.end, current: hit === currentHit });
      byPage.set(hit.page, list);
    }
    return byPage;
  }, [hits, currentHit]);

  /** Scrolls so that a hit sits in the upper third, from pdf.js item positions. */
  const scrollToHit = (hit: SearchHit) => {
    if (!root || !sizes[hit.page - 1]) return;
    let top = PADDING;
    for (let i = 0; i < hit.page - 1; i++) top += Math.floor(sizes[i].height * scale) + PAGE_GAP;
    const page = effectiveTexts[hit.page - 1];
    let y = 0;
    if (page?.starts.length) {
      let item = 0;
      while (item + 1 < page.starts.length && page.starts[item + 1] <= hit.start) item++;
      y = (page.ys[item] ?? 0) * scale;
    } else {
      // Text document: measured on the sheet, which is always rendered.
      const layer = root.querySelector(`.mn-page[data-page-number="${hit.page}"] .textLayer`) as HTMLElement | null;
      y = (layer && rangeBoxes(layer, hit.start, hit.end)[0]?.top) ?? 0;
    }
    root.scrollTo({ top: Math.max(0, top + y - root.clientHeight / 3), behavior: 'smooth' });
  };

  React.useEffect(() => {
    if (currentHit) scrollToHit(currentHit);
  }, [currentHit]);

  const stepHit = (direction: 1 | -1) => {
    if (!hits.length) return;
    setHitIndex((i) => (Math.min(i, hits.length - 1) + direction + hits.length) % hits.length);
  };
  const openSearch = () => {
    setSearchOpen(true);
    // Prefill with the current text selection, as browsers do.
    const selected = readerWindow().getSelection()?.toString().trim();
    if (selected && selected.length < 80) {
      setQuery(selected);
      setHitIndex(0);
    }
    setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 0);
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
    setHitIndex(0);
  };

  const toolButton = 'p-1.5 rounded text-text-secondary hover:bg-bg-secondary disabled:opacity-40';

  // Proposal read in the first page's header (OCR text once recognized); never applied by itself.
  const firstPageText = effectiveTexts[0]?.text ?? '';
  const proposedReference = React.useMemo(() => detectReference(firstPageText), [firstPageText]);
  const commitReference = (value: string) => {
    const next = cleanReference(value);
    setReferenceDraft(null);
    if (next === reference) return;
    saveReference(dossierId, asset.hash, next)
      .then(() => {
        setReference(next);
        const plan = planRelabel({ dossierId, asset, reference: next }, annotations);
        setRelabel(relabelCount(plan) ? plan : null);
      })
      .catch((err: unknown) => {
        console.error('MarkNeurone: cannot save the document reference', err);
        api.toast.error(t('reference_error'));
      });
  };
  const referenceField = referenceDraft !== null
    ? h('input', {
        autoFocus: true,
        value: referenceDraft,
        placeholder: asset.filename,
        'aria-label': t('reference_label'),
        className: 'px-2 py-1 text-xs bg-bg-primary border border-border-default rounded focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary',
        style: { width: 240 },
        onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => setReferenceDraft(e.target.value),
        // Saved on blur only; Enter blurs, Escape blurs without saving.
        onBlur: () => {
          if (referenceCancelled.current) setReferenceDraft(null);
          else commitReference(referenceDraft);
          referenceCancelled.current = false;
        },
        onKeyDown: (e: ReactTypes.KeyboardEvent<HTMLInputElement>) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            referenceCancelled.current = true;
            e.currentTarget.blur();
          }
        },
      })
    : h(React.Fragment, null,
        h('button', {
          type: 'button',
          onClick: () => setReferenceDraft(reference),
          title: t('reference_label'),
          className: `inline-flex items-center gap-1 px-1.5 py-1 rounded hover:bg-bg-secondary truncate ${reference ? 'text-text-primary' : 'text-text-tertiary'}`,
          style: { maxWidth: 240 },
        }, h(api.icons.FileText, { size: 12, className: 'shrink-0' }), h('span', { className: 'truncate' }, reference || asset.filename)),
        !reference && proposedReference
          ? h('button', {
              type: 'button',
              onClick: () => commitReference(proposedReference),
              title: t('reference_use'),
              className: 'text-accent hover:underline truncate',
              style: { maxWidth: 220 },
            }, proposedReference)
          : null);

  // After a change of reference: offer to rewrite the sources already written.
  const relabelBar = relabel
    ? h('div', { className: 'flex items-center gap-2 px-4 py-2 border-b border-border-default text-xs text-text-secondary' },
        h(api.icons.FileText, { size: 14, className: 'text-text-tertiary shrink-0' }),
        t('reference_relabel', { count: relabelCount(relabel) }),
        h('button', {
          type: 'button',
          className: 'ml-2 text-xs text-accent hover:underline',
          onClick: () => {
            const plan = relabel;
            setRelabel(null);
            applyRelabel(plan).catch((err: unknown) => {
              console.error('MarkNeurone: cannot update sources', err);
              api.toast.error(t('reference_relabel_error'));
            });
          },
        }, t('reference_relabel_action')),
        h('button', { type: 'button', className: 'ml-2 text-xs text-accent hover:underline', onClick: () => setRelabel(null) }, t('reference_relabel_skip')))
    : null;

  // Every highlight of the document, and on request what was created from them only.
  const askClear = () => setClearing({ plan: planClear(annotations), objects: true });
  const clearObjects = clearing ? clearing.plan.elementIds.length + clearing.plan.linkIds.length : 0;
  const clearBar = clearing
    ? h('div', { className: 'flex items-center gap-2 px-4 py-2 border-b border-border-default text-xs text-text-secondary' },
        h(api.icons.Trash2, { size: 14, className: 'text-text-tertiary shrink-0' }),
        h('span', null, t('clear_all_confirm', { count: clearing.plan.annotations.length })),
        clearObjects
          ? h('label', { className: 'flex items-center gap-1.5 ml-2' },
              h('input', {
                type: 'checkbox',
                checked: clearing.objects,
                onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => setClearing({ ...clearing, objects: e.target.checked }),
              }),
              t('clear_all_objects', { count: clearObjects }))
          : null,
        h('button', {
          type: 'button',
          className: 'ml-2 text-xs text-accent hover:underline',
          onClick: () => {
            const { plan, objects } = clearing;
            setClearing(null);
            setFormSelected(null);
            clearDocument(dossierId, plan, objects).catch((err: unknown) => {
              console.error('MarkNeurone: cannot clear the document', err);
              api.toast.error(t('write_error'));
            });
          },
        }, t('clear_all_action')),
        h('button', { type: 'button', className: 'ml-2 text-xs text-accent hover:underline', onClick: () => setClearing(null) }, t('cancel')))
    : null;

  /**
   * Hands the document, or the selected part of it, to OneNeurone: its panel
   * shows what it extracted, the reader is minimized (its passages appear as
   * they are accepted). Offsets refer to these pages.
   */
  const extractWithOne = (range?: { page: number; start: number; end: number }) => {
    if (!extraction) return;
    const documents = [{
      label: reference || asset.filename,
      documentHash: asset.hash,
      elementIds: elements.filter((el) => el.assetIds?.includes(asset.id)).map((el) => el.id),
      pages: effectiveTexts.map((p) => p.text),
      ...(range ? { range } : {}),
    }];
    if (!sendToExtraction(extraction, dossierId, documents)) {
      api.toast.error(t('extraction_error'));
      return;
    }
    setPending(null);
    onMinimize();
    api.toast.info(t('extraction_sent'));
  };

  /** Toggles a framing tool; a pending selection is dropped, as with the keys. */
  const frameButton = (mode: 'text' | 'image', label: string, Icon: ReactTypes.ElementType) =>
    h('button', {
      onClick: () => {
        setPending(null);
        setZoneMode((on) => (on === mode ? false : mode));
      },
      disabled: !ready,
      'aria-pressed': zoneMode === mode,
      title: label,
      'aria-label': label,
      className: `p-1.5 rounded disabled:opacity-40 ${zoneMode === mode ? 'text-accent bg-accent/10 hover:bg-accent/20' : 'text-text-secondary hover:bg-bg-secondary'}`,
    }, h(Icon, { size: 14 }));

  /** Passage of a form value: measured when its page is rendered, later otherwise. */
  const formPassageOf = (anchor: ValueAnchor, text: string): Passage => {
    const measured = root ? passageFromOffsets(root, anchor.page, anchor.start, anchor.end, sizes, scale) : null;
    return {
      ...(measured ?? { page: anchor.page, quads: [], clientBox: { left: 0, top: 0, right: 0, bottom: 0 } }),
      text,
      textRange: [anchor.start, anchor.end],
      origin: 'profile',
    };
  };
  const formGoto = (anchor: ValueAnchor) => scrollToHit({ page: anchor.page, start: anchor.start, end: anchor.end });

  const toolbar = h(
    'div',
    { className: 'flex items-center gap-3 px-4 py-1.5 border-b border-border-default bg-bg-secondary text-xs text-text-secondary' },
    opened
      ? h('span', null, t('viewer_page', { current: currentPage, total: opened.doc.numPages }))
      : textDoc ? null : h('span', null, t('viewer_loading')),
    referenceField,
    searchOpen
      ? h('div', { className: 'flex items-center gap-1' },
          h(api.icons.Search, { size: 14, className: 'text-text-tertiary shrink-0' }),
          h('input', {
            ref: searchInputRef,
            value: query,
            placeholder: t('search_placeholder'),
            'aria-label': t('search_placeholder'),
            className: 'px-2 py-1 text-xs bg-bg-primary border border-border-default rounded focus:outline-none focus:border-accent text-text-primary placeholder:text-text-tertiary',
            style: { width: 220 },
            onChange: (e: ReactTypes.ChangeEvent<HTMLInputElement>) => {
              setQuery(e.target.value);
              setHitIndex(0);
            },
            onKeyDown: (e: ReactTypes.KeyboardEvent) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                stepHit(e.shiftKey ? -1 : 1);
              } else if (e.key === 'Escape') {
                // Close the search, not the reader.
                e.stopPropagation();
                closeSearch();
              }
            },
          }),
          h('span', { className: 'text-center', style: { minWidth: 48 } },
            query.trim() ? (hits.length ? `${Math.min(hitIndex, hits.length - 1) + 1} / ${hits.length}` : t('search_none')) : ''),
          h('button', { onClick: () => stepHit(-1), disabled: !hits.length, title: t('search_previous'), className: toolButton }, h(api.icons.ChevronUp, { size: 14 })),
          h('button', { onClick: () => stepHit(1), disabled: !hits.length, title: t('search_next'), className: toolButton }, h(api.icons.ChevronDown, { size: 14 })),
          h('button', { onClick: closeSearch, title: t('search_close'), className: toolButton }, h(api.icons.X, { size: 14 })))
      : h('button', { onClick: openSearch, disabled: !ready, title: t('search_open'), className: toolButton }, h(api.icons.Search, { size: 14 })),
    h('button', {
      onClick: toggleSuggestions,
      disabled: !ready,
      'aria-pressed': suggestionsOn,
      title: t(suggestionsOn ? 'suggestions_hide' : 'suggestions_show'),
      // Grey when off, accent when on: the icon alone tells the state.
      className: `p-1.5 rounded disabled:opacity-40 ${suggestionsOn ? 'text-accent bg-accent/10 hover:bg-accent/20' : 'text-text-secondary hover:bg-bg-secondary'}`,
    }, h(api.icons.Sparkles, { size: 14 })),
    formPages.length
      ? h('button', {
          onClick: toggleForm,
          disabled: !ready,
          'aria-pressed': !!formModel || modelsOpen,
          title: modelDraft || modelsOpen || formModel
            ? t('form_close')
            : matchingModels.length === 1 ? t('form_open_named', { name: matchingModels[0].name }) : t('models_title'),
          className: `p-1.5 rounded disabled:opacity-40 ${formModel || modelsOpen ? 'text-accent bg-accent/10 hover:bg-accent/20' : 'text-text-secondary hover:bg-bg-secondary'}`,
        }, h(api.icons.ClipboardList, { size: 14 }))
      : null,
    // Framing tools, as in the context menu (PDF only).
    opened
      ? h('div', { className: 'flex items-center gap-1' },
          frameButton('text', `${t('zone_read')} (Z)`, api.icons.SquareDashed),
          frameButton('image', `${t('area_read')} (I)`, api.icons.Image))
      : null,
    extraction
      ? h('button', {
          onClick: () => extractWithOne(),
          disabled: !ready,
          title: t('extraction_document'),
          'aria-label': t('extraction_document'),
          className: toolButton,
        }, h(api.icons.BrainCircuit, { size: 14 }))
      : null,
    h('div', { className: 'flex items-center gap-1 ml-auto' },
      h('button', {
        onClick: toggleMasked,
        disabled: !ready,
        'aria-pressed': masked,
        title: t(masked ? 'viewer_unmask' : 'viewer_mask'),
        className: `p-1.5 rounded disabled:opacity-40 ${masked ? 'text-accent bg-accent/10 hover:bg-accent/20' : 'text-text-secondary hover:bg-bg-secondary'}`,
      }, h(masked ? api.icons.EyeOff : api.icons.Eye, { size: 14 })),
      h('button', {
        onClick: () => setPanMode((on) => !on),
        disabled: !ready,
        'aria-pressed': panMode,
        title: t(panMode ? 'viewer_pan_off' : 'viewer_pan_on'),
        className: `p-1.5 rounded disabled:opacity-40 ${panMode ? 'text-accent bg-accent/10 hover:bg-accent/20' : 'text-text-secondary hover:bg-bg-secondary'}`,
      }, h(api.icons.Hand, { size: 14 })),
      h('button', { onClick: () => stepZoom(-1), disabled: !ready, title: t('viewer_zoom_out'), className: toolButton }, h(ZoomOut, { size: 14 })),
      h('span', { className: 'text-center', style: { minWidth: 40 } }, `${percent} %`),
      h('button', { onClick: () => stepZoom(1), disabled: !ready, title: t('viewer_zoom_in'), className: toolButton }, h(ZoomIn, { size: 14 })),
      h('button', {
        onClick: () => setZoom('fit'),
        disabled: !ready,
        title: t('viewer_fit_width'),
        className: `${toolButton}${zoom === 'fit' ? ' bg-bg-tertiary' : ''}`,
      }, h(MoveHorizontal, { size: 14 })),
    ),
    h('span', { className: 'font-mono', title: `SHA-256 ${asset.hash}` }, `SHA-256 ${asset.hash.slice(0, 12)}`),
  );

  // Two elements selected with Ctrl+click: offer the link. Floating over the
  // document, so that showing it never moves the page under the mouse.
  const linkBanner = linkPair && !linkDraft
    ? h('div', {
        className: 'absolute z-10 flex items-center gap-2 px-3 py-1.5 bg-bg-primary border border-accent/30 rounded sketchy-border-soft panel-shadow text-xs text-text-primary',
        style: { top: 8, left: '50%', transform: 'translateX(-50%)', maxWidth: 'calc(100% - 32px)' },
      },
        h('span', { className: 'truncate' }, `${nameOf(elementOf(linkPair.from)!)} → ${nameOf(elementOf(linkPair.to)!)}`),
        h('button', {
          type: 'button',
          onClick: () => openLinkDraft(linkPair.from, linkPair.to),
          title: t('link_pair_action'),
          'aria-label': t('link_pair_action'),
          className: 'ml-auto p-1 rounded text-accent hover:bg-accent/20',
        }, h(Link2, { size: 14 })),
        h('button', { type: 'button', onClick: () => setSelectedIds([]), title: t('clear_selection'), className: 'p-1 text-text-tertiary hover:text-text-secondary' },
          h(api.icons.X, { size: 12 })))
    : null;

  // Scanned pages: OCR progress, or what was recognized.
  let notice: ReactTypes.ReactNode = null;
  /** Only a failure is a warning; progress and result are plain information. */
  let noticeWarning = false;
  if (report && report.imagePages.length) {
    const total = report.imagePages.length;
    const done = report.imagePages.filter((n) => ocrPages[String(n)]).length;
    const noticeButton = (label: string, onClick: () => void) =>
      h('button', { type: 'button', onClick, className: 'ml-2 text-xs text-accent hover:underline' }, label);
    const recognized = report.imagePages.map((n) => ocrPages[String(n)]).filter((o): o is OcrPage => !!o);
    const meanConfidence = recognized.length ? Math.round(recognized.reduce((sum, o) => sum + o.confidence, 0) / recognized.length) : 0;
    // Deleted on request; the OCR stays paused until the user resumes it.
    const clearOcr = () => {
      setOcrPaused(true);
      setOcrClearing(false);
      deleteOcr(dossierId, asset.hash)
        .then(() => {
          setOcrPages({});
          setOcrFailed([]);
        })
        .catch((err: unknown) => {
          console.error('MarkNeurone: cannot delete the recognized text', err);
          api.toast.error(t('ocr_clear_error'));
        });
    };
    const clearButton = done > 0 ? noticeButton(t('ocr_clear'), () => setOcrClearing(true)) : null;
    if (ocrClearing) {
      notice = h(React.Fragment, null,
        t('ocr_clear_confirm'),
        noticeButton(t('ocr_clear_action'), clearOcr),
        noticeButton(t('cancel'), () => setOcrClearing(false)));
    } else if (done < total - ocrFailed.length && !ocrPaused) {
      notice = h(React.Fragment, null,
        ocrCurrent ? t('ocr_running', { done, total }) : t('ocr_starting', { done, total }),
        ocrCurrent
          ? h('div', {
              role: 'progressbar',
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': ocrPercent,
              'aria-label': t('ocr_page_progress', { page: ocrCurrent, percent: ocrPercent }),
              title: t('ocr_page_progress', { page: ocrCurrent, percent: ocrPercent }),
              className: 'w-24 h-1.5 rounded bg-bg-tertiary overflow-hidden shrink-0',
            }, h('div', { className: 'h-full bg-accent', style: { width: `${ocrPercent}%` } }))
          : null,
        noticeButton(t('ocr_pause'), () => setOcrPaused(true)));
    } else if (ocrPaused && done < total) {
      notice = h(React.Fragment, null, t('ocr_paused', { done, total }), noticeButton(t('ocr_resume'), () => setOcrPaused(false)), clearButton);
    } else if (ocrFailed.length) {
      noticeWarning = true;
      notice = h(React.Fragment, null,
        t('ocr_failed', { pages: ocrFailed.join(', '), done, total }),
        noticeButton(t('ocr_retry'), () => setOcrFailed([])),
        clearButton);
    } else {
      notice = h(React.Fragment, null, t('ocr_done', { count: done, confidence: meanConfidence }), clearButton);
    }
  }

  const documentColumn = h(
    'div',
    { className: 'flex flex-col flex-1 min-w-0 min-h-0' },
    toolbar,
    relabelBar,
    clearBar,
    notice
      ? h('div', { className: 'flex items-center gap-2 px-4 py-2 border-b border-border-default text-xs text-text-secondary tabular-nums' },
          noticeWarning
            ? h(TriangleAlert, { size: 14, className: 'text-warning shrink-0' })
            : h(api.icons.ScanText, { size: 14, className: 'text-text-tertiary shrink-0' }),
          notice)
      : null,
    h('div', { className: 'relative flex flex-col flex-1 min-h-0' },
    linkBanner,
    h(
      'div',
      {
        ref: setRoot,
        onScroll,
        onMouseDown,
        onMouseUp,
        onMouseMove,
        onContextMenu,
        className: `flex-1 overflow-auto bg-bg-tertiary${grabbing ? ' mn-grabbing' : panMode ? ' mn-pan' : ''}${masked ? ' mn-masked' : ''}`,
        style: { padding: PADDING },
      },
      error ? h('p', { className: 'text-sm text-error' }, error) : null,
      (opened || textDoc) && root
        ? sizes.map((size, i) =>
            h(PdfPage, {
              key: i + 1,
              doc: opened?.doc ?? null,
              blocks: textDoc?.blocks ?? null,
              onHeight: textDoc ? onSheetHeight : undefined,
              onTextLayer,
              pageNumber: i + 1,
              size,
              scale,
              root,
              highlights: highlightsByPage.get(i + 1) ?? NO_HIGHLIGHTS,
              arcs: arcsByPage.get(i + 1) ?? NO_ARCS,
              searchHits: hitsByPage.get(i + 1) ?? NO_SEARCH_HITS,
              suggestions: suggestionsByPage.get(i + 1) ?? NO_SUGGESTIONS,
              marks: marksByPage.get(i + 1) ?? NO_MARKS,
              onMark: (key: string) => openPossibleLink(key, i + 1),
              frames: framesByPage.get(i + 1) ?? NO_FRAMES,
              zoneMode: !!zoneMode,
              onZone,
              ocr: ocrPages[String(i + 1)] ?? null,
            }))
        : null,
    )),
  );

  return h(
    'div',
    { className: 'flex flex-1 min-h-0', style: { '--mn-panel-width': `${panelWidth}px` } as ReactTypes.CSSProperties },
    documentColumn,
    sheetCollapsed
      ? null
      : h('div', {
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': t('panel_resize'),
          title: t('panel_resize'),
          onPointerDown: startPanelResize,
          onDoubleClick: () => {
            setPanelWidth(PANEL_DEFAULT);
            try {
              localStorage.removeItem(PANEL_WIDTH_KEY);
            } catch {
              // Nothing remembered.
            }
          },
          className: 'w-1 shrink-0 -mr-1 z-10 cursor-col-resize hover:bg-accent/40 active:bg-accent/60',
        }),
    sheetCollapsed
      ? h('aside', { className: 'w-12 shrink-0 border-l border-border-default bg-bg-primary flex flex-col items-center py-2' },
          h('button', {
            onClick: () => setSheetCollapsed(false),
            title: t('sheet_expand'),
            'aria-label': t('sheet_expand'),
            className: 'p-2 rounded text-text-secondary hover:text-text-primary hover:bg-bg-secondary',
          }, h(api.icons.PanelRightOpen, { size: 18 })))
      : null,
    sheetCollapsed ? null : modelDraft ? h(FormModelEditor, {
      draft: modelDraft,
      onChange: setModelDraft,
      model: formModel,
      reading: formReading,
      issues: drafted?.dropped ?? [],
      checks: modelChecks,
      onHoverField: setHoveredField,
      focus: editorFocus,
      onFocus: (sectionId: string | null) => setEditorFocus((f) => (sectionId === null ? null : { sectionId, n: (f?.n ?? 0) + 1 })),
      onGoTo: (at: ValueAnchor) => scrollToHit(at),
      onNextUnread: () => {
        if (!unreadMarks.length) return;
        const i = unreadIndex % unreadMarks.length;
        scrollToHit(unreadMarks[i]);
        setUnreadIndex(i + 1);
      },
      canSave: !!drafted?.model,
      onSave: saveModel,
      onExport: exportModel,
      onClose: () => {
        setModelDraft(null);
        setModelDetected(null);
      },
      onCollapse: () => setSheetCollapsed(true),
    }) : modelsOpen ? h(FormModelsPanel, {
      models: allModels,
      matching: new Set(matchingModels.map((m) => m.id)),
      onOpen: (m: FormModel) => {
        setModelsOpen(false);
        openForm(m.id);
      },
      onEdit: (m: FormModel) => editModel(m),
      onExport: downloadModel,
      onDelete: deleteModel,
      onImport: importModel,
      onCreate: () => editModel(null),
      onClose: () => setModelsOpen(false),
      onCollapse: () => setSheetCollapsed(true),
    }) : formModel && formReading ? h(FormPanel, {
      ctx: docCtx,
      model: formModel,
      reading: formReading,
      annotations,
      carrierIds: elements.filter((el) => el.assetIds?.includes(asset.id)).map((el) => el.id),
      selectedKey: formSelected,
      onSelect: setFormSelected,
      onGoto: formGoto,
      passageOf: formPassageOf,
      onClose: () => {
        setFormModelId(null);
        setFormSelected(null);
      },
      onCollapse: () => setSheetCollapsed(true),
      onClearAll: annotations.length ? askClear : undefined,
      onEditModel: () => editModel(formModel),
      onModels: () => setModelsOpen(true),
    }) : h(ElementSheet, {
      ctx: docCtx,
      elementId: sheetElementId,
      draft,
      linkDraft,
      annotations,
      selectedAnnotationId,
      onElementChange: showElement,
      onDraftDone: draftDone,
      onLinkDone: linkDone,
      onDismissPair: dismissPair,
      linkId: activeLinkId,
      onOpenLink: showLink,
      orphanId: activeOrphanId,
      onGoto: gotoAnnotation,
      onReveal: reveal,
      onPickOnMap: pickOnMap,
      onCollapse: () => setSheetCollapsed(true),
      onClearAll: askClear,
    }),
    pending
      ? h(SelectionBar, {
          passage: pending,
          onChoose: chooseGesture,
          onCancel: cancelPending,
          ...suggestionLabel(pending),
          onReject: pending.suggestion ? () => reject(pending) : undefined,
          // A selection on a scanned page can be read again, more finely.
          onReread: ocrPages[String(pending.page)] && !pending.preview?.framed ? () => rereadSelection(pending) : undefined,
          onLink: getSettings().links.verb && !pending.suggestion && !pending.area ? () => linkFromWords(pending) : undefined,
          onExtract: extraction && pending.textRange && !pending.area
            ? () => extractWithOne({ page: pending.page, start: pending.textRange![0], end: pending.textRange![1] })
            : undefined,
        })
      : null,
    menu ? h(ReaderContextMenu, { ...menu, onClose: () => setMenu(null) }) : null,
  );
}
