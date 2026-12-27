import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { StyleSheet, Pressable, Alert, InteractionManager } from 'react-native';
import { showActionMenu } from '@/components/ui/ActionMenu';
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { navigateBackToSource } from '@/services/backNavigation';
import { useIsFocused } from '@react-navigation/native';
import { useShareIntentContext } from 'expo-share-intent';
import type { ShareIntentFile } from 'expo-share-intent';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { showAiErrorAlert } from '@/services/aiErrorAlert';
import { isPdfFile, readPdfText } from '@/services/pdfExtractor';
import { loadPageBase64ForAi } from '@/services/pdfOcr';
import { Text, View, ThemedTextInput } from '@/components/Themed';
import { FormPageScreen } from '@/components/ui/FormPageScreen';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { primary, primaryMuted, sensitiveBorder, sensitiveBg } from '@/theme/colors';
import { awaitCropper, makeRequestId, cropImage } from '@/services/cropperBridge';
import { useDocuments } from '@/hooks/useDocuments';
import { useEntities } from '@/hooks/useEntities';
import { scheduleExpirationReminders } from '@/services/notifications';
import { addExpiryCalendarEvent, isCalendarAvailable } from '@/services/calendar';
import { promptAddExpiryReminder, promptAddEventReminder } from '@/services/calendarPrompt';
import {
  extractText,
  extractDocumentInfo,
  detectDocumentType,
  formatOcrSummary,
} from '@/services/ocr';
import {
  extractFieldsForType,
  isKnownUtilitySupplier,
  datesFor,
  isCarPaper,
} from '@/services/ocrExtractors';
import {
  mergeCodes,
  readDocumentCodes,
  vehicleOfPolicy,
  withCodes,
  type DocumentCodes,
} from '@/services/documentCodes';
import { certificateProblem } from '@/services/ocr/certificate';
import { reconstructLayout } from '@/services/ocrLayout';
import { toRelativePath } from '@/services/fileUtils';
import {
  getDocumentsByEntity,
  findDuplicateDocument,
  updateDocument,
  getVehicleIdentifiers,
  setDocumentCalendarEventId,
} from '@/services/documents';
import { findOverlappingDoc, findMissingObligations } from '@/services/vehicleDocChecks';
import * as settings from '@/services/settings';
import {
  DOCUMENT_TYPE_LABELS,
  ENTITY_DOCUMENT_TYPES,
  ALL_ENTITY_TYPES,
  NO_EXPIRY_DOC_TYPES,
  MEDICAL_DOC_TYPES,
  getDocumentLabel,
} from '@/types';
import type { Document } from '@/types';
import type { DocumentType, EntityType, DocumentEntityLink } from '@/types';
import { DatePickerField } from '@/components/DatePickerField';
import { EXPIRY_FIELD_LABEL } from '@/types/documentFields';
import { useCustomTypes } from '@/hooks/useCustomTypes';
import { useVisibilitySettings } from '@/hooks/useVisibilitySettings';
import { useFilteredDocTypes } from '@/hooks/useFilteredDocTypes';
import { useAutoActivateDocType } from '@/hooks/useAutoActivateDocType';
import { AutoActivatedBanner } from '@/components/document/AutoActivatedBanner';
import { DuplicateBanner } from '@/components/document/DuplicateBanner';
import { ItpReviewBanner } from '@/components/document/ItpReviewBanner';
import { applyItpReviewFlag, talonItpNeedsReview } from '@/services/vehicleStatus';
import { AiActionsRow } from '@/components/document/AiActionsRow';
import { DocumentPhotoSection } from '@/components/DocumentPhotoSection';
import type { PhotoPage } from '@/components/DocumentPhotoSection';
import { mapOcrWithAi } from '@/services/aiOcrMapper';
import type { AvailableEntities } from '@/services/aiOcrMapper';
import { matchEntityInOcr } from '@/services/entityFuzzyMatch';
import {
  AI_CONSENT_KEY,
  canDoVision,
  getAiConfig,
  humanizeAiError,
  isAiLimitError,
} from '@/services/aiProvider';
import {
  ensureAiAnalysisAllowed,
  ensureAutoAiAllowed,
  filterMedicalCandidatesForAi,
} from '@/services/aiGuard';
import { certainDocumentType } from '@/services/ocr/certainType';
import { readPageWithAi } from '@/services/documentAiReading';
import {
  EXPIRY_DATE_KEY,
  ISSUE_DATE_KEY,
  applyReading,
  takeRead,
  type FormValues,
} from '@/services/fieldReview';
import { classifyDocument, MIN_OCR_CHARS_FOR_TEXT_CLASSIFY } from '@/services/aiClassifier';
import type { ClassifyCandidate } from '@/services/aiClassifier';
import { ClassifyConfirmSheet } from '@/components/ClassifyConfirmSheet';
import { FullscreenPhotoModal } from '@/components/document/FullscreenPhotoModal';
import { AutoDeletePicker } from '@/components/document/AutoDeletePicker';
import { PrivateNotesField } from '@/components/document/PrivateNotesField';
import { EntityLinkPicker } from '@/components/document/EntityLinkPicker';
import { DocTypePicker } from '@/components/document/DocTypePicker';
import { DocumentMetadataFields } from '@/components/document/DocumentMetadataFields';
import { scanDocumentPages } from '@/services/documentScanner';
import {
  saveImageAsPage,
  saveScannedPagesBatch,
  savePdfAsPage,
} from '@/services/documentPageStorage';
import {
  findPackageFile,
  planShareIngest,
  describeIgnored,
  toFileUri,
} from '@/services/shareIntentIngest';
import { ensurePhotoLibraryAccess, pickDocument, pickImages } from '@/services/pickers';

function isValidEntityType(v: string | undefined): v is EntityType {
  return typeof v === 'string' && (ALL_ENTITY_TYPES as string[]).includes(v);
}

/** Prag confidence pentru auto-set tip după AI classify. Sub valoare → întrebăm userul. */
const CLASSIFY_CONFIDENCE_AUTO_THRESHOLD = 0.75;

/** De la câte caractere de OCR on-device o pagină secundară (2, 3, …) poate fi
 *  procesată text-only, fără să mai plătim imaginea la AI vision. */
const AI_MIN_OCR_CHARS_FOR_TEXT_ONLY_PAGE = 200;

/** Tipuri unde detaliul vizual decide corectitudinea (ștampilă ITP scrisă de
 *  mână) — acolo trimitem imaginea pentru TOATE paginile. */
const VISUAL_DETAIL_DOC_TYPES: DocumentType[] = ['talon', 'itp'];

// Build universe of types ONCE at module load. Filtered later prin
// useFilteredDocTypes() la randare; aici e legitim să iterăm peste sursă.
// eslint-disable-next-line local-rules/no-direct-doc-type-iteration
const ALL_STANDARD_TYPES = Object.entries(DOCUMENT_TYPE_LABELS)
  .filter(([value]) => value !== 'custom')
  .map(([value, label]) => ({ value: value as DocumentType, label }));

// Helper centralizat — folosește sursa unică NO_EXPIRY_DOC_TYPES din types.
// Acoperă certificate stare civilă, diplome, acte de proprietate, bonuri etc.
function isNoExpiryType(t: DocumentType): boolean {
  return NO_EXPIRY_DOC_TYPES.has(t);
}

export default function AddDocumentScreen() {
  const scheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const C = Colors[scheme];

  const params = useLocalSearchParams<{
    person_id?: string;
    property_id?: string;
    vehicle_id?: string;
    card_id?: string;
    animal_id?: string;
    company_id?: string;
    medical_record_id?: string;
    restrict_to?: string;
    type?: string;
    entityType?: string;
    /** Ecranul sursă, pentru „Înapoi" și după salvare — vezi services/backNavigation.ts. */
    from?: string;
    entityId?: string;
  }>();
  const { createDocument, refresh } = useDocuments();
  const {
    persons,
    properties,
    vehicles,
    cards,
    animals,
    companies,
    medicalRecords,
    resolveEntityName,
  } = useEntities();
  const { customTypes } = useCustomTypes();
  const { visibleEntityTypes } = useVisibilitySettings();
  const { autoActivatedType, setAutoActivatedType, activateIfNeeded } = useAutoActivateDocType();

  const isFocused = useIsFocused();
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();

  // Consum share intent: doar instanța focusată preia fișierele; reset imediat
  // ca altă instanță / un re-focus să nu re-ingereze (spec: edge cases).
  useEffect(() => {
    if (!isFocused || !hasShareIntent) return;
    const files = shareIntent.files ?? [];
    // Pachetele Dosar le preia `RootLayoutNav`, care resetează și intentul.
    if (findPackageFile(files)) return;
    resetShareIntent();
    if (files.length === 0) return;
    void ingestSharedFiles(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused, hasShareIntent]);

  const [type, setType] = useState<DocumentType>(
    (params.type as DocumentType) ||
      (params.restrict_to === 'medical' ? 'analize_medicale' : 'altul')
  );
  // Marker: utilizatorul a fixat manual tipul (din params sau din picker).
  const userManuallySetTypeRef = useRef<boolean>(
    Boolean(params.type) || params.restrict_to === 'medical'
  );
  /** Ales din lista de tipuri: nicio citire nu-l mai schimbă. */
  const typePickedRef = useRef(false);
  const typeRef = useRef(type);
  typeRef.current = type;
  const [classifySheetVisible, setClassifySheetVisible] = useState(false);
  const [classifySheetTop3, setClassifySheetTop3] = useState<ClassifyCandidate[]>([]);
  const classifyResolverRef = useRef<((type: DocumentType | null) => void) | null>(null);
  const [customTypeId, setCustomTypeId] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<Record<string, string>>({});
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  // Formularul la zi, pentru citirile care se termină după ce omul a mai scris ceva.
  const formRef = useRef<FormValues>({ metadata: {}, issueDate: '', expiryDate: '' });
  /** Completate de om: nicio citire nu le schimbă. */
  const typedRef = useRef(new Set<string>());
  // Data ITP pe care userul a ales-o/confirmat-o pe talon. Orice dată pusă
  // automat (OCR/AI) diferă de ea → banner „de verificat" + flag la salvare.
  const [confirmedItpDate, setConfirmedItpDate] = useState('');
  const [note, setNote] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [autoDelete, setAutoDelete] = useState<string | null>(null);
  const [pages, setPages] = useState<{ uri: string; localPath: string }[]>([]);
  const ocrTextsRef = useRef<Map<string, string>>(new Map());
  const ocrStructuredTextsRef = useRef<Map<string, string>>(new Map());
  /** Codurile QR / de bare citite de pe fiecare pagină (polița RCA, seria CIV). */
  const codesRef = useRef<Map<string, DocumentCodes>>(new Map());
  const [liveOcrText, setLiveOcrText] = useState('');
  const [loading, setLoading] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [aiOcrLoading, setAiOcrLoading] = useState(false);
  const [aiOcrApplied, setAiOcrApplied] = useState(false);
  const [llmFieldLoading, setLlmFieldLoading] = useState(false);
  const lastAiTextLengthRef = useRef(0);
  // Completarea automată refuzată o dată (fără acord, medical, „Nu acum" la
  // tipul sensibil) nu se mai reîncearcă la paginile următoare — fără alerte repetate.
  const autoAiBlockedRef = useRef(false);
  // Pe Dosar AI (10 cereri/zi) completarea automată rulează o singură dată pe
  // document, nu la fiecare pagină — altfel limita se consuma pe ascuns.
  const autoAiRanRef = useRef(false);
  const [textAiConsentAvailable, setTextAiConsentAvailable] = useState(false);
  const [visionAvailable, setVisionAvailable] = useState(false);
  const [duplicateDoc, setDuplicateDoc] = useState<Document | null>(null);
  const [photoRefreshKey, setPhotoRefreshKey] = useState(0);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(AI_CONSENT_KEY).then(v => setTextAiConsentAvailable(v === 'true'));
    canDoVision().then(setVisionAvailable);
  }, []);

  // Re-citește capabilitatea vision când ecranul recapătă focus — userul poate
  // schimba configurația AI din Setări și să se întoarcă cu un alt răspuns.
  useFocusEffect(
    useCallback(() => {
      canDoVision().then(setVisionAvailable);
    }, [])
  );

  useFocusEffect(
    useCallback(() => {
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        return;
      }
      setPhotoRefreshKey(k => k + 1);
    }, [])
  );

  const [fullscreenIndex, setFullscreenIndex] = useState<number | null>(null);
  const [typePickerVisible, setTypePickerVisible] = useState(false);

  // Entity picker state
  const [entityLinks, setEntityLinks] = useState<DocumentEntityLink[]>(() => {
    const initial: DocumentEntityLink[] = [];
    for (const entityType of ALL_ENTITY_TYPES) {
      const entityId = params[`${entityType}_id` as keyof typeof params];
      if (entityId) initial.push({ entityType, entityId });
    }
    return initial;
  });
  const [pickerCategory, setPickerCategory] = useState<EntityType>(
    () => entityLinks[0]?.entityType ?? 'person'
  );

  // Tipurile de entități atașate documentului — folosite ca să arătăm doar
  // tipurile relevante în picker-ul de document (Option B din spec).
  const attachedEntityTypes = useMemo<EntityType[]>(
    () => Array.from(new Set(entityLinks.map(l => l.entityType))),
    [entityLinks]
  );

  // Override entitate-aware: dacă există entități atașate, picker-ul afișează
  // tipurile relevante (ENTITY_DOCUMENT_TYPES[entity]) indiferent de setări;
  // altfel, comportament clasic filtrat pe setări.
  const { visibleDocTypes: _baseVisibleDocTypes } = useFilteredDocTypes(
    attachedEntityTypes.length > 0 ? { entityTypes: attachedEntityTypes } : undefined
  );
  // Când restrict_to='medical', limitează picker-ul exclusiv la MEDICAL_DOC_TYPES.
  const contextVisibleDocTypes = useMemo<DocumentType[]>(
    () =>
      params.restrict_to === 'medical'
        ? _baseVisibleDocTypes.filter(t => (MEDICAL_DOC_TYPES as ReadonlySet<string>).has(t))
        : _baseVisibleDocTypes,
    [params.restrict_to, _baseVisibleDocTypes]
  );

  const personId = params.person_id;
  const propertyId = params.property_id;
  const vehicleId = params.vehicle_id;
  const cardId = params.card_id;
  const animalId = params.animal_id;
  const companyId = params.company_id;
  const medicalRecordId = params.medical_record_id;
  const hasParamLink = !!(
    personId ||
    propertyId ||
    vehicleId ||
    cardId ||
    animalId ||
    companyId ||
    medicalRecordId
  );

  useEffect(() => {
    if (entityLinks.length === 0) {
      setDuplicateDoc(null);
      return;
    }
    findDuplicateDocument(entityLinks, liveOcrText || undefined)
      .then(setDuplicateDoc)
      .catch(() => setDuplicateDoc(null));
  }, [entityLinks, liveOcrText]);

  // Pre-completează data expirării ITP din talonul vehiculului (dacă există)
  useEffect(() => {
    const vid = vehicleId ?? entityLinks.find(l => l.entityType === 'vehicle')?.entityId;
    if (type !== 'itp' || !vid || formRef.current.expiryDate) return;
    getDocumentsByEntity('vehicle_id', vid)
      .then(docs => {
        const talon = docs.find(d => d.type === 'talon');
        const itpDate = talon?.metadata?.itp_expiry_date;
        // Nu propaga o dată de pe ștampilă pe care userul n-a confirmat-o încă.
        if (itpDate && !formRef.current.expiryDate && !talonItpNeedsReview(talon)) {
          // Convertim ZZ.LL.AAAA → AAAA-LL-ZZ pentru DatePickerField
          const m = itpDate.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
          const isoDate = m ? `${m[3]}-${m[2]}-${m[1]}` : itpDate;
          formRef.current = { ...formRef.current, expiryDate: isoDate };
          setExpiryDate(isoDate);
        }
      })
      .catch(() => {});
  }, [type, vehicleId, entityLinks]);

  // PhotoPage array for DocumentPhotoSection (uses localPath as id)
  const photoPages: PhotoPage[] = pages.map(p => ({ id: p.localPath, uri: p.uri }));

  const fullscreenPhotos = useMemo(
    () => photoPages.filter(p => !isPdfFile(p.uri) && !isPdfFile(p.id)),
    [photoPages]
  );

  function handleFullscreen(uri: string) {
    const idx = fullscreenPhotos.findIndex(p => p.uri === uri);
    if (idx >= 0) setFullscreenIndex(idx);
  }

  // Marchează tipul ca fiind setat manual de utilizator (din picker)
  // și actualizează state-ul. Folosit la handler-ele picker-ului de tip.
  function setTypeManual(t: DocumentType) {
    userManuallySetTypeRef.current = true;
    typePickedRef.current = true;
    typeRef.current = t;
    setType(t);
  }

  // Deschide ClassifyConfirmSheet și returnează tipul confirmat sau null la anulare.
  function openClassifyConfirmSheet(top3: ClassifyCandidate[]): Promise<DocumentType | null> {
    return new Promise(resolve => {
      // Defensiv: dacă un resolver anterior e pending (re-entrancy), îl rezolvăm
      // cu null ca să nu rămână orphan și să blocheze flow-ul anterior.
      if (classifyResolverRef.current) {
        classifyResolverRef.current(null);
      }
      setClassifySheetTop3(top3);
      setClassifySheetVisible(true);
      classifyResolverRef.current = resolve;
    });
  }

  function resolveClassifySheet(t: DocumentType | null) {
    setClassifySheetVisible(false);
    const resolve = classifyResolverRef.current;
    classifyResolverRef.current = null;
    if (resolve) resolve(t);
  }

  // ── Entity fuzzy match local ──────────────────────────────────────────────
  // Fallback când AI-ul nu sugerează nicio entitate: caută simplul subșir al
  // numelui entității (normalizat fără diacritice) în textul OCR.

  function tryLocalEntityMatch(ocrText: string) {
    if (entityLinks.length > 0) return;
    const best = matchEntityInOcr(ocrText, {
      persons,
      vehicles,
      properties,
      animals,
      companies,
    });
    if (!best) return;
    setEntityLinks(prev => {
      if (prev.some(l => l.entityType === best.entityType && l.entityId === best.entityId))
        return prev;
      return [...prev, { entityType: best.entityType, entityId: best.entityId }];
    });
    setPickerCategory(best.entityType);
  }

  // ── Valorile citite ───────────────────────────────────────────────────────

  function setFormValues(values: FormValues) {
    formRef.current = values;
    setMetadata(values.metadata);
    setIssueDate(values.issueDate);
    setExpiryDate(values.expiryDate);
  }

  /**
   * Pune în formular ce s-a citit. Ce a completat omul rămâne; citirile anterioare se înlocuiesc doar
   * dacă noua sursă e mai bună decât ele (`replace`), altfel se completează golurile.
   */
  function fillForm(
    readType: DocumentType,
    read: Parameters<typeof applyReading>[2],
    { replace }: { replace: boolean }
  ) {
    const reading = applyReading(readType, formRef.current, read, typedRef.current);
    setFormValues(replace ? takeRead(reading) : reading.values);
  }

  /**
   * Poate citirea să schimbe tipul? Cel ales din listă, nu. Cel cu care s-a deschis ecranul („Adaugă
   * ITP"), doar când documentul spune sigur altceva (ex. poza e a talonului).
   */
  function mayBecome(detected: DocumentType | null | undefined, text: string): boolean {
    if (!detected || typePickedRef.current) return false;
    if (params.restrict_to === 'medical') return contextVisibleDocTypes.includes(detected);
    return !params.type || certainDocumentType(text) === detected;
  }

  /** Câmpurile altui tip nu rămân; ce a scris omul, da. */
  function changeType(detected: DocumentType) {
    if (detected !== typeRef.current) {
      const typed = Object.entries(formRef.current.metadata).filter(([k]) =>
        typedRef.current.has(k)
      );
      formRef.current = { ...formRef.current, metadata: Object.fromEntries(typed) };
    }
    typeRef.current = detected;
    setType(detected);
    setCustomTypeId(null);
  }

  // ── Coduri QR / de bare ───────────────────────────────────────────────────

  async function scanCodes(localPath: string) {
    codesRef.current.set(localPath, await readDocumentCodes(localPath));
  }

  /** Tipul spus de cod: o Carte Verde e o poliță RCA, dacă omul n-a ales alt tip. */
  function typeFromCodes(): DocumentType | null {
    const isPolicy = !!mergeCodes(codesRef.current.values()).policy;
    const allowed = !userManuallySetTypeRef.current && contextVisibleDocTypes.includes('rca');
    return isPolicy && allowed ? 'rca' : null;
  }

  /** Peste ce au completat OCR-ul și AI-ul: valorile din cod sunt exacte. */
  function applyCodes(currentType: DocumentType) {
    const codes = mergeCodes(codesRef.current.values());
    const docType = typeFromCodes() ?? currentType;
    const exact = withCodes(docType, { metadata: {} }, codes);
    if (Object.keys(exact.metadata).length === 0) return;
    if (docType !== currentType) {
      setType(docType);
      setCustomTypeId(null);
    }
    setFormValues({
      ...formRef.current,
      metadata: { ...formRef.current.metadata, ...exact.metadata },
      expiryDate: exact.expiry_date ?? formRef.current.expiryDate,
    });
    if (docType === 'rca' && codes.policy) void linkPolicyVehicle(codes.policy);
  }

  async function linkPolicyVehicle(policy: NonNullable<DocumentCodes['policy']>) {
    const vehicleOfDoc = vehicleOfPolicy(policy, vehicles, await getVehicleIdentifiers());
    if (!vehicleOfDoc) return;
    setEntityLinks(prev =>
      prev.some(l => l.entityType === 'vehicle')
        ? prev
        : [...prev, { entityType: 'vehicle', entityId: vehicleOfDoc }]
    );
    setPickerCategory('vehicle');
  }

  // ── OCR ──────────────────────────────────────────────────────────────────

  async function runOcrOnImage(localPath: string, skipLoadingState = false) {
    if (!skipLoadingState) setOcrLoading(true);
    try {
      await scanCodes(localPath);
      let { text, rawBlocks } = await extractText(localPath);

      // Încearcă mereu toate cele 3 rotații și alege orientarea cu cel mai mult text.
      // Verificarea threshold-ului (< 50 chars) era insuficientă: Vision pe iOS modern
      // poate extrage ≥50 de caractere chiar și din imagini rotite greșit.
      const candidates: {
        deg: number;
        text: string;
        rawBlocks: typeof rawBlocks;
        uri: string;
      }[] = [];
      for (const deg of [90, 180, 270]) {
        const rotated = await ImageManipulator.manipulateAsync(localPath, [{ rotate: deg }], {
          compress: 1,
          format: ImageManipulator.SaveFormat.JPEG,
        });
        const result = await extractText(rotated.uri);
        candidates.push({
          deg,
          text: result.text,
          rawBlocks: result.rawBlocks,
          uri: rotated.uri,
        });
      }
      const best = candidates.reduce((a, b) =>
        a.text.trim().length >= b.text.trim().length ? a : b
      );
      if (best.text.trim().length > text.trim().length) {
        text = best.text;
        rawBlocks = best.rawBlocks;
        await FileSystem.copyAsync({ from: best.uri, to: localPath });
        setPages(prev => {
          const idx = prev.findIndex(p => p.localPath === localPath);
          if (idx === -1) return prev;
          const next = [...prev];
          next[idx] = { ...next[idx], uri: best.uri };
          return next;
        });
      }

      if (!text.trim()) {
        ocrTextsRef.current.delete(localPath);
        ocrStructuredTextsRef.current.delete(localPath);
        applyCodes(type);
        return;
      }

      ocrTextsRef.current.set(localPath, text);
      const structured = reconstructLayout(rawBlocks);
      ocrStructuredTextsRef.current.set(localPath, structured || text);
      const combinedText = Array.from(ocrTextsRef.current.values()).join('\n\n---\n\n');
      const structuredCombined = Array.from(ocrStructuredTextsRef.current.values()).join(
        '\n\n---\n\n'
      );
      setLiveOcrText(structuredCombined);

      const detectedType = typeFromCodes() ?? detectDocumentType(text);
      const accepted =
        !!detectedType &&
        contextVisibleDocTypes.includes(detectedType) &&
        // Paginile următoare (condiții, anexe) nu schimbă tipul dat de prima.
        (ocrTextsRef.current.size === 1 ||
          typeRef.current === 'altul' ||
          certainDocumentType(text) === detectedType) &&
        mayBecome(detectedType, text);
      if (accepted) changeType(detectedType);
      const docType = typeRef.current;

      const info = extractDocumentInfo(text);
      const extracted = extractFieldsForType(docType, text, structured);
      // A doua pagină completează prima, nu o rescrie.
      fillForm(
        docType,
        { ...extracted, ...datesFor(docType, extracted, info) },
        { replace: false }
      );
      applyCodes(docType);

      const summary = isCarPaper(docType) ? '' : formatOcrSummary(text, info);
      if (summary) {
        setNote(prev => prev || summary);
      }

      // Preset auto-ștergere 5 ani pentru facturi furnizori utilități (OCR local)
      const localSupplier = extracted.metadata.supplier ?? '';
      if (docType === 'factura' && localSupplier && isKnownUtilitySupplier(localSupplier)) {
        setAutoDelete(prev => (prev === null ? '1825d' : prev));
      }

      // Re-declanșează AI (text) ori de câte ori textul combinat crește cu cel puțin 80 de caractere.
      const trimmedLen = combinedText.trim().length;
      if (trimmedLen > 20 && trimmedLen > lastAiTextLengthRef.current + 80) {
        lastAiTextLengthRef.current = trimmedLen;
        void runAiOcrMapper(structuredCombined, autoAiDocType(text));
      } else {
        tryLocalEntityMatch(combinedText);
      }

      // Reminder-ul pentru dată expirare se oferă la Salvează (cu data finală după AI)
    } catch {
      // OCR opțional
    } finally {
      if (!skipLoadingState) setOcrLoading(false);
    }
  }

  /**
   * Tipul pe care îl vede gate-ul completării automate. În dosarul medical tipul
   * e fixat la unul medical; tipul detectat din text poate fi altul (nevizibil
   * acolo), iar gate-ul trebuie să trateze documentul ca medical.
   */
  function autoAiDocType(text: string): DocumentType {
    if (params.restrict_to === 'medical') return type;
    return typeFromCodes() ?? detectDocumentType(text) ?? type;
  }

  async function runAiOcrMapper(combinedOcrText: string, docType: DocumentType) {
    if (autoAiBlockedRef.current) {
      tryLocalEntityMatch(combinedOcrText);
      return;
    }
    const cfg = await getAiConfig();
    if (cfg.type === 'builtin' && autoAiRanRef.current) {
      tryLocalEntityMatch(combinedOcrText);
      return;
    }
    // Același gate ca butonul manual (services/aiGuard.ts): doar când textul
    // ajunge în cloud (pe modelul local, GGUF-ul încărcat în timpul OCR-ului ducea
    // la jetsam pe 6GB), cu acordul AI, fără documente medicale neconsimțite și
    // cu întrebarea per tip pentru actele sensibile.
    const gate = await ensureAutoAiAllowed({
      docType,
      entityLinks,
      recordIdHint: params.medical_record_id ?? null,
    });
    if (!gate.allowed) {
      autoAiBlockedRef.current = true;
      tryLocalEntityMatch(combinedOcrText);
      return;
    }
    autoAiRanRef.current = true;

    setAiOcrLoading(true);
    try {
      // Îmbogățim contextul vehiculelor cu placa/VIN din talon/carte_auto atașate,
      // ca AI-ul să poată lega documentele și după identificatori tehnici.
      const vehicleIds = await getVehicleIdentifiers();
      const availableEntities: AvailableEntities = {
        persons: persons.map(p => ({ id: p.id, name: p.name })),
        vehicles: vehicles.map(v => {
          const ids = vehicleIds.get(v.id);
          return { id: v.id, name: v.name, plate: ids?.plate, vin: ids?.vin };
        }),
        properties: properties.map(p => ({ id: p.id, name: p.name })),
        cards: cards.map(c => ({ id: c.id, nickname: c.nickname, last4: c.last4 })),
        animals: animals.map(a => ({ id: a.id, name: a.name, species: a.species })),
        companies: companies.map(c => ({ id: c.id, name: c.name })),
      };

      // DOAR text: poza pleacă la AI numai când userul apasă „Trimite documentul la AI".
      const result = await mapOcrWithAi(
        combinedOcrText,
        availableEntities,
        undefined,
        Array.from(ocrTextsRef.current.values()).join('\n\n---\n\n')
      );

      // Aplică tipul documentului dacă AI-ul l-a detectat
      const proposed = result.documentType;
      if (
        proposed &&
        proposed !== 'altul' &&
        proposed !== 'custom' &&
        mayBecome(proposed, combinedOcrText)
      ) {
        changeType(proposed);
        await activateIfNeeded(proposed, contextVisibleDocTypes);
      }
      const effectiveType = typeRef.current;

      // Câmpurile AI-ului sunt deja corectate cu ce e tipărit pe document (`reconcileWithText`).
      fillForm(
        effectiveType,
        {
          metadata: result.fields,
          issue_date: result.issueDate,
          expiry_date: result.expiryDate,
        },
        { replace: true }
      );

      // Aplică nota structurată — AI-ul suprascrie mereu (inclusiv fallback-ul local)
      if (result.structuredNote) {
        setNote(result.structuredNote);
      }
      applyCodes(effectiveType);

      // Preset auto-ștergere 5 ani pentru facturi furnizori utilități
      const supplierField = result.fields.supplier ?? '';
      if (effectiveType === 'factura' && supplierField && isKnownUtilitySupplier(supplierField)) {
        setAutoDelete(prev => (prev === null ? '1825d' : prev));
      }

      // Aplică prima sugestie de entitate cu confidence high sau medium.
      // Nu adăugăm o a doua entitate de același tip dacă există deja una —
      // previne dublarea când AI rulează de mai multe ori (scan multi-pagină).
      const topSuggestion = result.entitySuggestions.find(
        s => s.confidence === 'high' || s.confidence === 'medium'
      );
      if (topSuggestion) {
        const alreadyLinkedSameType = entityLinks.some(
          l => l.entityType === topSuggestion.entityType
        );
        if (!alreadyLinkedSameType) {
          setEntityLinks(prev => [
            ...prev,
            { entityType: topSuggestion.entityType, entityId: topSuggestion.entityId },
          ]);
          setPickerCategory(topSuggestion.entityType);
        }
      } else {
        // AI nu a găsit nicio entitate — fallback fuzzy local
        tryLocalEntityMatch(combinedOcrText);
      }

      setAiOcrApplied(true);
    } catch (e) {
      // Eroarea de limită AI sau de rețea — nu blocăm utilizatorul, OCR local rămâne valid
      if (isAiLimitError(e)) showAiErrorAlert(e);
      // Alte erori sunt silențioase (OCR local deja aplicat)
    } finally {
      setAiOcrLoading(false);
    }
  }

  async function handleAiImageAnalysis() {
    if (pages.length === 0) {
      Alert.alert('Fără imagini', 'Nu există imagini sau documente atașate.');
      return;
    }

    setLlmFieldLoading(true);
    try {
      // ─── Classify step (doar dacă utilizatorul NU a ales manual tipul) ────────
      let resolvedType: DocumentType = type;
      if (!userManuallySetTypeRef.current) {
        const firstPage = pages[0];
        const firstOcrText = ocrTextsRef.current.get(firstPage.localPath) ?? '';
        // `classifyDocument` folosește imaginea DOAR dacă textul OCR e prea
        // scurt ca să fie concludent — nu o încărcăm degeaba altfel.
        const firstImageBase64 =
          firstOcrText.trim().length < MIN_OCR_CHARS_FOR_TEXT_CLASSIFY
            ? await loadPageBase64ForAi(firstPage.localPath, type)
            : undefined;

        const entityType = isValidEntityType(params.entityType) ? params.entityType : undefined;
        const baseCandidates = entityType ? ENTITY_DOCUMENT_TYPES[entityType] : undefined;
        // Privacy: pe provider remote fără consimțământ medical, excludem
        // tipurile medicale din candidați ca clasificatorul să nu escaladeze la
        // fluxul medical. Vezi services/aiGuard.ts.
        const candidates = await filterMedicalCandidatesForAi(
          baseCandidates,
          entityLinks,
          params.medical_record_id ?? null
        );

        let classifyResult;
        try {
          classifyResult = await classifyDocument(firstOcrText, firstImageBase64, candidates);
        } catch (e) {
          const msg = humanizeAiError(e);
          Alert.alert(
            'Detectare tip indisponibilă',
            `${msg}\n\nContinuă cu tipul curent: ${DOCUMENT_TYPE_LABELS[type] ?? type}.`
          );
          classifyResult = null;
        }

        if (classifyResult) {
          if (
            classifyResult.confidence >= CLASSIFY_CONFIDENCE_AUTO_THRESHOLD &&
            classifyResult.type !== 'altul'
          ) {
            resolvedType = classifyResult.type;
            changeType(classifyResult.type);
          } else {
            const confirmed = await openClassifyConfirmSheet(classifyResult.top3);
            if (!confirmed) {
              setLlmFieldLoading(false);
              return;
            }
            resolvedType = confirmed;
            changeType(confirmed);
            typePickedRef.current = true;
          }
        }
      }

      // Guard privacy: tipul final poate fi trimis la AI? (medical + consimțământ
      // pe dosar / model local; tipuri sensibile → consimțământ per-tip). Vezi
      // services/aiGuard.ts.
      const guard = await ensureAiAnalysisAllowed({
        docType: resolvedType,
        entityLinks,
        recordIdHint: params.medical_record_id ?? null,
      });
      if (!guard.allowed) {
        if (guard.reason) Alert.alert('Analiză AI indisponibilă', guard.reason);
        setLlmFieldLoading(false);
        return;
      }

      const fileNotes: string[] = [];
      const pagesToProcess = pages.slice(0, 5); // max 5 fișiere per analiză AI
      for (let i = 0; i < pagesToProcess.length; i++) {
        const page = pagesToProcess[i];
        const ocrText = ocrTextsRef.current.get(page.localPath) ?? '';
        // Prima pagină pleacă mereu cu imaginea (acolo stau antetul, ștampilele
        // și 90% din câmpurile structurate). Pentru paginile următoare trimitem
        // imaginea doar dacă OCR-ul on-device e slab sau tipul are detalii
        // vizuale critice (talon/ITP) — altfel plătim degeaba încă o imagine.
        const needsImage =
          i === 0 ||
          ocrText.trim().length < AI_MIN_OCR_CHARS_FOR_TEXT_ONLY_PAGE ||
          VISUAL_DETAIL_DOC_TYPES.includes(resolvedType);
        const extracted = await readPageWithAi({
          type: resolvedType,
          uri: page.localPath,
          ocrText,
          withImage: needsImage,
        });
        // Prima pagină are antetul și ștampilele: AI-ul care a văzut-o bate citirea de pe telefon.
        fillForm(resolvedType, extracted, { replace: i === 0 });
        if (extracted.note) {
          fileNotes.push(extracted.note);
        }

        if (extracted.ocr_text) {
          ocrTextsRef.current.set(page.localPath, extracted.ocr_text);
          ocrStructuredTextsRef.current.set(page.localPath, extracted.ocr_text);
        }

        // Ștampila ITP n-a putut fi citită sigur: data o completează omul.
        if (resolvedType === 'talon' && !formRef.current.expiryDate) {
          Alert.alert(
            'Data ITP necesită completare',
            'Nu am putut citi sigur data de pe ultima ștampilă ITP. Completeaz-o la „Scadență ITP", de pe talon.'
          );
        }
      }

      const combinedAiOcr = Array.from(ocrStructuredTextsRef.current.values())
        .filter(Boolean)
        .join('\n\n---\n\n');
      if (combinedAiOcr) setLiveOcrText(combinedAiOcr);

      const combined = fileNotes.join('\n___________\n');
      if (combined) setNote(combined);
      applyCodes(resolvedType);
    } catch (e) {
      // Prin helperul comun: adaugă butonul „Deschide ghidul" când mesajul
      // trimite spre ghidul de cheie proprie (într-un Alert nativ, un URL scris
      // în text nu e apăsabil). Vezi services/aiErrorAlert.ts.
      showAiErrorAlert(e, 'Dacă persistă, completează manual câmpurile.');
    } finally {
      setLlmFieldLoading(false);
    }
  }

  async function handleManualOcr() {
    if (pages.length === 0) return;
    setAiOcrApplied(false);
    lastAiTextLengthRef.current = 0;
    // Recitire cerută explicit → completarea automată are voie să ruleze din nou.
    autoAiBlockedRef.current = false;
    autoAiRanRef.current = false;
    setOcrLoading(true);
    try {
      for (const page of pages) {
        if (isPdfFile(page.localPath)) {
          // ML Kit nu suportă PDF — încearcă extracție text
          await scanCodes(page.localPath);
          applyCodes(type);
          const pdf = await readPdfText(page.localPath);
          const pdfDisplay =
            pdf.text.trim() || '[PDF atașat – fișier tip imagine/scan, fără text extras]';
          ocrTextsRef.current.set(page.localPath, pdfDisplay);
          ocrStructuredTextsRef.current.set(page.localPath, pdf.layoutText || pdfDisplay);
        } else {
          await runOcrOnImage(page.localPath, true);
        }
      }
      const combined = Array.from(ocrTextsRef.current.values()).join('\n\n---\n\n');
      const structuredCombined = Array.from(ocrStructuredTextsRef.current.values()).join(
        '\n\n---\n\n'
      );
      setLiveOcrText(structuredCombined);
      if (combined.trim().length > 20) {
        void runAiOcrMapper(structuredCombined, autoAiDocType(combined));
      }
    } finally {
      setOcrLoading(false);
    }
  }

  // ── Photo management ──────────────────────────────────────────────────────

  function handleDeletePage(pageId: string) {
    setPages(prev => prev.filter(p => p.localPath !== pageId));
    ocrTextsRef.current.delete(pageId);
    ocrStructuredTextsRef.current.delete(pageId);
    codesRef.current.delete(pageId);
    setLiveOcrText(Array.from(ocrStructuredTextsRef.current.values()).join('\n\n---\n\n'));
  }

  function handleReorderPage(fromIndex: number, toIndex: number) {
    setPages(prev => {
      if (
        fromIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex < 0 ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }

  async function handleRotate(pageId: string, degrees: number) {
    const page = pages.find(p => p.localPath === pageId);
    if (!page) return;
    try {
      const rotated = await ImageManipulator.manipulateAsync(
        page.localPath,
        [{ rotate: degrees }],
        { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG }
      );
      await FileSystem.copyAsync({ from: rotated.uri, to: page.localPath });
      setPages(prev => {
        const next = [...prev];
        const idx = next.findIndex(p => p.localPath === pageId);
        if (idx !== -1) next[idx] = { ...next[idx], uri: rotated.uri };
        return next;
      });
      ocrTextsRef.current.delete(pageId);
      ocrStructuredTextsRef.current.delete(pageId);
      setAiOcrApplied(false);
      runOcrOnImage(page.localPath);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut roti imaginea');
    }
  }

  /** Procesează un PDF de la un URI local: salvare ca pagină + extract text
   *  + detecție tip + câmpuri. Folosit de pickPdf (picker) și de share intent. */
  async function ingestPdf(uri: string) {
    try {
      const { localPath: dest } = await savePdfAsPage(uri);
      setPages(prev => [...prev, { uri: dest, localPath: dest }]);

      // Extragere text din PDF
      setOcrLoading(true);
      try {
        await scanCodes(dest);
        applyCodes(type);
        const { text, layoutText } = await readPdfText(dest);
        const pdfText = text.trim();
        // Chiar dacă PDF-ul nu are text (scan), marcăm că există un PDF atașat
        const displayText = pdfText || '[PDF atașat – fișier tip imagine/scan, fără text extras]';
        ocrTextsRef.current.set(dest, displayText);
        ocrStructuredTextsRef.current.set(dest, layoutText || displayText);
        setLiveOcrText(Array.from(ocrStructuredTextsRef.current.values()).join('\n\n---\n\n'));
        if (pdfText) {
          if (pdfText.length < 100) {
            Alert.alert(
              'PDF scanat',
              'PDF-ul pare a fi o scanare – textul extras este limitat. Poți folosi OCR manual pe imaginile atașate.'
            );
          }
          const detectedType = typeFromCodes() ?? detectDocumentType(text);
          const accepted =
            !!detectedType &&
            contextVisibleDocTypes.includes(detectedType) &&
            mayBecome(detectedType, text);
          if (accepted) changeType(detectedType);
          const effectiveType = typeRef.current;
          const info = extractDocumentInfo(text);
          const fields = extractFieldsForType(effectiveType, text, layoutText);
          fillForm(
            effectiveType,
            { ...fields, ...datesFor(effectiveType, fields, info) },
            { replace: false }
          );
          applyCodes(effectiveType);
          const summary = isCarPaper(effectiveType) ? '' : formatOcrSummary(pdfText, info);
          if (summary) {
            setNote(prev => prev || summary);
          }
          const allStructured = Array.from(ocrStructuredTextsRef.current.values()).join(
            '\n\n---\n\n'
          );
          if (allStructured.trim().length > 20) {
            void runAiOcrMapper(allStructured, autoAiDocType(pdfText));
          }
        }
      } catch {
        // Extracția text a eșuat — continuăm fără text
      } finally {
        setOcrLoading(false);
      }
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut procesa PDF-ul');
    }
  }

  async function pickPdf() {
    try {
      const result = await pickDocument({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.uri) return;
      await ingestPdf(asset.uri);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut selecta PDF-ul');
    }
  }

  async function scanDocumentHandler() {
    try {
      const uris = await scanDocumentPages();
      if (!uris) return;
      await processAndSaveScannedPages(uris);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Scanarea a eșuat');
    }
  }

  function handleAddPage() {
    showActionMenu('Adaugă atașament', '', [
      { text: 'Scanează document', onPress: scanDocumentHandler },
      { text: 'Galerie', onPress: pickImage },
      { text: 'Din Fișiere', onPress: pickImageFromFiles },
      { text: 'Adaugă PDF', onPress: pickPdf },
      { text: 'Anulează', style: 'cancel' },
    ]);
  }

  async function processAndSaveImage(uri: string, exifOrientation?: number) {
    try {
      const saved = await saveImageAsPage(uri, type, exifOrientation);
      setPages(prev => [...prev, { uri: saved.processedUri, localPath: saved.localPath }]);
      runOcrOnImage(saved.localPath);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut procesa imaginea');
    }
  }

  async function processAndSaveScannedPages(uris: string[]) {
    if (uris.length === 0) return;
    try {
      const newPages = await saveScannedPagesBatch(uris, type);
      setPages(prev => [
        ...prev,
        ...newPages.map(p => ({ uri: p.localPath, localPath: p.localPath })),
      ]);
      for (const page of newPages) {
        runOcrOnImage(page.localPath);
      }
    } catch (e) {
      Alert.alert(
        'Eroare',
        e instanceof Error ? e.message : 'Nu s-au putut salva paginile scanate'
      );
    }
  }

  /** Delay între dismiss-ul unui fullScreenModal (cropper) și următorul push —
   *  iOS refuză present-on-dismissing (lecția alert-modal-race, 2026-05-25). */
  const CROPPER_SEQUENCE_DELAY_MS = 600;

  async function ingestSharedFiles(files: ShareIntentFile[]) {
    const plan = planShareIngest(files);

    const ignoredMsg = describeIgnored(plan);
    if (ignoredMsg) {
      // Așteaptă OK + dismiss-ul alertei înainte de a prezenta cropper-ul
      // (present-on-dismissing → modalul nu ar mai apărea).
      await new Promise<void>(resolve =>
        Alert.alert('Fișiere ignorate', ignoredMsg, [{ text: 'OK', onPress: () => resolve() }])
      );
      await new Promise(resolve => setTimeout(resolve, 350));
    }

    // Cold start / push în curs: lasă tranziția de navigare să se termine.
    await new Promise(resolve => InteractionManager.runAfterInteractions(() => resolve(null)));

    if (plan.pdf) {
      await ingestPdf(toFileUri(plan.pdf.path));
    }

    const total = plan.images.length;
    for (let i = 0; i < total; i++) {
      if (i > 0) {
        await new Promise(resolve => setTimeout(resolve, CROPPER_SEQUENCE_DELAY_MS));
      }
      const requestId = makeRequestId();
      const cropPromise = awaitCropper(requestId);
      router.push({
        pathname: '/cropper',
        params: {
          uri: toFileUri(plan.images[i].path),
          requestId,
          ...(total > 1 ? { progress: `${i + 1} din ${total}` } : {}),
        },
      });
      const croppedUri = await cropPromise;
      if (!croppedUri) continue; // anulat → pagina e sărită (spec: edge cases)
      await processAndSaveImage(croppedUri);
    }
  }

  /** Trimite imaginea prin cropper (fullScreenModal) și salvează rezultatul
   *  ca pagină. Folosit de ambele surse: Galerie și Fișiere. */
  async function cropAndProcessImage(uri: string) {
    const croppedUri = await cropImage(uri);
    if (!croppedUri) return;

    // Imaginea cropped a fost generată de expo-perspective-crop → EXIF
    // normalizat în output, nu mai trecem orientarea originală mai departe.
    await processAndSaveImage(croppedUri);
  }

  async function pickImage() {
    if (!(await ensurePhotoLibraryAccess())) {
      Alert.alert('Permisiune', 'Este nevoie de acces la galerie.');
      return;
    }
    const result = await pickImages({
      mediaTypes: ['images'],
      quality: 1,
      exif: true,
    });
    if (result.canceled || !result.assets[0]) return;
    await cropAndProcessImage(result.assets[0].uri);
  }

  async function pickImageFromFiles() {
    try {
      const result = await pickDocument({
        type: 'image/*',
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.uri) return;
      await cropAndProcessImage(asset.uri);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut selecta imaginea');
    }
  }

  // ── Validare ─────────────────────────────────────────────────────────────

  const hasAnyField =
    issueDate.trim() !== '' ||
    expiryDate.trim() !== '' ||
    note.trim() !== '' ||
    privateNotes.trim() !== '' ||
    Object.values(metadata).some(v => v.trim() !== '') ||
    entityLinks.length > 0;

  const canSave = pages.length > 0 || hasAnyField;

  // ── Submit ────────────────────────────────────────────────────────────────

  async function handleSubmit() {
    const problem = certificateProblem(type, metadata);
    if (problem) {
      Alert.alert('Verifică seria de șasiu', problem);
      return;
    }
    if (duplicateDoc) {
      const typeName = getDocumentLabel(duplicateDoc, customTypes);
      const action = await new Promise<'save' | 'update' | null>(resolve => {
        showActionMenu(
          'Document similar există',
          `Există deja un document de tip „${typeName}" pentru această entitate. Ce vrei să faci?`,
          [
            { text: 'Anulează', style: 'cancel', onPress: () => resolve(null) },
            {
              text: 'Deschide existentul',
              onPress: () => {
                resolve(null);
                InteractionManager.runAfterInteractions(() => {
                  router.push(`/(tabs)/documente/${duplicateDoc.id}`);
                });
              },
            },
            {
              text: 'Actualizează existent',
              onPress: () => resolve('update'),
            },
            { text: 'Salvează document nou', onPress: () => resolve('save') },
          ]
        );
      });
      if (!action) return;

      if (action === 'update') {
        setLoading(true);
        try {
          const newOcrText =
            Array.from(ocrStructuredTextsRef.current.values())
              .filter(Boolean)
              .join('\n\n---\n\n') || undefined;
          await updateDocument(duplicateDoc.id, {
            type: duplicateDoc.type,
            issue_date: issueDate.trim() || duplicateDoc.issue_date || undefined,
            expiry_date: !isNoExpiryType(duplicateDoc.type)
              ? expiryDate.trim() || duplicateDoc.expiry_date || undefined
              : undefined,
            note: note.trim() || duplicateDoc.note || undefined,
            file_path:
              pages.length > 0
                ? toRelativePath(pages[0].localPath)
                : (duplicateDoc.file_path ?? undefined),
            metadata: applyItpReviewFlag(
              metadata,
              duplicateDoc.type,
              expiryDate.trim() || duplicateDoc.expiry_date || '',
              confirmedItpDate
            ),
            auto_delete: autoDelete ?? duplicateDoc.auto_delete ?? undefined,
            ocr_text: newOcrText,
            private_notes: privateNotes.trim() || duplicateDoc.private_notes || undefined,
          });
          if (pages.length > 1) {
            const { addDocumentPage } = await import('@/services/documents');
            for (let i = 1; i < pages.length; i++) {
              await addDocumentPage(duplicateDoc.id, toRelativePath(pages[i].localPath));
            }
          }
          await refresh();
          router.replace(`/(tabs)/documente/${duplicateDoc.id}`);
        } catch (e) {
          Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut actualiza');
        } finally {
          setLoading(false);
        }
        return;
      }

      if (action !== 'save') return;
    }

    const vehId = entityLinks.find(l => l.entityType === 'vehicle')?.entityId;
    if (vehId && (type === 'rca' || type === 'vigneta' || type === 'casco')) {
      try {
        const vehDocs = await getDocumentsByEntity('vehicle_id', vehId);
        const overlap = findOverlappingDoc(vehDocs, {
          type,
          issue_date: formRef.current.issueDate.trim() || undefined,
          expiry_date: formRef.current.expiryDate.trim() || undefined,
        });
        if (overlap) {
          const until = overlap.expiry_date
            ? overlap.expiry_date.split('-').reverse().join('.')
            : '';
          const proceed = await new Promise<boolean>(resolve => {
            Alert.alert(
              'Acoperire suprapusă',
              `Ai deja un document „${DOCUMENT_TYPE_LABELS[type]}" valid${until ? ` până la ${until}` : ''} pe această mașină. Adaugi oricum?`,
              [
                { text: 'Anulează', style: 'cancel', onPress: () => resolve(false) },
                { text: 'Adaugă oricum', onPress: () => resolve(true) },
              ]
            );
          });
          if (!proceed) return;
        }
      } catch {
        // read failed → skip overlap check, continue to save
      }
    }

    setLoading(true);
    try {
      const newDoc = await createDocument({
        type,
        custom_type_id: type === 'custom' ? (customTypeId ?? undefined) : undefined,
        issue_date: formRef.current.issueDate.trim() || undefined,
        expiry_date: !isNoExpiryType(type)
          ? formRef.current.expiryDate.trim() || undefined
          : undefined,
        note: note.trim() || undefined,
        file_path: pages[0]?.localPath ? toRelativePath(pages[0].localPath) : undefined,
        person_id: entityLinks.find(l => l.entityType === 'person')?.entityId,
        property_id: entityLinks.find(l => l.entityType === 'property')?.entityId,
        vehicle_id: entityLinks.find(l => l.entityType === 'vehicle')?.entityId,
        card_id: entityLinks.find(l => l.entityType === 'card')?.entityId,
        animal_id: entityLinks.find(l => l.entityType === 'animal')?.entityId,
        company_id: entityLinks.find(l => l.entityType === 'company')?.entityId,
        extra_entity_links: entityLinks.length > 0 ? entityLinks : undefined,
        metadata: applyItpReviewFlag(
          metadata,
          type,
          formRef.current.expiryDate.trim(),
          confirmedItpDate
        ),
        auto_delete: autoDelete ?? undefined,
        ocr_text:
          Array.from(ocrStructuredTextsRef.current.values()).filter(Boolean).join('\n\n---\n\n') ||
          undefined,
        private_notes: privateNotes.trim() || undefined,
      });
      const { addDocumentPage } = await import('@/services/documents');
      for (let i = 1; i < pages.length; i++) {
        await addDocumentPage(newDoc.id, toRelativePath(pages[i].localPath));
      }
      await refresh();
      scheduleExpirationReminders().catch(() => {});

      const finalExpiry = formRef.current.expiryDate.trim();
      const navigateBack = () => {
        if (!navigateBackToSource(params.from, params.entityId)) {
          router.replace('/(tabs)/documente');
        }
      };
      const finishOrPromptCoverage = async () => {
        try {
          const vId = entityLinks.find(l => l.entityType === 'vehicle')?.entityId;
          if (!vId || !(type === 'rca' || type === 'itp' || type === 'vigneta')) {
            navigateBack();
            return;
          }
          const vDocs = await getDocumentsByEntity('vehicle_id', vId);
          const notifDays = await settings.getNotificationDays();
          const missing = findMissingObligations(vDocs, type, new Date(), notifDays);
          if (missing.length === 0) {
            navigateBack();
            return;
          }
          const first = missing[0];
          Alert.alert(
            `${DOCUMENT_TYPE_LABELS[type]} salvat`,
            `⚠️ ${first.label} ${first.status === 'missing' ? 'lipsește' : 'e expirat'} pe această mașină. Adaugi acum?`,
            [
              { text: 'Mai târziu', style: 'cancel', onPress: navigateBack },
              {
                text: `Adaugă ${first.label}`,
                onPress: () => {
                  InteractionManager.runAfterInteractions(() => {
                    router.replace({
                      pathname: '/(tabs)/documente/add',
                      params: {
                        vehicle_id: vId,
                        type: first.key,
                        ...(params.from ? { from: params.from, entityId: params.entityId } : {}),
                      },
                    });
                  });
                },
              },
            ]
          );
        } catch {
          navigateBack();
        }
      };
      if (finalExpiry && isCalendarAvailable()) {
        const linkedVehicleId = entityLinks.find(l => l.entityType === 'vehicle')?.entityId;
        const linkedPersonId = entityLinks.find(l => l.entityType === 'person')?.entityId;
        const linkedPropertyId = entityLinks.find(l => l.entityType === 'property')?.entityId;
        const entityName =
          (linkedPersonId && persons.find(p => p.id === linkedPersonId)?.name) ||
          (linkedVehicleId && vehicles.find(v => v.id === linkedVehicleId)?.name) ||
          (linkedPropertyId && properties.find(p => p.id === linkedPropertyId)?.name) ||
          undefined;
        setLoading(false);
        promptAddExpiryReminder({
          documentId: newDoc.id,
          docType: type,
          expiryDate: finalExpiry,
          entityName,
          note: note.trim() || undefined,
          displayLabel: getDocumentLabel(
            { type, custom_type_id: customTypeId ?? undefined },
            customTypes
          ),
          onDone: () => {
            void finishOrPromptCoverage();
          },
        });
        return;
      }

      if (type === 'bilet' && metadata.event_date && isCalendarAvailable()) {
        const title =
          [metadata.categorie, metadata.venue].filter(Boolean).join(' – ') || 'Eveniment';
        setLoading(false);
        promptAddEventReminder({
          documentId: newDoc.id,
          eventDate: metadata.event_date,
          title,
          venue: metadata.venue,
          note: note.trim() || undefined,
          onDone: navigateBack,
        });
        return;
      }

      setLoading(false);
      await finishOrPromptCoverage();
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut salva');
    } finally {
      setLoading(false);
    }
  }

  // ── Derived state ─────────────────────────────────────────────────────────

  // check-hardcoded-entities-disable-next-cluster
  // Mapping caller-specific: card cu nickname, dosar medical cu nume + persoană titulară.
  // Record<EntityType> e exhaustiv → TS forțează acoperirea oricărui tip de entitate
  // (a prins omisiunea „medical_record", care lăsa tab-ul „Dosar medical" gol în picker).
  const pickerGroups: Record<EntityType, { id: string; label: string }[]> = {
    person: persons.map(p => ({ id: p.id, label: p.name })),
    property: properties.map(p => ({ id: p.id, label: p.name })),
    vehicle: vehicles.map(v => ({ id: v.id, label: v.name })),
    animal: animals.map(a => ({ id: a.id, label: a.name })),
    company: companies.map(c => ({ id: c.id, label: c.name })),
    card: cards.map(c => ({ id: c.id, label: c.nickname })),
    medical_record: medicalRecords.map(r => {
      const owner = persons.find(p => p.id === r.person_id);
      return { id: r.id, label: owner ? `${r.name} (${owner.name})` : r.name };
    }),
  };
  const pickerEntities: { id: string; label: string }[] = pickerGroups[pickerCategory] ?? [];

  function toggleEntityLink(id: string) {
    setEntityLinks(prev => {
      const exists = prev.some(l => l.entityType === pickerCategory && l.entityId === id);
      if (exists) return prev.filter(l => !(l.entityType === pickerCategory && l.entityId === id));
      return [...prev, { entityType: pickerCategory, entityId: id }];
    });
  }

  // Sursa unică pentru afișarea entității — vezi useEntities.resolveEntityName.
  const getEntityDisplayName = resolveEntityName;

  const visibleStandardTypes = ALL_STANDARD_TYPES.filter(({ value }) =>
    contextVisibleDocTypes.includes(value)
  );

  const hasHiddenTypes = ALL_STANDARD_TYPES.length > visibleStandardTypes.length;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <FormPageScreen
        title="Adaugă document"
        onBack={() => navigateBackToSource(params.from, params.entityId) || router.back()}
        onSave={handleSubmit}
        saving={loading}
        saveDisabled={!canSave}
        scrollContentStyle={styles.scrollContent}
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        {/* 1. POZE & OCR */}
        <Text style={[styles.label, styles.sectionLabel]}>Poze / scan</Text>
        <DocumentPhotoSection
          pages={photoPages}
          ocrLoading={ocrLoading || aiOcrLoading}
          ocrText={liveOcrText || undefined}
          refreshKey={photoRefreshKey}
          onAddPage={handleAddPage}
          onRotate={handleRotate}
          onDelete={handleDeletePage}
          onRunOcr={handleManualOcr}
          onFullscreen={handleFullscreen}
          onReorderPage={handleReorderPage}
        />
        {aiOcrApplied && (
          <View style={[styles.aiBadge, { backgroundColor: C.primaryMuted ?? primaryMuted }]}>
            <Text style={[styles.aiBadgeText, { color: primary }]}>
              ✦ Câmpuri completate cu AI · Verifică înainte de salvare
            </Text>
          </View>
        )}
        <AiActionsRow
          busy={aiOcrLoading || llmFieldLoading}
          busyLabel={
            llmFieldLoading ? 'Analizez documentul cu AI...' : 'Completez câmpurile cu AI...'
          }
          showAction={
            textAiConsentAvailable && visionAvailable && pages.length > 0 && !llmFieldLoading
          }
          onAction={handleAiImageAnalysis}
        />

        {autoActivatedType && (
          <AutoActivatedBanner
            type={autoActivatedType}
            onDismiss={() => setAutoActivatedType(null)}
          />
        )}

        {duplicateDoc && (
          <DuplicateBanner
            doc={duplicateDoc}
            customTypes={customTypes}
            onPress={() => router.push(`/(tabs)/documente/${duplicateDoc.id}`)}
          />
        )}

        {/* 2. TIP DOCUMENT */}
        <DocTypePicker
          scheme={scheme}
          type={type}
          customTypeId={customTypeId}
          visibleStandardTypes={visibleStandardTypes}
          customTypes={customTypes}
          expanded={typePickerVisible}
          hasHiddenTypes={hasHiddenTypes}
          onToggleExpanded={() => setTypePickerVisible(v => !v)}
          onSelectStandard={value => {
            const combinedText = Array.from(ocrTextsRef.current.values()).join('\n\n---\n\n');
            setTypeManual(value);
            setCustomTypeId(null);
            const extracted = withCodes(
              value,
              extractFieldsForType(
                value,
                combinedText,
                Array.from(ocrStructuredTextsRef.current.values()).join('\n\n---\n\n')
              ),
              mergeCodes(codesRef.current.values())
            );
            typedRef.current.clear();
            setFormValues({ ...formRef.current, metadata: extracted.metadata });
            if (extracted.expiry_date || extracted.issue_date) {
              fillForm(value, { ...extracted, metadata: {} }, { replace: true });
            }
            setTypePickerVisible(false);
          }}
          onSelectCustom={id => {
            setTypeManual('custom');
            setCustomTypeId(id);
            setFormValues({ ...formRef.current, metadata: {} });
            setTypePickerVisible(false);
          }}
          onPressHiddenTypesLink={() => router.push('/(tabs)/setari')}
        />

        {/* 3. CÂMPURI SPECIFICE TIPULUI */}
        <DocumentMetadataFields
          scheme={scheme}
          type={type}
          metadata={metadata}
          editable={!loading}
          onChange={(key, value) => {
            typedRef.current.add(key);
            setFormValues({
              ...formRef.current,
              metadata: { ...formRef.current.metadata, [key]: value },
            });
          }}
        />

        {/* 4. DATE */}
        <DatePickerField
          label="Data emisiune (opțional)"
          value={issueDate}
          onChange={v => {
            typedRef.current.add(ISSUE_DATE_KEY);
            formRef.current = { ...formRef.current, issueDate: v };
            setIssueDate(v);
          }}
          disabled={loading}
        />
        {!isNoExpiryType(type) && (
          <DatePickerField
            label={EXPIRY_FIELD_LABEL[type] ?? 'Data expirare (opțional)'}
            value={expiryDate}
            onChange={v => {
              typedRef.current.add(EXPIRY_DATE_KEY);
              formRef.current = { ...formRef.current, expiryDate: v };
              setExpiryDate(v);
              setConfirmedItpDate(v);
            }}
            disabled={loading}
          />
        )}
        {type === 'talon' &&
        pages.length > 0 &&
        (expiryDate === '' || expiryDate !== confirmedItpDate) ? (
          <ItpReviewBanner
            expiryDate={expiryDate}
            onConfirm={() => setConfirmedItpDate(expiryDate)}
          />
        ) : null}
        {expiryDate && !isNoExpiryType(type) ? (
          <Pressable
            style={styles.calendarInlineBtn}
            onPress={async () => {
              if (!isCalendarAvailable()) {
                Alert.alert('Calendar indisponibil', 'Necesită build nativ (expo run:ios).');
                return;
              }
              const id = await addExpiryCalendarEvent({
                docType: type,
                expiryDate,
                entityName: undefined,
                note: note.trim() || undefined,
                displayLabel: getDocumentLabel(
                  { type, custom_type_id: customTypeId ?? undefined },
                  customTypes
                ),
              });
              if (!id)
                Alert.alert(
                  'Eroare',
                  'Nu s-a putut accesa calendarul. Verifică permisiunile în Setări.'
                );
              else Alert.alert('Calendar', 'Reminder adăugat în calendar.');
            }}
          >
            <Text style={styles.calendarInlineBtnText}>📅 Adaugă reminder în calendar</Text>
          </Pressable>
        ) : null}

        {/* 5. AUTO-ȘTERGERE */}
        <AutoDeletePicker
          value={autoDelete}
          hasExpiryDate={!!expiryDate}
          scheme={scheme}
          onChange={setAutoDelete}
        />

        {/* 6. NOTĂ */}
        <Text style={styles.label}>Notă (opțional)</Text>
        <ThemedTextInput
          style={[styles.input, styles.inputMultiline]}
          placeholder="Notă"
          value={note}
          onChangeText={setNote}
          multiline
          scrollEnabled
          editable={!loading}
        />

        {/* 6b. NOTĂ PRIVATĂ — nu se trimite la AI */}
        <PrivateNotesField
          value={privateNotes}
          scheme={scheme}
          editable={!loading}
          onChange={setPrivateNotes}
        />

        {/* 7. LEAGĂ DE ENTITATE */}
        <EntityLinkPicker
          scheme={scheme}
          entityLinks={entityLinks}
          pickerCategory={pickerCategory}
          pickerEntities={pickerEntities}
          visibleEntityTypes={visibleEntityTypes}
          resolveEntityName={getEntityDisplayName}
          onChangeCategory={setPickerCategory}
          onToggleEntity={toggleEntityLink}
        />
      </FormPageScreen>

      <ClassifyConfirmSheet
        visible={classifySheetVisible}
        top3={classifySheetTop3}
        allowedTypes={
          isValidEntityType(params.entityType)
            ? ENTITY_DOCUMENT_TYPES[params.entityType]
            : undefined
        }
        onCancel={() => resolveClassifySheet(null)}
        onConfirm={t => resolveClassifySheet(t)}
      />

      <FullscreenPhotoModal
        photos={fullscreenPhotos}
        initialIndex={fullscreenIndex}
        onClose={() => setFullscreenIndex(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  scrollContent: { padding: 20, paddingBottom: 48 },
  linked: { fontSize: 14, opacity: 0.8, marginBottom: 16 },
  label: { fontSize: 14, marginBottom: 6, opacity: 0.9 },
  sectionLabel: { marginTop: 8, fontSize: 15, fontWeight: '600', opacity: 1 },
  aiBadge: {
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 8,
  },
  aiBadgeText: { fontSize: 13, fontWeight: '600' },
  selectedBadge: { color: primary },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 20,
  },
  inputMultiline: { minHeight: 80, maxHeight: 180 },
  privateLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  privateHint: { fontSize: 12, marginBottom: 8, lineHeight: 16, opacity: 0.8 },
  privateInput: { borderColor: sensitiveBorder, backgroundColor: sensitiveBg },
  chipsScroll: { marginBottom: 20 },
  chipsRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  calendarInlineBtn: {
    alignSelf: 'flex-start',
    marginTop: -12,
    marginBottom: 20,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: primary,
  },
  calendarInlineBtnText: {
    fontSize: 13,
    color: primary,
    fontWeight: '500',
  },
});
