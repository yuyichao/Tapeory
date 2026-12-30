import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  createTemplate,
  createTemplateVersion,
  duplicateTemplate,
  getTemplate,
  setTemplateVisibility,
  listTemplates,
  updateTemplateMetadata,
  uploadImage,
} from "../api/templates";
import {
  addObject,
  createDynamicFieldObject,
  createImageObject,
  createBarcodeObject,
  createEllipseObject,
  createLineObject,
  createRectObject,
  createTextObject,
  defaultFontFamily,
  duplicateObject,
  extractFields,
  fitIntoLabel,
  moveOnto,
  normalizeDocument,
  removeObject,
  reorderObject,
  resizeLabel,
  replaceObject,
  updateObject,
  type ReorderDirection,
} from "./document";
import { insertField } from "./fieldText";
import { followText, isTextLike, loadFontsOf, placeNewText } from "./textBox";
import { listFonts } from "../api/fonts";
import { getPrintArea, type PrintArea } from "../api/printers";
import { useHistory } from "./history";
import { ContextMenu } from "../components/ContextMenu";
import { LabelCanvas, type CanvasMenuRequest } from "./LabelCanvas";
import { ObjectList } from "./ObjectList";
import { menuGroups } from "./menuGroups";
import { PropertiesPanel } from "./PropertiesPanel";
import { Toolbar } from "./Toolbar";
import { createEmptyDocument, type LabelDocument, type LabelObject, type LabelObjectPatch, type LabelObjectType } from "./types";
import { useKeyboardShortcuts } from "./useKeyboardShortcuts";
import { useCanvasView } from "./useCanvasView";
import { collectGroups } from "./groups";
import { LabelSizeFields } from "./LabelSizeFields";
import { LoadedTapeSelect } from "./LoadedTapeSelect";
import { useAuth } from "../auth/AuthContext";
import "./editor.css";

const SNAP_KEY = "tapeory.editor.snap";

function loadSnap(): boolean {
  try {
    return localStorage.getItem(SNAP_KEY) !== "off";
  } catch {
    return true;
  }
}

function keepSnap(snap: boolean) {
  try {
    localStorage.setItem(SNAP_KEY, snap ? "on" : "off");
  } catch {
    // Without storage, it is on again next time.
  }
}

/** Editing a label that isn't saved: whoever shows the editor keeps the design. */
export interface UnsavedDesign {
  document: LabelDocument;
  onChange: (document: LabelDocument) => void;
  onSaveAsTemplate: (document: LabelDocument) => void;
  /** The printer whose tape the design was started for. */
  tapePrinterId?: number;
  /** What can be done with the design, beside its size. */
  actions: ReactNode;
}

/** What /templates/new starts from when a design is saved as a template. */
export interface NewTemplateState {
  document: LabelDocument;
}

export function EditorPage({ unsaved }: { unsaved?: UnsavedDesign }) {
  const { t } = useTranslation();
  const started = (useLocation().state as NewTemplateState | null)?.document;
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const templateId = params.id && params.id !== "new" ? Number(params.id) : null;

  // New labels start on the most common QL roll: DK-22210, 29 mm continuous.
  const history = useHistory<LabelDocument>(
    unsaved?.document ?? (templateId === null ? started : null) ?? { ...createEmptyDocument(62, 29), media: "DK-22210" },
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [snap, setSnap] = useState(loadSnap);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<CanvasMenuRequest | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  // Not editable here, but must be sent back on save: the update endpoint replaces tags wholesale.
  const [tags, setTags] = useState<string[]>([]);
  const [groupOptions, setGroupOptions] = useState<string[]>([]);

  const [loading, setLoading] = useState(templateId !== null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const propertiesRef = useRef<HTMLDivElement>(null);

  const canvas = useCanvasView(canvasAreaRef, !loading && !loadError, history.value.widthMm, history.value.heightMm);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  const { hasUsers, isGuest } = useAuth();
  // Who may do what with this template; a new one is yours.
  const [access, setAccess] = useState({ canEdit: true, isPublic: false, ownerName: null as string | null });
  const [accessBusy, setAccessBusy] = useState(false);
  const readOnly = !access.canEdit;

  const [sourceLbxUrl, setSourceLbxUrl] = useState<string | null>(null);
  const [conversionWarnings, setConversionWarnings] = useState<string[]>([]);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  // The server's fonts, to start new text in one that exists there.
  const [fontFamilies, setFontFamilies] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listFonts()
      .then((list) => {
        if (!cancelled) setFontFamilies(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Set right before handleSave navigates from /templates/new to /templates/:id/edit, so the
  // load effect below doesn't immediately refetch (and flash a loading screen over) the
  // document the user just saved.
  const skipNextLoadRef = useRef(false);

  useEffect(() => {
    if (templateId === null) {
      return;
    }

    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false;
      return;
    }

    let cancelled = false;
    setLoading(true);

    getTemplate(templateId)
      .then((detail) => {
        if (cancelled) return;

        setName(detail.name);
        setDescription(detail.description ?? "");
        setCategory(detail.category ?? "");
        setTags(detail.tags);
        setAccess({
          canEdit: detail.canEdit !== false,
          isPublic: detail.isPublic ?? true,
          ownerName: detail.ownerName ?? null,
        });
        setSourceLbxUrl(detail.sourceLbxUrl);
        setConversionWarnings(detail.conversionWarnings);
        setWarningsDismissed(false);

        const doc = normalizeDocument(JSON.parse(detail.currentVersion.editorJson) as LabelDocument);
        history.reset(doc);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : t("editor.loadErrorFallback"));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId]);

  const isUnsaved = unsaved !== undefined;
  const keep = useRef(unsaved?.onChange);
  useEffect(() => {
    keep.current = unsaved?.onChange;
  });
  useEffect(() => keep.current?.(history.value), [history.value]);

  useEffect(() => {
    // A design that isn't saved goes into no group.
    if (isUnsaved) return;

    listTemplates()
      .then((all) => setGroupOptions(collectGroups(all).map((group) => group.name)))
      .catch(() => {
        // Suggestions only; the field still accepts any group name.
      });
  }, [isUnsaved]);

  // If undo/redo (or a load) leaves the selected object no longer present, clear selection.
  useEffect(() => {
    if (selectedId && !history.value.objects.some((object) => object.id === selectedId)) {
      setSelectedId(null);
    }
  }, [history.value, selectedId]);

  const selectedObject = history.value.objects.find((object) => object.id === selectedId) ?? null;

  // Where the printer can't print on a label of this size, asked again when the size changes.
  const [printArea, setPrintArea] = useState<PrintArea | null>(null);
  const { widthMm: labelWidthMm, heightMm: labelHeightMm, media: labelMedia } = history.value;

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      getPrintArea(labelWidthMm, labelHeightMm, labelMedia)
        .then((area) => {
          if (!cancelled) setPrintArea(area);
        })
        .catch(() => {
          // The overlay is a help; without it the editor works as before.
          if (!cancelled) setPrintArea(null);
        });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [labelWidthMm, labelHeightMm, labelMedia]);

  function handleDeleteObject(id: string) {
    history.set(removeObject(history.value, id));
    if (id === selectedId) setSelectedId(null);
  }

  const latest = useRef(history.value);
  useEffect(() => {
    latest.current = history.value;
  }, [history.value]);

  /** A box that was made for a text is made again once the text's fonts are there to measure it with. */
  function remeasure(measured: LabelObject, make: () => LabelObject) {
    if (!isTextLike(measured)) return;
    void loadFontsOf(measured).then(() => {
      const document = latest.current;
      if (!document.objects.includes(measured)) return;
      const { x, y, width, height } = make() as typeof measured;
      if (x === measured.x && y === measured.y && width === measured.width && height === measured.height) return;
      history.replace(updateObject(document, measured.id, { x, y, width, height }));
    });
  }

  /** `at`: where on the label, in mm. */
  function handleAddObject(type: Exclude<LabelObjectType, "image">, at?: { x: number; y: number }) {
    const factory = {
      text: createTextObject,
      dynamicField: createDynamicFieldObject,
      rect: createRectObject,
      line: createLineObject,
      ellipse: createEllipseObject,
      barcode: createBarcodeObject,
    }[type];

    let created = factory();
    if (created.type === "text" || created.type === "dynamicField") {
      // In the middle of the label, it stays there while it gets longer.
      created = { ...created, fontFamily: defaultFontFamily(fontFamilies), align: "center", verticalAlign: "middle" };
    }
    const { widthMm, heightMm } = history.value;
    const place = () => {
      const placed = isTextLike(created) ? placeNewText(created, widthMm, heightMm) : fitIntoLabel(created, widthMm, heightMm);
      return at ? moveOnto(placed, at, widthMm, heightMm) : placed;
    };
    const object = place();
    history.set(addObject(history.value, object));
    setSelectedId(object.id);
    remeasure(object, place);
  }

  async function handleAddImage(file: File) {
    setImageError(null);

    try {
      const uploaded = await uploadImage(file);
      const object = fitIntoLabel(
        createImageObject(uploaded.id, uploaded.url),
        history.value.widthMm,
        history.value.heightMm,
      );
      history.set(addObject(history.value, object));
      setSelectedId(object.id);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : t("editor.imageErrorFallback"));
    }
  }

  function handleObjectChange(id: string, changes: LabelObjectPatch) {
    const before = history.value.objects.find((object) => object.id === id);
    if (before) changeObject(before, { ...before, ...changes } as LabelObject);
  }

  function handleInsertField(id: string) {
    const before = history.value.objects.find((object) => object.id === id);
    if (before && isTextLike(before)) changeObject(before, insertField(before, extractFields(history.value).map((field) => field.name)));
  }

  function changeObject(before: LabelObject, changed: LabelObject) {
    const follow = () => followText(before, changed, history.value.widthMm);
    const object = follow();
    history.set(replaceObject(history.value, object));
    remeasure(object, () => {
      const again = follow();
      // Not again if the text before had not been measured with its fonts either.
      return again === changed ? object : again;
    });
  }

  function handleDeleteSelected() {
    if (!selectedId) return;
    history.set(removeObject(history.value, selectedId));
    setSelectedId(null);
  }

  function handleDuplicateSelected() {
    if (!selectedId) return;
    const updated = duplicateObject(history.value, selectedId);
    history.set(updated);
    setSelectedId(updated.objects.at(-1)?.id ?? null);
  }

  function handleReorder(direction: ReorderDirection) {
    if (!selectedId) return;
    history.set(reorderObject(history.value, selectedId, direction));
  }

  function handleNudge(dxMm: number, dyMm: number) {
    if (!selectedId || !selectedObject || selectedObject.locked) return;
    history.set(
      updateObject(history.value, selectedId, {
        x: selectedObject.x + dxMm,
        y: selectedObject.y + dyMm,
      }),
    );
  }

  async function handleSave() {
    if (!name.trim()) {
      setSaveError(t("editor.nameRequired"));
      return;
    }

    setSaving(true);
    setSaveError(null);

    const fields = extractFields(history.value);
    const editorJson = JSON.stringify(history.value);

    try {
      if (templateId !== null) {
        await createTemplateVersion(templateId, {
          widthMm: history.value.widthMm,
          heightMm: history.value.heightMm,
          editorJson,
          fields,
        });
        await updateTemplateMetadata(templateId, {
          name,
          description: description || null,
          category: category || null,
          tags,
        });
      } else {
        const created = await createTemplate({
          name,
          description: description || null,
          category: category || null,
          widthMm: history.value.widthMm,
          heightMm: history.value.heightMm,
          editorJson,
          fields,
        });
        skipNextLoadRef.current = true;
        navigate(`/templates/${created.id}/edit`, { replace: true });
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("editor.saveErrorFallback"));
    } finally {
      setSaving(false);
    }
  }

  async function handlePublish() {
    if (templateId === null) return;

    setSaving(true);
    setSaveError(null);

    try {
      await updateTemplateMetadata(templateId, {
        name,
        description: description || null,
        category: category || null,
        tags,
        status: "Published",
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("editor.publishErrorFallback"));
    } finally {
      setSaving(false);
    }
  }

  useKeyboardShortcuts({
    enabled: !previewMode && !loading && !readOnly,
    onUndo: history.undo,
    onRedo: history.redo,
    onDelete: handleDeleteSelected,
    onDuplicate: handleDuplicateSelected,
    onDeselect: () => setSelectedId(null),
    onNudge: handleNudge,
  });

  async function handleVisibility(isPublic: boolean) {
    if (templateId === null) return;
    setAccessBusy(true);
    setSaveError(null);

    try {
      const detail = await setTemplateVisibility(templateId, isPublic);
      setAccess({ canEdit: detail.canEdit !== false, isPublic: detail.isPublic ?? isPublic, ownerName: detail.ownerName ?? null });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("editor.saveErrorFallback"));
    } finally {
      setAccessBusy(false);
    }
  }

  async function handleDuplicateToEdit() {
    if (templateId === null) return;
    setAccessBusy(true);

    try {
      const copy = await duplicateTemplate(templateId, t("templates.copyName", { name }));
      navigate(`/templates/${copy.id}/edit`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("editor.saveErrorFallback"));
    } finally {
      setAccessBusy(false);
    }
  }

  function showProperties() {
    const panel = propertiesRef.current;
    panel?.scrollIntoView({ behavior: "smooth", block: "start" });
    panel?.querySelector<HTMLElement>("select, input, textarea")?.focus({ preventScroll: true });
  }

  // Read-only: every object locked, so nothing can be dragged or resized.
  const shownDocument = readOnly
    ? { ...history.value, objects: history.value.objects.map((object) => ({ ...object, locked: true })) }
    : history.value;

  if (loading) {
    return <p>{t("editor.loading")}</p>;
  }

  if (loadError) {
    return <p role="alert">{loadError}</p>;
  }

  return (
    <div className="editor-page page-enter">
      <div className="editor-metadata">
        {!unsaved && (
          <>
            <label className="properties-field">
              {t("editor.metadataName")}
              <input value={name} onChange={(e) => setName(e.target.value)} disabled={readOnly} />
            </label>
            <label className="properties-field">
              {t("editor.metadataCategory")}
              <input
                value={category}
                list="editor-group-options"
                maxLength={100}
                placeholder={t("templates.groupPlaceholder")}
                onChange={(e) => setCategory(e.target.value)}
                disabled={readOnly}
              />
              <datalist id="editor-group-options">
                {groupOptions.map((group) => (
                  <option key={group} value={group} />
                ))}
              </datalist>
            </label>
            <label className="properties-field">
              {t("editor.metadataDescription")}
              <input value={description} onChange={(e) => setDescription(e.target.value)} disabled={readOnly} />
            </label>
          </>
        )}
        {!readOnly && (
          <LabelSizeFields
            widthMm={history.value.widthMm}
            heightMm={history.value.heightMm}
            media={history.value.media}
            onChange={(patch) => history.set(resizeLabel(history.value, patch))}
          />
        )}
        {!readOnly && (
          <LoadedTapeSelect
            startPrinterId={unsaved?.tapePrinterId}
            onChange={(patch) => history.set(resizeLabel(history.value, patch))}
          />
        )}
        {hasUsers && !isGuest && templateId !== null && !readOnly && (
          <div className="view-toggle editor-visibility" role="group" aria-label={t("editor.visibility")}>
            <button type="button" aria-pressed={!access.isPublic} disabled={accessBusy} onClick={() => void handleVisibility(false)}>
              {t("templates.private")}
            </button>
            <button type="button" aria-pressed={access.isPublic} disabled={accessBusy} onClick={() => void handleVisibility(true)}>
              {t("templates.public")}
            </button>
          </div>
        )}
        {templateId !== null && (
          <Link className="btn btn-primary editor-print" to={`/templates/${templateId}/print`}>
            {t("editor.print")}
          </Link>
        )}
        {unsaved?.actions}
      </div>

      {readOnly && (
        <div className="editor-import-banner" role="status">
          <span>
            {isGuest
              ? t("editor.readOnlyForGuests")
              : access.ownerName
                ? t("editor.readOnlyOwned", { name: access.ownerName })
                : t("editor.readOnlyShared")}
          </span>
          <button type="button" className="btn btn-primary btn-sm" disabled={accessBusy} onClick={() => void handleDuplicateToEdit()}>
            {t("editor.duplicateToEdit")}
          </button>
        </div>
      )}

      {isGuest && !readOnly && !unsaved && (
        <div className="editor-import-banner" role="note">
          <span>{t("editor.guestHint")}</span>
        </div>
      )}

      {sourceLbxUrl && !isGuest && (
        <div className="editor-import-banner">
          <span>{t("editor.importedBanner")}</span>
          <a href={sourceLbxUrl}>{t("editor.downloadOriginal")}</a>
        </div>
      )}

      {conversionWarnings.length > 0 && !warningsDismissed && (
        <div className="editor-import-banner editor-import-banner--warning" role="alert">
          <div>
            <strong>{t("editor.warningsHeading", { count: conversionWarnings.length })}</strong>
            <ul>
              {conversionWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
          <button type="button" onClick={() => setWarningsDismissed(true)}>
            {t("editor.dismiss")}
          </button>
        </div>
      )}

      <Toolbar
        onAddObject={(type) => handleAddObject(type)}
        onAddImage={handleAddImage}
        onUndo={history.undo}
        onRedo={history.redo}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        zoom={canvas.view.zoom}
        onZoomChange={canvas.setZoom}
        onZoomToFit={canvas.fit}
        snap={snap}
        onSnapChange={(next) => {
          setSnap(next);
          keepSnap(next);
        }}
        previewMode={previewMode}
        onTogglePreview={() => {
          setPreviewMode((value) => !value);
          setSelectedId(null);
          setEditingId(null);
        }}
        onSave={unsaved ? () => unsaved.onSaveAsTemplate(history.value) : handleSave}
        saveLabel={unsaved && t("printing.quickPrint.saveAsTemplate")}
        saving={saving}
        saveError={saveError}
        onPublish={templateId !== null ? handlePublish : undefined}
        readOnly={readOnly}
      />

      {imageError && <p role="alert">{imageError}</p>}

      {menu && (menu.id === null || selectedObject) && (
        <ContextMenu
          label={t(menu.id === null ? "editor.menu.label" : "editor.menu.object")}
          x={menu.x}
          y={menu.y}
          groups={menuGroups({
            t,
            object: menu.id === null ? null : selectedObject,
            labelSize: { widthMm: history.value.widthMm, heightMm: history.value.heightMm },
            onChange: (changes) => menu.id && handleObjectChange(menu.id, changes),
            onEdit: () => setEditingId(menu.id),
            onInsertField: () => menu.id && handleInsertField(menu.id),
            onDuplicate: handleDuplicateSelected,
            onReorder: handleReorder,
            onDelete: handleDeleteSelected,
            onShowProperties: showProperties,
            onAdd: (type) => handleAddObject(type, menu.at),
            onUndo: history.canUndo ? history.undo : undefined,
            onRedo: history.canRedo ? history.redo : undefined,
            onZoomToFit: canvas.fit,
          })}
          onClose={() => setMenu(null)}
        />
      )}

      <div className="editor-body">
        <div
          className="editor-canvas-area"
          ref={canvasAreaRef}
          style={{ backgroundPosition: `${canvas.view.x}px ${canvas.view.y}px, 0 0` }}
        >
          <LabelCanvas
            document={shownDocument}
            selectedId={readOnly ? null : selectedId}
            previewMode={previewMode}
            view={canvas.view}
            area={canvas.area}
            onStartPan={canvas.startPan}
            snap={snap}
            onCancelPan={canvas.cancelPan}
            onMenu={setMenu}
            editingId={editingId}
            onEdit={setEditingId}
            onReveal={canvas.reveal}
            unprintable={printArea}
            readOnly={readOnly}
            onSelect={readOnly ? () => {} : setSelectedId}
            onChange={readOnly ? () => {} : handleObjectChange}
          />
        </div>

        {!previewMode && printArea && printArea.topMm + printArea.bottomMm + printArea.leftMm + printArea.rightMm > 0 && (
          <p className="editor-print-area">
            <span className="editor-print-area__line" aria-hidden="true" />
            {t("editor.printArea", {
              vertical: Math.max(printArea.topMm, printArea.bottomMm).toLocaleString(undefined, { maximumFractionDigits: 1 }),
            })}
            {Math.max(printArea.leftMm, printArea.rightMm) > 0 &&
              ` ${t("editor.printAreaEnds", {
                horizontal: Math.max(printArea.leftMm, printArea.rightMm).toLocaleString(undefined, { maximumFractionDigits: 1 }),
              })}`}
          </p>
        )}

        {!previewMode && !readOnly && (
          <div ref={propertiesRef} className="editor-properties">
            <PropertiesPanel
              object={selectedObject}
              onChange={(changes) => selectedId && handleObjectChange(selectedId, changes)}
              onDelete={handleDeleteSelected}
              onDuplicate={handleDuplicateSelected}
              onReorder={handleReorder}
              onInsertField={() => selectedId && handleInsertField(selectedId)}
              fieldNames={extractFields(history.value).map((field) => field.name)}
              labelSize={{ widthMm: history.value.widthMm, heightMm: history.value.heightMm }}
            />
          </div>
        )}

        {!previewMode && !readOnly && (
          <ObjectList
            objects={history.value.objects}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onDelete={handleDeleteObject}
          />
        )}
      </div>
    </div>
  );
}
