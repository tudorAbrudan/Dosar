import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StyleSheet, Alert, Pressable, ActivityIndicator } from 'react-native';
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useTheme } from '@react-navigation/native';
import { useColorScheme } from '@/components/useColorScheme';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Text, View, ThemedTextInput } from '@/components/Themed';
import { FormPageScreen } from '@/components/ui/FormPageScreen';
import { primary, primaryMuted, statusColors, sensitiveBorder, sensitiveBg } from '@/theme/colors';
import { iconColors, greys } from '@/theme/iconColors';
import { DatePickerField } from '@/components/DatePickerField';
import { ItpReviewBanner } from '@/components/document/ItpReviewBanner';
import { applyItpReviewFlag, talonItpNeedsReview } from '@/services/vehicleStatus';
import { DocumentPhotoSection } from '@/components/DocumentPhotoSection';
import type { PhotoPage } from '@/components/DocumentPhotoSection';
import { FullscreenPhotoModal } from '@/components/document/FullscreenPhotoModal';
import { AutoDeletePicker } from '@/components/document/AutoDeletePicker';
import { PrivateNotesField } from '@/components/document/PrivateNotesField';
import { LinkEntityOverlay } from '@/components/document/LinkEntityOverlay';
import { DocTypePicker } from '@/components/document/DocTypePicker';
import { DocumentMetadataFields } from '@/components/document/DocumentMetadataFields';
import { EntityLinksChipList } from '@/components/document/EntityLinksChipList';
import {
  getDocumentById,
  updateDocument,
  addDocumentPage,
  removeDocumentPage,
  setDocumentOcrText,
  reorderAllDocumentFiles,
  getDocumentsByEntity,
  addEntityLinkToDocument,
  removeEntityLinkFromDocument,
  getDocumentEntityLinks,
  lockPageOrientation,
  lockMainOrientation,
  setDocumentCalendarEventId,
} from '@/services/documents';
import { showAiErrorAlert } from '@/services/aiErrorAlert';
import { scheduleExpirationReminders } from '@/services/notifications';
import {
  updateExpiryCalendarEvent,
  updateBiletCalendarEvent,
  deleteCalendarEvent,
  isCalendarAvailable,
} from '@/services/calendar';
import { promptAddExpiryReminder, promptAddEventReminder } from '@/services/calendarPrompt';
import { extractDocumentInfo, detectDocumentType, formatOcrSummary } from '@/services/ocr';
import { ocrWithAutoRotate } from '@/services/ocrAutoRotate';
import { datesFor, extractFieldsForType, isCarPaper } from '@/services/ocrExtractors';
import {
  mergeCodes,
  readAddedCarPage,
  readDocumentCodes,
  withCodes,
  type DocumentCodes,
} from '@/services/documentCodes';
import { certificateProblem } from '@/services/ocr/certificate';
import { toFileUri } from '@/services/fileUtils';
import { cropImage } from '@/services/cropperBridge';
import { isPdfFile, extractTextFromPdf } from '@/services/pdfExtractor';
import { loadPageBase64ForAi } from '@/services/pdfOcr';
import { extractFieldsWithLlm } from '@/services/ocrLlmExtractor';
import { classifyDocument } from '@/services/aiClassifier';
import { scanDocumentPages } from '@/services/documentScanner';
import { saveImageAsPage, savePdfAsPage } from '@/services/documentPageStorage';
import { AI_CONSENT_KEY, canDoVision, humanizeAiError } from '@/services/aiProvider';
import { ensureAiAnalysisAllowed, filterMedicalCandidatesForAi } from '@/services/aiGuard';
import {
  DOCUMENT_TYPE_LABELS,
  getDocumentLabel,
  ENTITY_TYPE_EMOJI,
  NO_EXPIRY_DOC_TYPES,
} from '@/types';
import type { Document as DocType, DocumentType, DocumentEntityLink, EntityType } from '@/types';
import { useCustomTypes } from '@/hooks/useCustomTypes';
import { useFilteredDocTypes } from '@/hooks/useFilteredDocTypes';
import { useEntities } from '@/hooks/useEntities';
import { useDocumentReadOnly } from '@/hooks/useShareReadOnly';
import { ReadOnlyShareBanner } from '@/components/ReadOnlyShareBanner';
import { EXPIRY_FIELD_LABEL } from '@/types/documentFields';

export default function EditDocumentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const scheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const { customTypes } = useCustomTypes();
  const {
    companies,
    persons,
    properties,
    vehicles,
    cards,
    animals,
    medicalRecords,
    resolveEntityName,
  } = useEntities();

  const [doc, setDoc] = useState<DocType | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [aiOcrLoading] = useState(false);
  const [aiOcrApplied, setAiOcrApplied] = useState(false);
  const [llmFieldLoading, setLlmFieldLoading] = useState(false);
  const [textAiConsentAvailable, setTextAiConsentAvailable] = useState(false);
  const [visionAvailable, setVisionAvailable] = useState(false);
  const [fullscreenIndex, setFullscreenIndex] = useState<number | null>(null);
  const [linkEntityVisible, setLinkEntityVisible] = useState(false);
  const [entityLinks, setEntityLinks] = useState<DocumentEntityLink[]>([]);
  const [typePickerVisible, setTypePickerVisible] = useState(false);
  const [rotatedUris, setRotatedUris] = useState<Record<string, string>>({});

  const { readOnly: isReadOnly } = useDocumentReadOnly(typeof id === 'string' ? id : '');
  const blockIfReadOnly = useCallback(() => {
    if (!isReadOnly) return false;
    Alert.alert('Doar citire', 'Documentul e partajat cu tine ca doar-citire — nu poți edita.');
    return true;
  }, [isReadOnly]);

  // Picker entitate-aware (Option B): dacă documentul e atașat la entități,
  // afișează tipurile relevante pentru acele entități, ignorând setările globale.
  const attachedEntityTypes = useMemo<EntityType[]>(
    () => Array.from(new Set(entityLinks.map(l => l.entityType))),
    [entityLinks]
  );
  const { docTypeOptions: standardTypes } = useFilteredDocTypes(
    attachedEntityTypes.length > 0 ? { entityTypes: attachedEntityTypes } : undefined
  );

  // Form state — populated when doc loads
  const [type, setType] = useState<DocumentType>('buletin');
  const [customTypeId, setCustomTypeId] = useState<string | null>(null);
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  // Data ITP confirmată de user pe talon (vezi ITP_REVIEW_KEY). Orice dată pusă
  // automat (OCR/AI) diferă de ea → banner „de verificat" + flag la salvare.
  const [confirmedItpDate, setConfirmedItpDate] = useState('');
  const expiryDateRef = useRef('');
  const [note, setNote] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [metadata, setMetadata] = useState<Record<string, string>>({});
  const [autoDelete, setAutoDelete] = useState<string | null>(null);

  // Pre-completează data expirării ITP din talonul vehiculului (dacă lipsește)
  useEffect(() => {
    if (!doc || doc.type !== 'itp' || doc.expiry_date || !doc.vehicle_id) return;
    getDocumentsByEntity('vehicle_id', doc.vehicle_id)
      .then(docs => {
        const talon = docs.find(d => d.type === 'talon');
        const itpDate = talon?.metadata?.itp_expiry_date;
        // Nu propaga o dată de pe ștampilă pe care userul n-a confirmat-o încă.
        if (itpDate && !talonItpNeedsReview(talon)) {
          // Convertim ZZ.LL.AAAA → AAAA-LL-ZZ pentru DatePickerField
          const m = itpDate.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
          const isoDate = m ? `${m[3]}-${m[2]}-${m[1]}` : itpDate;
          setExpiryDate(isoDate);
          expiryDateRef.current = isoDate;
        }
      })
      .catch(() => {});
  }, [doc?.id, doc?.type, doc?.vehicle_id, doc?.expiry_date]);

  useEffect(() => {
    if (!id) return;
    getDocumentById(id)
      .then(d => {
        if (!d) return;
        setDoc(d);
        setType(d.type);
        setCustomTypeId(d.custom_type_id ?? null);
        setIssueDate(d.issue_date ?? '');
        setExpiryDate(d.expiry_date ?? '');
        expiryDateRef.current = d.expiry_date ?? '';
        setConfirmedItpDate(talonItpNeedsReview(d) ? '' : (d.expiry_date ?? ''));
        setNote(d.note ?? '');
        setPrivateNotes(d.private_notes ?? '');
        setMetadata(d.metadata ?? {});
        setAutoDelete(d.auto_delete ?? null);
      })
      .catch(() => {})
      .finally(() => setLoadingDoc(false));
    getDocumentEntityLinks(id)
      .then(links => setEntityLinks(links))
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    AsyncStorage.getItem(AI_CONSENT_KEY).then(v => setTextAiConsentAvailable(v === 'true'));
    canDoVision().then(setVisionAvailable);
  }, []);

  // Re-citește capabilitatea vision când ecranul recapătă focus (userul poate
  // schimba providerul AI din Setări).
  useFocusEffect(
    useCallback(() => {
      canDoVision().then(setVisionAvailable);
    }, [])
  );

  const allPages = useMemo(() => {
    if (!doc) return [];
    const main = doc.file_path
      ? [
          {
            id: '__main__',
            file_path: doc.file_path,
            orientation_locked: doc.main_orientation_locked,
          },
        ]
      : [];
    const extra = (doc.pages ?? []).map(p => ({
      id: p.id,
      file_path: p.file_path,
      orientation_locked: p.orientation_locked,
    }));
    return [...main, ...extra];
  }, [doc]);

  const entityName = useMemo<string | null>(() => {
    if (!doc) return null;
    if (doc.person_id) return persons.find(p => p.id === doc.person_id)?.name ?? null;
    if (doc.property_id) return properties.find(p => p.id === doc.property_id)?.name ?? null;
    if (doc.vehicle_id) return vehicles.find(v => v.id === doc.vehicle_id)?.name ?? null;
    if (doc.card_id) {
      const c = cards.find(c => c.id === doc.card_id);
      return c ? `${c.nickname ?? ''} ····${c.last4}`.trim() : null;
    }
    if (doc.animal_id) return animals.find(a => a.id === doc.animal_id)?.name ?? null;
    if (doc.company_id) return companies.find(c => c.id === doc.company_id)?.name ?? null;
    return null;
  }, [doc, persons, properties, vehicles, cards, animals, companies]);

  const photoPages: PhotoPage[] = useMemo(
    () =>
      allPages.map(p => ({
        id: p.id,
        uri: rotatedUris[p.file_path] ?? toFileUri(p.file_path),
      })),
    [allPages, rotatedUris]
  );

  const fullscreenPhotos = useMemo(
    () => photoPages.filter(p => !isPdfFile(p.uri) && !isPdfFile(p.id)),
    [photoPages]
  );

  function handleFullscreen(uri: string) {
    const idx = fullscreenPhotos.findIndex(p => p.uri === uri);
    if (idx >= 0) setFullscreenIndex(idx);
  }

  // ── Photo management (immediate, persists to DB) ─────────────────────────

  async function handleRotate(pageId: string, degrees: number) {
    if (!doc || blockIfReadOnly()) return;
    const page = allPages.find(p => p.id === pageId);
    if (!page) return;
    const sourceUri = rotatedUris[page.file_path] ?? toFileUri(page.file_path);
    try {
      const result = await ImageManipulator.manipulateAsync(sourceUri, [{ rotate: degrees }], {
        compress: 0.9,
        format: ImageManipulator.SaveFormat.JPEG,
      });
      setRotatedUris(prev => ({ ...prev, [page.file_path]: result.uri }));
      const absoluteUri = toFileUri(page.file_path);
      const dest = absoluteUri.startsWith('file://') ? absoluteUri.slice(7) : absoluteUri;
      await FileSystem.copyAsync({ from: result.uri, to: dest });
      // Lock orientarea — OCR-ul nu va mai încerca auto-rotire pe această pagină.
      if (pageId === '__main__') {
        await lockMainOrientation(doc.id);
      } else {
        await lockPageOrientation(pageId);
      }
      const updated = await getDocumentById(doc.id);
      if (updated) setDoc(updated);
    } catch {
      Alert.alert('Eroare', 'Nu s-a putut roti imaginea.');
    }
  }

  async function handleDeletePage(pageId: string) {
    if (!doc || blockIfReadOnly()) return;
    Alert.alert('Șterge pagina', 'Ești sigur că vrei să ștergi această pagină?', [
      { text: 'Anulează', style: 'cancel' },
      {
        text: 'Șterge',
        style: 'destructive',
        onPress: async () => {
          try {
            if (pageId === '__main__') {
              await updateDocument(doc.id, {
                type: doc.type,
                issue_date: doc.issue_date,
                expiry_date: doc.expiry_date,
                note: doc.note,
                file_path: undefined,
              });
            } else {
              await removeDocumentPage(pageId);
            }
            const updated = await getDocumentById(doc.id);
            setDoc(updated);
            const deletedPage = allPages.find(p => p.id === pageId);
            if (deletedPage) {
              setRotatedUris(prev => {
                const next = { ...prev };
                delete next[deletedPage.file_path];
                return next;
              });
            }
          } catch (e) {
            Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut șterge pagina');
          }
        },
      },
    ]);
  }

  async function handleReorderPage(fromIndex: number, toIndex: number) {
    if (!doc || blockIfReadOnly()) return;
    const paths = allPages.map(p => p.file_path);
    const newPaths = [...paths];
    const [moved] = newPaths.splice(fromIndex, 1);
    newPaths.splice(toIndex, 0, moved);
    try {
      await reorderAllDocumentFiles(doc.id, newPaths);
      const updated = await getDocumentById(doc.id);
      setDoc(updated);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut reordona');
    }
  }

  async function handleOcrSave(text: string) {
    if (!doc || blockIfReadOnly()) return;
    await setDocumentOcrText(doc.id, text);
    const updated = await getDocumentById(doc.id);
    setDoc(updated);
  }

  async function runAiImageAnalysis() {
    if (blockIfReadOnly()) return;
    if (allPages.length === 0) {
      Alert.alert('Fără imagini', 'Nu există imagini atașate documentului.');
      return;
    }
    setLlmFieldLoading(true);
    try {
      // Guard privacy (înainte de orice apel AI, inclusiv classify): un document
      // medical / atașat unui dosar medical nu pleacă la un provider remote fără
      // consimțământ. Vezi services/aiGuard.ts.
      const guard = await ensureAiAnalysisAllowed({ docType: type, entityLinks });
      if (!guard.allowed) {
        if (guard.reason) Alert.alert('Analiză AI indisponibilă', guard.reason);
        setLlmFieldLoading(false);
        return;
      }

      const firstPage = allPages[0];
      const pageUri = rotatedUris[firstPage.file_path] ?? toFileUri(firstPage.file_path);
      let imageBase64 = await loadPageBase64ForAi(pageUri, type);

      // Re-classify documentul cu AI vision + textul OCR existent (dacă există).
      // Trimitem și textul ca semnal suplimentar — pixtral-large bias spre
      // header-ul vizual al documentului, dar textul OCR are deja structurarea
      // [Concluzii]/[Diagnostic final] care identifică clar tipul.
      // Pragul de auto-prompt 0.5 (sub el oricum nu confirmăm) — useful pentru
      // cazuri în care classifier-ul e neîncrezător dar oferă semnal direcțional.
      let resolvedType: DocumentType = type;
      // Privacy: pe remote fără consimțământ medical, excludem tipurile medicale
      // din candidați ca reclasificarea să nu escaladeze la fluxul medical.
      const classifyCandidates = await filterMedicalCandidatesForAi(undefined, entityLinks);
      try {
        const classify = await classifyDocument(
          doc?.ocr_text ?? '',
          imageBase64,
          classifyCandidates
        );
        console.warn(
          `[runAiImageAnalysis] classify: type=${classify.type} conf=${classify.confidence.toFixed(2)} current=${type} top3=${classify.top3.map(t => `${t.type}:${t.confidence.toFixed(2)}`).join(',')}`
        );
        if (classify.type !== 'altul' && classify.type !== type && classify.confidence >= 0.5) {
          // classify.type vine din aiClassifier care returnează DOAR
          // STANDARD_DOC_TYPES (niciodată `custom`) — vezi VALID_TYPES din
          // aiClassifier.ts. Label-ul generic e safe aici.
          const oldLabel = DOCUMENT_TYPE_LABELS[type] ?? type;
          // ast-grep-ignore: no-document-type-labels-direct
          const newLabel = DOCUMENT_TYPE_LABELS[classify.type] ?? classify.type;
          const confLabel = `${Math.round(classify.confidence * 100)}%`;
          const confirmed = await new Promise<boolean>(resolve => {
            Alert.alert(
              'Tip detectat diferit',
              `AI a detectat că documentul e „${newLabel}" (${confLabel}), nu „${oldLabel}".\n\nSchimb tipul automat ca să extrag informațiile corecte?`,
              [
                { text: 'Păstrează „' + oldLabel + '"', onPress: () => resolve(false) },
                { text: 'Schimbă în „' + newLabel + '"', onPress: () => resolve(true) },
              ]
            );
          });
          if (confirmed) {
            resolvedType = classify.type;
            setType(classify.type);
            if (doc) {
              await updateDocument(doc.id, { type: classify.type });
              const refreshed = await getDocumentById(doc.id);
              if (refreshed) setDoc(refreshed);
            }
          }
        }
      } catch (e) {
        // silent-ai-catch-ok: reclasificarea e best-effort — la eșec continuăm cu
        // tipul curent, iar extracția de mai jos surfacează erorile AI reale.
        console.warn('[runAiImageAnalysis] classify failed:', e);
      }

      // Reclasificarea poate schimba tipul într-unul sensibil (ex. buletin) —
      // re-verifică guard-ul pe tipul rezolvat înainte de extracție.
      if (resolvedType !== type) {
        const reguard = await ensureAiAnalysisAllowed({ docType: resolvedType, entityLinks });
        if (!reguard.allowed) {
          if (reguard.reason) Alert.alert('Analiză AI indisponibilă', reguard.reason);
          setLlmFieldLoading(false);
          return;
        }
      }

      const ocrText = doc?.ocr_text ?? '';
      // Reclasificarea poate aduce un tip „high detail" (talon/ITP): reîncarcă
      // imaginea la profilul lui, ștampila ITP nu se citește la 1280px.
      if (resolvedType !== type) {
        imageBase64 = (await loadPageBase64ForAi(pageUri, resolvedType)) ?? imageBase64;
      }
      const extracted = await extractFieldsWithLlm(resolvedType, ocrText, imageBase64);
      if (Object.keys(extracted.metadata).length > 0)
        setMetadata(prev => ({ ...extracted.metadata, ...prev }));
      // Pentru tipuri fără expirare (certificate stare civilă, diplome, acte
      // proprietate, etc.) ignorăm orice expiry_date pe care AI l-ar fi
      // extras — nu vrem reminder fals pe documente permanente.
      if (extracted.expiry_date && !NO_EXPIRY_DOC_TYPES.has(resolvedType)) {
        setExpiryDate(extracted.expiry_date);
        expiryDateRef.current = extracted.expiry_date;
      }
      if (extracted.issue_date) setIssueDate(extracted.issue_date);
      if (extracted.note) setNote(extracted.note);
      if (extracted.ocr_text && doc) {
        await setDocumentOcrText(doc.id, extracted.ocr_text);
        const refreshed = await getDocumentById(doc.id);
        if (refreshed) setDoc(refreshed);
      } else if (doc) {
        // AI nu a returnat ocr_text — afișează diagnostic clar (vezi log Metro
        // pentru detalii: răspuns brut, lungime).
        Alert.alert(
          'AI nu a returnat transcrierea',
          `Câmpurile structurate s-au completat, dar AI nu a inclus „Text complet (OCR)" în răspuns.\n\nDetalii (în logul Metro):\n- note: ${extracted.note?.length ?? 0} char\n- metadata: ${Object.keys(extracted.metadata).length} câmpuri\n- ocr_text: lipsește\n\nPoți apăsa „🔍 Citește textul" din secțiunea „Poze / scan" ca să citești textul pe telefon.`
        );
      }
      setAiOcrApplied(true);

      // Talon fără expiry detectat → AI n-a putut citi sigur ștampila ITP.
      // Avertizează userul să completeze manual.
      if (resolvedType === 'talon' && !extracted.expiry_date) {
        const warning =
          extracted.metadata.itp_warning ??
          'Nu am putut detecta cu certitudine data expirării ITP de pe ștampila talonului. Verifică talonul și completează manual data în câmpul „Expiră".';
        Alert.alert('Data ITP necesită completare manuală', warning);
      }
    } catch (e) {
      // Prin helperul comun: adaugă butonul „Deschide ghidul" când mesajul
      // trimite spre ghidul de cheie proprie (într-un Alert nativ, un URL scris
      // în text nu e apăsabil). Vezi services/aiErrorAlert.ts.
      showAiErrorAlert(e, 'Dacă persistă, completează manual câmpurile.');
    } finally {
      setLlmFieldLoading(false);
    }
  }

  /** Galerie / Din Fișiere → ajustare margini, apoi salvare ca pagină.
   *  Scanner-ul nativ NU trece pe aici (face deja detecția marginilor). */
  async function cropAndAddPage(uri: string) {
    const croppedUri = await cropImage(uri);
    if (!croppedUri) return;
    await saveAndAddPage(croppedUri);
  }

  async function saveAndAddPage(uri: string) {
    if (!doc) return;
    try {
      const { relativePath } = await saveImageAsPage(uri, doc.type);
      if (!doc.file_path) {
        await updateDocument(doc.id, {
          type: doc.type,
          issue_date: doc.issue_date,
          expiry_date: doc.expiry_date,
          note: doc.note,
          file_path: relativePath,
          auto_delete: doc.auto_delete,
        });
      } else {
        await addDocumentPage(doc.id, relativePath);
      }
      const updated = await getDocumentById(doc.id);
      setDoc(updated);
      if (updated) runOcrOnNewPage(relativePath, updated);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut adăuga pagina');
    }
  }

  async function scanAndAddPages() {
    if (!doc) return;
    try {
      const uris = await scanDocumentPages();
      if (!uris) return;
      for (const uri of uris) {
        await saveAndAddPage(uri);
      }
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Scanarea a eșuat');
    }
  }

  async function saveAndAddPdf(uri: string) {
    if (!doc) return;
    try {
      const { relativePath } = await savePdfAsPage(uri);
      if (!doc.file_path) {
        await updateDocument(doc.id, {
          type: doc.type,
          issue_date: doc.issue_date,
          expiry_date: doc.expiry_date,
          note: doc.note,
          file_path: relativePath,
          auto_delete: doc.auto_delete,
        });
      } else {
        await addDocumentPage(doc.id, relativePath);
      }
      const updated = await getDocumentById(doc.id);
      setDoc(updated);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut adăuga PDF-ul');
    }
  }

  function handleAddPage() {
    if (blockIfReadOnly()) return;
    Alert.alert('Adaugă pagină', '', [
      { text: 'Scanează document', onPress: scanAndAddPages },
      {
        text: 'Galerie',
        onPress: async () => {
          const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (status !== 'granted') {
            Alert.alert('Permisiune', 'Este nevoie de acces la galerie.');
            return;
          }
          const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 1,
          });
          if (!result.canceled && result.assets[0]) await cropAndAddPage(result.assets[0].uri);
        },
      },
      {
        text: 'Din Fișiere',
        onPress: async () => {
          try {
            const result = await DocumentPicker.getDocumentAsync({
              type: 'image/*',
              copyToCacheDirectory: true,
            });
            if (!result.canceled && result.assets[0]?.uri) {
              await cropAndAddPage(result.assets[0].uri);
            }
          } catch (e) {
            Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut selecta imaginea');
          }
        },
      },
      {
        text: 'Adaugă PDF',
        onPress: async () => {
          try {
            const result = await DocumentPicker.getDocumentAsync({
              type: 'application/pdf',
              copyToCacheDirectory: true,
            });
            if (!result.canceled && result.assets[0]?.uri) {
              await saveAndAddPdf(result.assets[0].uri);
            }
          } catch (e) {
            Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut selecta PDF-ul');
          }
        },
      },
      { text: 'Anulează', style: 'cancel' },
    ]);
  }

  async function runOcrOnNewPage(localPath: string, currentDoc: DocType) {
    try {
      // Pagină nou-adăugată — niciodată lock-uită; lăsăm auto-rotate să încerce
      const codes = await readDocumentCodes(localPath);
      const { text, layoutText, rotated } = await ocrWithAutoRotate(localPath, false);
      if (!text.trim() && !codes.policy) return;
      const detectedType = codes.policy ? 'rca' : detectDocumentType(text);
      const info = extractDocumentInfo(text);
      const finalType =
        detectedType && detectedType !== 'altul' && detectedType !== 'custom'
          ? detectedType
          : currentDoc.type;
      // Pentru tipuri permanente (certificate stare civilă, diplome etc.),
      // nu scriem niciodată expiry_date — chiar dacă OCR găsește o dată,
      // probabil e data emiterii, nu o expirare reală.
      const allowExpiry = !NO_EXPIRY_DOC_TYPES.has(finalType);
      const summary = isCarPaper(finalType) ? '' : formatOcrSummary(text, info);
      const updates: Parameters<typeof updateDocument>[1] = {
        type: finalType,
        issue_date: info.issue_date ?? currentDoc.issue_date,
        expiry_date: allowExpiry ? (info.expiry_date ?? currentDoc.expiry_date) : undefined,
        note: !currentDoc.note && summary ? summary : currentDoc.note,
        file_path: currentDoc.file_path,
        auto_delete: currentDoc.auto_delete,
        ...(isCarPaper(finalType)
          ? readAddedCarPage(currentDoc, finalType, { text, layoutText, codes })
          : {}),
      };
      await updateDocument(currentDoc.id, updates);
      const existingOcr = currentDoc.ocr_text ?? '';
      await setDocumentOcrText(
        currentDoc.id,
        existingOcr ? `${existingOcr}\n\n---\n\n${text}` : text
      );
      const updated = await getDocumentById(currentDoc.id);
      setDoc(updated);
      if (updated) {
        setType(updated.type);
        if (updated.issue_date) setIssueDate(updated.issue_date);
        if (updated.expiry_date) {
          setExpiryDate(updated.expiry_date);
          expiryDateRef.current = updated.expiry_date;
        }
        if (!note && updated.note) setNote(updated.note);
        // Din formular rămâne ce a scris omul; doar valorile din codul QR / de bare îl corectează.
        const exact = withCodes(finalType, { metadata: {} }, codes).metadata;
        setMetadata(prev => ({ ...updated.metadata, ...prev, ...exact }));
      }
      if (rotated) setRotatedUris({});
    } catch {
      /* OCR opțional */
    }
  }

  const handleOcr = async () => {
    if (blockIfReadOnly()) return;
    if (allPages.length === 0) {
      Alert.alert('Fără imagini', 'Nu există imagini atașate acestui document.');
      return;
    }
    setOcrLoading(true);
    try {
      const texts: string[] = [];
      const layouts: string[] = [];
      const pageCodes: DocumentCodes[] = [];
      let anyRotated = false;
      for (const page of allPages) {
        try {
          pageCodes.push(await readDocumentCodes(page.file_path));
          if (isPdfFile(page.file_path)) {
            const pdfText = await extractTextFromPdf(toFileUri(page.file_path));
            if (pdfText.trim()) texts.push(pdfText);
          } else {
            const { text, layoutText, rotated } = await ocrWithAutoRotate(
              page.file_path,
              page.orientation_locked
            );
            if (text.trim()) texts.push(text);
            if (layoutText) layouts.push(layoutText);
            if (rotated) anyRotated = true;
          }
        } catch {
          /* pagina nu a putut fi scanată */
        }
      }
      if (anyRotated) setRotatedUris({});

      const combinedText = texts.join('\n');
      const codes = mergeCodes(pageCodes);
      if (!combinedText.trim() && !codes.policy) {
        Alert.alert('OCR', 'Nu s-a putut extrage text din imagini.');
        return;
      }

      const info = extractDocumentInfo(combinedText);
      const detectedType = codes.policy ? 'rca' : detectDocumentType(combinedText);
      const typeChanged =
        detectedType &&
        detectedType !== 'altul' &&
        detectedType !== 'custom' &&
        detectedType !== doc?.type;
      const effectiveType = (typeChanged ? detectedType : doc?.type) ?? 'altul';
      const extracted = withCodes(
        effectiveType,
        extractFieldsForType(effectiveType, combinedText, layouts.join('\n')),
        codes
      );
      const allowExpiry = !NO_EXPIRY_DOC_TYPES.has(effectiveType as DocumentType);
      const { issue_date: newIssue, expiry_date: newExpiry } = datesFor(
        effectiveType,
        extracted,
        info
      );

      const summary = isCarPaper(effectiveType) ? '' : formatOcrSummary(combinedText, info);

      const found: string[] = [];
      Object.entries(extracted.metadata)
        .slice(0, 5)
        .forEach(([, v]) => found.push(`• ${v}`));
      if (newExpiry) found.push(`📅 Expiră: ${newExpiry}`);
      if (newIssue) found.push(`📅 Emis: ${newIssue}`);

      const pageLabel = `${allPages.length} ${allPages.length === 1 ? 'pagină' : 'pagini'}`;
      const typeNote = typeChanged ? `\n\n📋 Tip detectat: ${effectiveType}` : '';
      const message =
        found.length > 0
          ? `Găsit din ${pageLabel}:${typeNote}\n\n${found.join('\n')}`
          : `Text extras din ${pageLabel}:${typeNote}\n\n${combinedText.slice(0, 400)}${combinedText.length > 400 ? '…' : ''}`;

      Alert.alert('Procesare OCR', message, [
        { text: 'Închide', style: 'cancel' },
        found.length > 0 || typeChanged
          ? {
              text: typeChanged
                ? `Aplică (schimbă tipul în ${effectiveType})`
                : 'Aplică pe document',
              onPress: async () => {
                if (typeChanged) setType(effectiveType as DocumentType);
                if (newExpiry) {
                  setExpiryDate(newExpiry);
                  expiryDateRef.current = newExpiry;
                }
                if (newIssue) setIssueDate(newIssue);
                if (!note && summary) setNote(summary);
                // Talon, CIV, RCA: citite după cod, deci corectează și ce era completat greșit.
                const exact = isCarPaper(effectiveType);
                setMetadata(prev =>
                  exact ? { ...prev, ...extracted.metadata } : { ...extracted.metadata, ...prev }
                );
                await setDocumentOcrText(doc!.id, combinedText);
                const updated = await getDocumentById(doc!.id);
                setDoc(updated);
                Alert.alert('Aplicat', 'Datele OCR au fost completate în formular.');
              },
            }
          : {
              text: 'Copiază în notă',
              onPress: async () => {
                setNote(combinedText.slice(0, 500));
                await setDocumentOcrText(doc!.id, combinedText);
                const updated = await getDocumentById(doc!.id);
                setDoc(updated);
              },
            },
      ]);
    } catch (e) {
      Alert.alert('Eroare OCR', e instanceof Error ? e.message : 'Eroare la procesare');
    } finally {
      setOcrLoading(false);
    }
  };

  // ── Entity ────────────────────────────────────────────────────────────────

  async function handleAddEntityLink(link: DocumentEntityLink) {
    if (!doc || blockIfReadOnly()) return;
    await addEntityLinkToDocument(doc.id, link);
    const updated = await getDocumentEntityLinks(doc.id);
    setEntityLinks(updated);
    setLinkEntityVisible(false);
  }

  async function handleRemoveEntityLink(link: DocumentEntityLink) {
    if (!doc || blockIfReadOnly()) return;
    await removeEntityLinkFromDocument(doc.id, link);
    const updated = await getDocumentEntityLinks(doc.id);
    setEntityLinks(updated);
  }

  // ── Save ─────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    if (!doc || blockIfReadOnly()) return;
    const problem = certificateProblem(type, metadata);
    if (problem) {
      Alert.alert('Verifică seria de șasiu', problem);
      return;
    }
    setSaving(true);
    try {
      // ocr_text NU se include — e gestionat exclusiv prin setDocumentOcrText
      // (manual OCR, AI vision, edit text). updateDocument partial îl lasă neatins.
      // expiry_date: dacă tipul curent e NO_EXPIRY, trimitem `undefined` —
      // updateDocument vede cheia prezentă și scrie SQL NULL (vezi comentariul
      // de la signature). Necesar pentru că UI ascunde input-ul când userul
      // schimbă tipul, dar ref-ul reține valoarea veche.
      const isNoExpiry = NO_EXPIRY_DOC_TYPES.has(type);
      await updateDocument(doc.id, {
        type,
        custom_type_id: type === 'custom' ? (customTypeId ?? undefined) : undefined,
        issue_date: issueDate.trim() || undefined,
        expiry_date: isNoExpiry ? undefined : expiryDateRef.current.trim() || undefined,
        note: note.trim() || undefined,
        file_path: doc.file_path,
        metadata: applyItpReviewFlag(
          metadata,
          type,
          isNoExpiry ? '' : expiryDateRef.current.trim(),
          confirmedItpDate
        ),
        auto_delete: autoDelete ?? undefined,
        private_notes: privateNotes.trim() || undefined,
      });
      scheduleExpirationReminders().catch(() => {});

      const navigateBack = () => {
        if (router.canGoBack()) router.back();
        else router.replace('/(tabs)/documente');
      };

      if (!isCalendarAvailable()) {
        navigateBack();
        return;
      }

      // Pentru tipuri NO_EXPIRY ignorăm ref-ul (poate conține stale) — fără
      // eveniment de calendar pentru documente fără expirare reală.
      const finalExpiry = isNoExpiry ? '' : expiryDateRef.current.trim();
      const isBilet = type === 'bilet';
      const biletDate = isBilet ? metadata.event_date?.trim() : undefined;
      const hasEvent = doc.calendar_event_id;

      // Dacă documentul are deja un eveniment în calendar, facem silent update / delete.
      if (hasEvent) {
        if (isBilet && biletDate) {
          const newId = await updateBiletCalendarEvent(hasEvent, {
            title: [metadata.categorie, metadata.venue].filter(Boolean).join(' – ') || 'Eveniment',
            eventDate: biletDate,
            venue: metadata.venue,
            note: note.trim() || undefined,
            documentId: doc.id,
          });
          if (newId && newId !== hasEvent) await setDocumentCalendarEventId(doc.id, newId);
        } else if (!isBilet && finalExpiry) {
          const newId = await updateExpiryCalendarEvent(hasEvent, {
            docType: type,
            expiryDate: finalExpiry,
            entityName: entityName ?? undefined,
            documentId: doc.id,
            note: note.trim() || undefined,
            displayLabel: getDocumentLabel(
              { type, custom_type_id: customTypeId ?? undefined },
              customTypes
            ),
          });
          if (newId && newId !== hasEvent) await setDocumentCalendarEventId(doc.id, newId);
        } else {
          // Userul a șters data → ștergem și eventul.
          await deleteCalendarEvent(hasEvent);
          await setDocumentCalendarEventId(doc.id, null);
        }
        navigateBack();
        return;
      }

      // Fără eveniment existent → comportamentul curent (Alert).
      if (isBilet && biletDate) {
        const title =
          [metadata.categorie, metadata.venue].filter(Boolean).join(' – ') || 'Eveniment';
        setSaving(false);
        promptAddEventReminder({
          documentId: doc.id,
          eventDate: biletDate,
          title,
          venue: metadata.venue,
          note: note.trim() || undefined,
          onDone: navigateBack,
        });
        return;
      }

      if (!isBilet && finalExpiry) {
        setSaving(false);
        promptAddExpiryReminder({
          documentId: doc.id,
          docType: type,
          expiryDate: finalExpiry,
          entityName: entityName ?? undefined,
          note: note.trim() || undefined,
          displayLabel: getDocumentLabel(
            { type, custom_type_id: customTypeId ?? undefined },
            customTypes
          ),
          onDone: navigateBack,
        });
        return;
      }

      navigateBack();
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut salva');
    } finally {
      setSaving(false);
    }
  };

  if (loadingDoc || !doc) {
    return (
      <View style={styles.center}>
        <Text>{loadingDoc ? 'Se încarcă...' : 'Document negăsit'}</Text>
      </View>
    );
  }

  return (
    <>
      <FormPageScreen
        title={getDocumentLabel(doc, customTypes)}
        onSave={handleSave}
        saving={saving}
        saveDisabled={isReadOnly}
        scrollContentStyle={styles.content}
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        {isReadOnly && <ReadOnlyShareBanner />}

        {/* 1. POZE & OCR */}
        <Text style={styles.sectionLabel}>Poze / scan</Text>
        <DocumentPhotoSection
          pages={photoPages}
          ocrLoading={ocrLoading || aiOcrLoading}
          ocrText={doc.ocr_text ?? undefined}
          onAddPage={handleAddPage}
          onRotate={handleRotate}
          onDelete={handleDeletePage}
          onRunOcr={handleOcr}
          onFullscreen={handleFullscreen}
          onReorderPage={handleReorderPage}
          onOcrTextSave={handleOcrSave}
        />
        {aiOcrApplied && (
          <View style={[styles.aiBadge, { backgroundColor: primaryMuted }]}>
            <Text style={[styles.aiBadgeText, { color: primary }]}>
              ✦ Câmpuri completate cu AI · Verifică înainte de salvare
            </Text>
          </View>
        )}
        {(aiOcrLoading || llmFieldLoading) && (
          <View style={styles.aiLoadingRow}>
            <ActivityIndicator size="small" color={primary} style={{ marginRight: 6 }} />
            <Text style={styles.aiLoadingText}>
              {llmFieldLoading ? 'Analizez documentul cu AI...' : 'Analizez cu AI...'}
            </Text>
          </View>
        )}
        {textAiConsentAvailable && visionAvailable && allPages.length > 0 && !llmFieldLoading && (
          <View>
            <View style={styles.aiActionsRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.aiActionBtn,
                  { borderColor: iconColors.amber.fg, opacity: pressed ? 0.75 : 1 },
                ]}
                onPress={runAiImageAnalysis}
              >
                <Text style={[styles.aiActionBtnText, { color: iconColors.amber.fg }]}>
                  Trimite documentul la AI
                </Text>
              </Pressable>
            </View>
            <Text style={styles.aiActionInfo}>
              Se trimite imaginea/PDF-ul documentului la AI pentru extragerea datelor. Acțiune
              manuală explicită.
            </Text>
          </View>
        )}

        {/* 2. TIP DOCUMENT */}
        <DocTypePicker
          scheme={scheme}
          type={type}
          customTypeId={customTypeId}
          visibleStandardTypes={standardTypes}
          customTypes={customTypes}
          expanded={typePickerVisible}
          onToggleExpanded={() => setTypePickerVisible(v => !v)}
          onSelectStandard={value => {
            setType(value);
            setCustomTypeId(null);
            setTypePickerVisible(false);
          }}
          onSelectCustom={id => {
            setType('custom');
            setCustomTypeId(id);
            setTypePickerVisible(false);
          }}
        />

        {/* 3. LEGAT DE ENTITATE */}
        <Text style={styles.label}>Legat de</Text>
        <EntityLinksChipList
          scheme={scheme}
          entityLinks={entityLinks}
          resolveEntityName={resolveEntityName}
          onRemove={handleRemoveEntityLink}
          onAdd={() => setLinkEntityVisible(true)}
        />

        {/* 4. CÂMPURI SPECIFICE TIPULUI */}
        <DocumentMetadataFields
          scheme={scheme}
          type={type}
          metadata={metadata}
          editable={!saving}
          onChange={(key, value) => setMetadata(prev => ({ ...prev, [key]: value }))}
        />

        {/* 5. DATE */}
        <DatePickerField
          label="Data emisiune (opțional)"
          value={issueDate}
          onChange={setIssueDate}
          disabled={saving}
        />
        {!NO_EXPIRY_DOC_TYPES.has(type) && (
          <DatePickerField
            label={EXPIRY_FIELD_LABEL[type] ?? 'Data expirare (opțional)'}
            value={expiryDate}
            onChange={v => {
              expiryDateRef.current = v;
              setExpiryDate(v);
              setConfirmedItpDate(v);
            }}
            disabled={saving}
          />
        )}
        {type === 'talon' && (expiryDate === '' || expiryDate !== confirmedItpDate) ? (
          <ItpReviewBanner
            expiryDate={expiryDate}
            onConfirm={() => setConfirmedItpDate(expiryDate)}
          />
        ) : null}

        {/* 6. AUTO-ȘTERGERE */}
        <AutoDeletePicker
          value={autoDelete}
          hasExpiryDate={!!expiryDate}
          scheme={scheme}
          onChange={setAutoDelete}
        />

        {/* 7. NOTĂ */}
        <Text style={styles.label}>Notă (opțional)</Text>
        <ThemedTextInput
          style={[styles.input, styles.inputMultiline]}
          placeholder="Notă"
          value={note}
          onChangeText={setNote}
          multiline
          editable={!saving}
        />

        {/* 7b. NOTĂ PRIVATĂ — nu se trimite la AI */}
        <PrivateNotesField
          value={privateNotes}
          scheme={scheme}
          editable={!saving}
          onChange={setPrivateNotes}
        />
      </FormPageScreen>

      {/* Fullscreen modal */}
      <FullscreenPhotoModal
        photos={fullscreenPhotos}
        initialIndex={fullscreenIndex}
        onClose={() => setFullscreenIndex(null)}
      />

      {/* Link entity overlay */}
      <LinkEntityOverlay
        visible={linkEntityVisible}
        scheme={scheme}
        entityLinks={entityLinks}
        groups={{
          // check-hardcoded-entities-disable-next-cluster
          // Mapping caller-specific: card-urile au label format diferit (nickname + last4),
          // iar dosarele medicale afișează numele + persoana titulară (1:1 cu Person).
          person: persons.map(p => ({ id: p.id, label: p.name })),
          vehicle: vehicles.map(v => ({ id: v.id, label: v.name })),
          property: properties.map(p => ({ id: p.id, label: p.name })),
          card: cards.map(c => ({ id: c.id, label: `${c.nickname ?? ''} ····${c.last4}` })),
          animal: animals.map(a => ({ id: a.id, label: a.name })),
          company: companies.map(c => ({ id: c.id, label: c.name })),
          medical_record: medicalRecords.map(r => {
            const owner = persons.find(p => p.id === r.person_id);
            return { id: r.id, label: owner ? `${r.name} (${owner.name})` : r.name };
          }),
        }}
        onAdd={handleAddEntityLink}
        onClose={() => setLinkEntityVisible(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  content: { padding: 20, paddingBottom: 48 },
  sectionLabel: { fontSize: 15, fontWeight: '600', opacity: 1, marginBottom: 10, marginTop: 4 },
  label: { fontSize: 14, marginBottom: 6, opacity: 0.9 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 20,
  },
  inputMultiline: { minHeight: 80 },
  privateLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  privateHint: { fontSize: 12, marginBottom: 8, lineHeight: 16, opacity: 0.6 },
  privateInput: { borderColor: sensitiveBorder, backgroundColor: sensitiveBg },
  actionRow: { flexDirection: 'row', gap: 12, marginTop: 8 },
  aiBadge: { borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12, marginTop: 8 },
  aiBadgeText: { fontSize: 13, fontWeight: '600' },
  aiLoadingRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  aiLoadingText: { fontSize: 12, fontStyle: 'italic', color: greys.text666 },
  aiActionsRow: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  aiActionBtn: { paddingVertical: 7, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1 },
  aiActionBtnText: { fontSize: 13, fontWeight: '600' },
  aiActionInfo: { fontSize: 11, marginTop: 4, lineHeight: 15, color: greys.text888 },
  btnOutline: {
    flex: 1,
    paddingVertical: 15,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: primary,
    alignItems: 'center',
  },
  btnOutlineText: { color: primary, fontSize: 16, fontWeight: '500', textAlign: 'center' },
  btnPrimary: {
    flex: 1,
    paddingVertical: 15,
    borderRadius: 12,
    backgroundColor: primary,
    alignItems: 'center',
  },
  btnPrimaryText: { color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  btnDisabled: { opacity: 0.5 },
  chipsScroll: { marginBottom: 20 },
  chipsRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  entityPickerRowDanger: { paddingVertical: 14, marginTop: 8 },
  entityPickerDangerText: { color: statusColors.critical, fontSize: 15 },
});
