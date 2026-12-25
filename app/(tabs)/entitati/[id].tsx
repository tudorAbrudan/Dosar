import { useEffect, useRef, useState, useCallback } from 'react';
import {
  StyleSheet,
  Pressable,
  RefreshControl,
  Alert,
  View as RNView,
  Text as RNText,
  FlatList,
} from 'react-native';
import { isShareableEntityType } from '@/services/shareZones';
import * as FileSystem from 'expo-file-system/legacy';
import { router, useLocalSearchParams, useFocusEffect, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ThemedTextInput } from '@/components/Themed';
import { FormSheetModal } from '@/components/ui/FormSheetModal';
import { BottomActionBar } from '@/components/BottomActionBar';
import type { BottomAction } from '@/components/BottomActionBar';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { primary } from '@/theme/colors';
import { useEntities } from '@/hooks/useEntities';
import { useDocuments } from '@/hooks/useDocuments';
import {
  addEntityLinkToDocument,
  getDocumentsWithLinks,
  setEntityDocumentOrder,
} from '@/services/documents';
import { getMedicalRecordByPersonId } from '@/services/medicalRecord';
import { toFileUri, toRelativePath } from '@/services/fileUtils';
import { DOCUMENT_TYPE_LABELS, getDocumentLabel } from '@/types';
import type { Document as DocType, DocumentType, EntityType } from '@/types';
import { useCustomTypes } from '@/hooks/useCustomTypes';
import { useEntityReadOnly } from '@/hooks/useShareReadOnly';
import { ReadOnlyShareBanner } from '@/components/ReadOnlyShareBanner';
import { getShareForEntity } from '@/services/sharing';
import type { SharedEntity } from '@/services/sharing';
import { deleteEntityShareEverywhere, leaveEntityShare } from '@/services/cloudShare';
import Animated, { useSharedValue, useAnimatedScrollHandler } from 'react-native-reanimated';
import { EntityStatusBar } from '@/components/EntityStatusBar';
import { VehicleLegalStatus } from '@/components/VehicleLegalStatus';
import { VehicleParallaxHero, MAX_HERO_HEIGHT } from '@/components/VehicleParallaxHero';
import { PersonContactCard } from '@/components/entity/PersonContactCard';
import { EntitySummaryCard } from '@/components/entity/EntitySummaryCard';
import { LinkDocumentModal } from '@/components/entity/LinkDocumentModal';
import { DocumentRow } from '@/components/entity/DocumentRow';
import { ReorderDocumentsModal } from '@/components/entity/ReorderDocumentsModal';
import { VehicleEditFields } from '@/components/entity/VehicleEditFields';
import { PersonEditFields } from '@/components/entity/PersonEditFields';
import { CompanyEditFields } from '@/components/entity/CompanyEditFields';
import { AnimalEditFields } from '@/components/entity/AnimalEditFields';
import { CardEditFields } from '@/components/entity/CardEditFields';
import {
  VehicleMaintenanceSection,
  type VehicleMaintenanceSectionHandle,
} from '@/components/VehicleMaintenanceSection';
import { PropertyProvidersSection } from '@/components/PropertyProvidersSection';
import { useVehicleStatus } from '@/hooks/useVehicleStatus';
import { ensurePhotoLibraryAccess, pickImages } from '@/services/pickers';

// check-hardcoded-entities-disable-next-cluster
const ENTITY_KIND_TO_TYPE: Record<
  'person_id' | 'property_id' | 'vehicle_id' | 'card_id' | 'animal_id' | 'company_id',
  EntityType
> = {
  person_id: 'person',
  property_id: 'property',
  vehicle_id: 'vehicle',
  card_id: 'card',
  animal_id: 'animal',
  company_id: 'company',
};

export default function EntityDetailScreen() {
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>();
  const scheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const C = Colors[scheme];
  const {
    persons,
    properties,
    vehicles,
    cards,
    animals,
    companies,
    refresh: refreshEntities,
    deletePerson,
    deleteProperty,
    deleteVehicle,
    deleteCard,
    deleteAnimal,
    deleteCompany,
    updatePerson,
    updateProperty,
    updateVehicle,
    updateCard,
    updateAnimal,
    updateCompany,
  } = useEntities();
  const { getDocumentsByEntity } = useDocuments();
  const { customTypes } = useCustomTypes();

  const [documents, setDocuments] = useState<DocType[]>([]);
  const [reorderVisible, setReorderVisible] = useState(false);
  const [reorderSaving, setReorderSaving] = useState(false);
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [entityName, setEntityName] = useState('');
  const [entityKind, setEntityKind] = useState<
    'person_id' | 'property_id' | 'vehicle_id' | 'card_id' | 'animal_id' | 'company_id'
  >('person_id');

  const [editVisible, setEditVisible] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [editName, setEditName] = useState('');
  const [editNickname, setEditNickname] = useState('');
  const [editLast4, setEditLast4] = useState('');
  const [editExpiry, setEditExpiry] = useState('');
  const [editSpecies, setEditSpecies] = useState('');
  const [editCui, setEditCui] = useState('');
  const [editRegCom, setEditRegCom] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editDateOfBirth, setEditDateOfBirth] = useState('');
  const [editPhotoUri, setEditPhotoUri] = useState<string | undefined>(undefined);
  const [editPlate, setEditPlate] = useState('');
  const [editFuelType, setEditFuelType] = useState<'diesel' | 'benzina' | 'gpl' | 'electric'>(
    'diesel'
  );
  const [contactExpanded, setContactExpanded] = useState(false);
  const [linkDocVisible, setLinkDocVisible] = useState(false);
  const [unlinkedDocs, setUnlinkedDocs] = useState<DocType[]>([]);

  const vehicle = vehicles.find(v => v.id === id);
  const autoEditTriggeredRef = useRef(false);
  const maintenanceRef = useRef<VehicleMaintenanceSectionHandle>(null);
  const scrollY = useSharedValue(0);
  const scrollHandler = useAnimatedScrollHandler(e => {
    scrollY.value = e.contentOffset.y;
  });
  const vehicleStatus = useVehicleStatus(entityKind === 'vehicle_id' ? vehicle : undefined);
  const { readOnly: isReadOnly } = useEntityReadOnly(ENTITY_KIND_TO_TYPE[entityKind], id ?? '');

  useEffect(() => {
    if (!id) return;
    const person = persons.find(p => p.id === id);
    const property = properties.find(p => p.id === id);
    const vehicle = vehicles.find(v => v.id === id);
    const card = cards.find(c => c.id === id);
    const animal = animals.find(a => a.id === id);
    const company = companies.find(c => c.id === id);
    if (person) {
      setEntityName(person.name);
      setEntityKind('person_id');
    } else if (property) {
      setEntityName(property.name);
      setEntityKind('property_id');
    } else if (vehicle) {
      setEntityName(vehicle.name);
      setEntityKind('vehicle_id');
    } else if (card) {
      setEntityName(card.nickname || 'Card');
      setEntityKind('card_id');
    } else if (animal) {
      setEntityName(animal.name);
      setEntityKind('animal_id');
    } else if (company) {
      setEntityName(company.name);
      setEntityKind('company_id');
    }
  }, [id, persons, properties, vehicles, cards, animals, companies]);

  async function loadDocs(kind: typeof entityKind, entityId: string) {
    if (!entityId) return;
    setLoading(true);
    setSelectedType(null);
    try {
      const list = await getDocumentsByEntity(kind, entityId);
      setDocuments(list);
    } catch {
      setDocuments([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!id || !entityName) return;
    loadDocs(entityKind, id);
  }, [id, entityKind, entityName]);

  useEffect(() => {
    if (autoEditTriggeredRef.current) return;
    if (edit !== '1') return;
    if (!entityName) return;
    autoEditTriggeredRef.current = true;
    openEditModal();
    router.setParams({ edit: undefined });
  }, [edit, entityName]);

  useFocusEffect(
    useCallback(() => {
      refreshEntities();
      if (id && entityName) {
        loadDocs(entityKind, id);
      }
    }, [id, entityKind, entityName])
  );

  // Spinner-ul doar la tragerea în jos. Legat de `loading`, pornea și la fiecare
  // revenire pe ecran (useFocusEffect → loadDocs), iar iOS lăsa apoi un spațiu gol
  // deasupra conținutului (2026-10-25).
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshEntities(),
        id && entityName ? loadDocs(entityKind, id) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  async function openLinkDoc() {
    if (isReadOnly) {
      Alert.alert(
        'Doar citire',
        'Entitatea e partajată cu tine ca doar-citire — nu poți asocia documente.'
      );
      return;
    }
    // `entity_links` include și dosarele medicale, care n-au coloană proprie.
    const all = await getDocumentsWithLinks();
    setUnlinkedDocs(all.filter(d => !d.entity_links?.length));
    setLinkDocVisible(true);
  }

  async function handleLinkDoc(docId: string) {
    await addEntityLinkToDocument(docId, {
      entityType: ENTITY_KIND_TO_TYPE[entityKind],
      entityId: id as string,
    });
    setLinkDocVisible(false);
    loadDocs(entityKind, id as string);
  }

  const deleteThisEntity = async () => {
    if (entityKind === 'person_id') await deletePerson(id!);
    else if (entityKind === 'property_id') await deleteProperty(id!);
    else if (entityKind === 'vehicle_id') await deleteVehicle(id!);
    else if (entityKind === 'animal_id') await deleteAnimal(id!);
    else if (entityKind === 'company_id') await deleteCompany(id!);
    else await deleteCard(id!);
  };

  const runDelete = async (share: SharedEntity | null, forEveryone: boolean) => {
    try {
      const entityType = ENTITY_KIND_TO_TYPE[entityKind];
      // Înaintea ștergerii locale: odată golită zona, ștergerea nu mai revocă partajarea.
      if (forEveryone) await deleteEntityShareEverywhere(entityType, id!);
      await deleteThisEntity();
      // Entitate primită prin partajare (drept de editare, altfel butonul
      // e blocat mai sus) — curăță bookkeeping-ul de sharing, altfel
      // rândul rămâne agățat în „Partajat cu mine" fără entitate locală.
      if (share?.role === 'participant') {
        await leaveEntityShare(entityType, id!).catch(() => {});
      }
      router.back();
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut șterge');
    }
  };

  const handleDelete = async () => {
    if (isReadOnly) {
      Alert.alert('Doar citire', 'Entitatea e partajată cu tine ca doar-citire — nu poți șterge.');
      return;
    }
    const share = await getShareForEntity(ENTITY_KIND_TO_TYPE[entityKind], id!).catch(() => null);
    const dossier = entityKind === 'person_id' ? await getMedicalRecordByPersonId(id!) : null;
    const dossierWarning = dossier
      ? '\n\nSe șterge și dosarul medical: valorile din analize, datele de urgență și conversațiile. Documentele medicale rămân.'
      : '';
    if (share?.role === 'owner') {
      Alert.alert(
        `Ștergi „${entityName}"?`,
        `Documentele legate rămân la tine.${dossierWarning}\n\n„${entityName}" e partajată. „Doar la mine": ceilalți păstrează copia și văd un mesaj că ai oprit partajarea. „Și la ei": dispare și de pe telefoanele lor, împreună cu documentele primite prin ea.`,
        [
          { text: 'Anulează', style: 'cancel' },
          // Pe iOS, RN colorează roșu un singur buton `destructive` (ultimul):
          // cel care șterge și la ceilalți.
          { text: 'Șterge doar la mine', onPress: () => void runDelete(share, false) },
          {
            text: 'Șterge și la ei',
            style: 'destructive',
            onPress: () => void runDelete(share, true),
          },
        ]
      );
      return;
    }
    Alert.alert(
      'Ștergere',
      `Ștergi „${entityName}"? Documentele legate nu vor fi șterse.${dossierWarning}`,
      [
        { text: 'Anulează', style: 'cancel' },
        { text: 'Șterge', style: 'destructive', onPress: () => void runDelete(share, false) },
      ]
    );
  };

  const openEditModal = () => {
    if (isReadOnly) {
      Alert.alert('Doar citire', 'Entitatea e partajată cu tine ca doar-citire — nu poți edita.');
      return;
    }
    if (entityKind === 'card_id') {
      const card = cards.find(c => c.id === id);
      setEditNickname(card?.nickname ?? '');
      setEditLast4(card?.last4 ?? '');
      setEditExpiry(card?.expiry ?? '');
    } else if (entityKind === 'animal_id') {
      const animal = animals.find(a => a.id === id);
      setEditName(animal?.name ?? '');
      setEditSpecies(animal?.species ?? '');
    } else if (entityKind === 'company_id') {
      const company = companies.find(c => c.id === id);
      setEditName(company?.name ?? '');
      setEditCui(company?.cui ?? '');
      setEditRegCom(company?.reg_com ?? '');
    } else {
      const person = persons.find(p => p.id === id);
      setEditName(entityName);
      if (entityKind === 'person_id' && person) {
        setEditPhone(person.phone ?? '');
        setEditEmail(person.email ?? '');
        setEditDateOfBirth(person.date_of_birth ?? '');
      }
    }
    if (entityKind === 'vehicle_id') {
      const vehicle = vehicles.find(v => v.id === id);
      setEditPhotoUri(vehicle?.photo_uri);
      setEditPlate(vehicle?.plate_number ?? '');
      setEditFuelType(vehicle?.fuel_type ?? 'diesel');
    }
    setEditVisible(true);
  };

  async function handlePickPhoto() {
    if (!(await ensurePhotoLibraryAccess())) {
      Alert.alert('Permisiune refuzată', 'Aplicația nu are acces la galerie.');
      return;
    }
    const result = await pickImages({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.7,
    });
    if (result.canceled || !result.assets || result.assets.length === 0) return;
    const asset = result.assets[0];
    const dir = `${FileSystem.documentDirectory}vehicles/`;
    try {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    } catch {
      // directorul există deja
    }
    // Filename unic per upload: forțează URI diferit → RN Image reîncarcă (fără cache vechi)
    const dest = `${dir}${id}-${Date.now()}.jpg`;
    await FileSystem.copyAsync({ from: asset.uri, to: dest });

    // Dacă există deja un fișier ales în aceeași sesiune de editare (neservit încă în DB),
    // șterge-l ca să nu lăsăm orfani pe disc.
    const savedUri = vehicle?.photo_uri;
    const prev = editPhotoUri;
    if (prev && prev !== savedUri) {
      try {
        await FileSystem.deleteAsync(toFileUri(prev), { idempotent: true });
      } catch {
        // best-effort
      }
    }
    setEditPhotoUri(toRelativePath(dest));
  }

  function handleRemovePhoto() {
    setEditPhotoUri(undefined);
  }

  async function handleCancelEdit() {
    // Curăță fișierul temporar dacă userul a ales o poză nouă dar nu a salvat
    if (isVehicle) {
      const savedUri = vehicle?.photo_uri;
      const prev = editPhotoUri;
      if (prev && prev !== savedUri) {
        try {
          await FileSystem.deleteAsync(toFileUri(prev), { idempotent: true });
        } catch {
          // best-effort
        }
      }
    }
    setEditVisible(false);
  }

  const handleSaveEdit = async () => {
    if (entityKind === 'card_id') {
      if (!editNickname.trim()) {
        Alert.alert('Eroare', 'Introdu un nickname.');
        return;
      }
    } else {
      if (!editName.trim()) {
        Alert.alert('Eroare', 'Introdu un nume.');
        return;
      }
    }
    setEditLoading(true);
    try {
      if (entityKind === 'person_id')
        await updatePerson(
          id!,
          editName.trim(),
          editPhone.trim() || undefined,
          editEmail.trim() || undefined,
          editDateOfBirth || undefined
        );
      else if (entityKind === 'property_id') await updateProperty(id!, editName.trim());
      else if (entityKind === 'vehicle_id') {
        const previousPhoto = vehicle?.photo_uri;
        await updateVehicle(
          id!,
          editName.trim(),
          editPhotoUri ?? null,
          editPlate.trim() || null,
          editFuelType
        );
        // Șterge fișierul vechi dacă poza s-a schimbat sau a fost ștearsă
        if (previousPhoto && previousPhoto !== editPhotoUri) {
          try {
            await FileSystem.deleteAsync(toFileUri(previousPhoto), { idempotent: true });
          } catch {
            // best-effort
          }
        }
      } else if (entityKind === 'animal_id')
        await updateAnimal(id!, editName.trim(), editSpecies.trim() || 'câine');
      else if (entityKind === 'company_id')
        await updateCompany(
          id!,
          editName.trim(),
          editCui.trim() || undefined,
          editRegCom.trim() || undefined
        );
      else
        await updateCard(
          id!,
          editNickname.trim(),
          editLast4.trim() || '****',
          editExpiry.trim() || undefined
        );
      await refreshEntities();
      setEditVisible(false);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut salva');
    } finally {
      setEditLoading(false);
    }
  };

  const isVehicle = entityKind === 'vehicle_id';
  const isCard = entityKind === 'card_id';
  const isAnimal = entityKind === 'animal_id';
  const isCompany = entityKind === 'company_id';
  const isPerson = entityKind === 'person_id';

  // Tipuri unice prezente în documente (ordinea primei apariții)
  const presentTypes = Array.from(new Set(documents.map(d => d.type)));
  const showFilter = presentTypes.length >= 2;
  const visibleDocuments = selectedType
    ? documents.filter(d => d.type === selectedType)
    : documents;

  return (
    <RNView style={[styles.container, { backgroundColor: C.background }]}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <RNView style={{ alignItems: 'center' }}>
              <RNText style={{ fontSize: 16, fontWeight: '600', color: C.text }}>
                {entityName || 'Entitate'}
              </RNText>
              {isVehicle && vehicle?.plate_number ? (
                <RNText style={{ fontSize: 12, fontWeight: '500', color: C.textSecondary }}>
                  {vehicle.plate_number}
                </RNText>
              ) : null}
            </RNView>
          ),
          headerLeft: () => (
            <Pressable onPress={() => router.back()} style={{ paddingRight: 16 }}>
              <RNText style={{ color: primary, fontSize: 16 }}>‹ Înapoi</RNText>
            </Pressable>
          ),
          headerRight: () => (
            <RNView style={styles.headerActions}>
              {isShareableEntityType(ENTITY_KIND_TO_TYPE[entityKind]) && (
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: '/trimite-pachet',
                      params: { entityType: ENTITY_KIND_TO_TYPE[entityKind], entityId: id },
                    })
                  }
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Trimite ca fișier"
                >
                  <Ionicons name="share-outline" size={24} color={primary} />
                </Pressable>
              )}
              <Pressable
                onPress={openEditModal}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Editează"
              >
                <Ionicons
                  name="create-outline"
                  size={24}
                  color={isReadOnly ? C.textSecondary : primary}
                />
              </Pressable>
            </RNView>
          ),
        }}
      />

      {isVehicle && vehicle?.photo_uri && (
        <VehicleParallaxHero photoUri={toFileUri(vehicle.photo_uri)} scrollY={scrollY} />
      )}

      {/* ── Document list ── */}
      <Animated.ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          isVehicle && vehicle?.photo_uri ? { paddingTop: MAX_HERO_HEIGHT + 8 } : null,
        ]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.primary} />
        }
        showsVerticalScrollIndicator={false}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
      >
        {isReadOnly && <ReadOnlyShareBanner />}

        {isPerson &&
          (() => {
            const person = persons.find(p => p.id === id);
            if (!person) return null;
            return (
              <PersonContactCard
                phone={person.phone}
                email={person.email}
                expanded={contactExpanded}
                scheme={scheme}
                onToggle={() => setContactExpanded(v => !v)}
              />
            );
          })()}

        {/* La prima încărcare lista e goală: fără card, altfel apare „Lipsește" o clipă. */}
        {!isVehicle && id && (!loading || documents.length > 0) && (
          <EntitySummaryCard
            entityType={ENTITY_KIND_TO_TYPE[entityKind]}
            entityId={id}
            documents={documents}
            customTypes={customTypes}
            readOnly={isReadOnly}
          />
        )}

        {isVehicle && <EntityStatusBar items={vehicleStatus.items} />}
        {isVehicle && (
          <VehicleLegalStatus vehicleId={id as string} obligations={vehicleStatus.legal} />
        )}

        {isVehicle && (
          <VehicleMaintenanceSection
            ref={maintenanceRef}
            vehicleId={id as string}
            vehicleName={vehicle?.name ?? entityName}
            readOnly={isReadOnly}
          />
        )}

        {entityKind === 'property_id' && (
          <PropertyProvidersSection propertyId={id as string} readOnly={isReadOnly} />
        )}

        <RNView style={styles.sectionHeader}>
          <RNText
            style={[styles.sectionTitle, styles.sectionTitleInline, { color: C.textSecondary }]}
          >
            DOCUMENTE LEGATE
          </RNText>
          {documents.length >= 2 && !isReadOnly && (
            <Pressable onPress={() => setReorderVisible(true)} hitSlop={10}>
              <RNText style={[styles.reorderLink, { color: primary }]}>Ordonează</RNText>
            </Pressable>
          )}
        </RNView>

        {showFilter && (
          <FlatList
            data={[null, ...presentTypes]}
            keyExtractor={item => item ?? '__all__'}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.filterBar}
            contentContainerStyle={styles.filterBarContent}
            renderItem={({ item }) => {
              const active = selectedType === item;
              return (
                <Pressable
                  style={[
                    styles.filterChip,
                    active
                      ? { backgroundColor: primary }
                      : { backgroundColor: C.card, borderColor: C.border, borderWidth: 1 },
                  ]}
                  onPress={() => setSelectedType(item)}
                >
                  <RNText style={[styles.filterChipText, { color: active ? '#fff' : C.text }]}>
                    {item === null ? 'Toate' : (DOCUMENT_TYPE_LABELS[item as DocumentType] ?? item)}
                  </RNText>
                </Pressable>
              );
            }}
          />
        )}

        {visibleDocuments.length === 0 && !loading && (
          <RNText style={[styles.empty, { color: C.textSecondary }]}>
            {documents.length === 0
              ? 'Niciun document. Adaugă unul mai jos.'
              : 'Niciun document pentru tipul selectat.'}
          </RNText>
        )}

        {visibleDocuments.map(doc => (
          <DocumentRow
            key={doc.id}
            doc={doc}
            scheme={scheme}
            customTypes={customTypes}
            onPress={() =>
              router.push({
                pathname: '/(tabs)/documente/[id]',
                params: { id: doc.id, from: 'entity', entityId: id },
              })
            }
          />
        ))}
      </Animated.ScrollView>

      <ReorderDocumentsModal
        visible={reorderVisible}
        documents={documents}
        customTypes={customTypes}
        scheme={scheme}
        saving={reorderSaving}
        onClose={() => setReorderVisible(false)}
        onSave={async orderedIds => {
          if (!id) return;
          setReorderSaving(true);
          try {
            await setEntityDocumentOrder(ENTITY_KIND_TO_TYPE[entityKind], id, orderedIds);
            await loadDocs(entityKind, id);
            setReorderVisible(false);
          } catch (e) {
            Alert.alert('Eroare', e instanceof Error ? e.message : 'Eroare necunoscută');
          } finally {
            setReorderSaving(false);
          }
        }}
      />

      {/* ── Bottom actions ── */}
      <BottomActionBar
        topActions={
          isVehicle
            ? ([
                {
                  icon: 'flame-outline',
                  label: 'Carburant',
                  onPress: () =>
                    router.push(
                      `/(tabs)/entitati/fuel?vehicleId=${id}&vehicleName=${encodeURIComponent(entityName)}`
                    ),
                },
                {
                  icon: 'construct-outline',
                  label: 'Mentenanță',
                  onPress: () => maintenanceRef.current?.openAddModal(),
                  disabled: isReadOnly,
                },
              ] as BottomAction[])
            : undefined
        }
        actions={[
          {
            icon: 'add-circle-outline',
            label: 'Adaugă doc',
            onPress: () =>
              router.push({
                pathname: '/(tabs)/documente/add',
                params: { [entityKind]: id, from: 'entity', entityId: id },
              }),
            disabled: isReadOnly,
          },
          {
            icon: 'link-outline',
            label: 'Asociază',
            onPress: openLinkDoc,
            disabled: isReadOnly,
          },
          {
            icon: 'trash-outline',
            label: 'Șterge',
            onPress: handleDelete,
            danger: true,
            disabled: isReadOnly,
          },
        ]}
      />

      <LinkDocumentModal
        visible={linkDocVisible}
        unlinkedDocs={unlinkedDocs}
        scheme={scheme}
        customTypes={customTypes}
        onClose={() => setLinkDocVisible(false)}
        onLink={handleLinkDoc}
      />

      {/* ── Edit modal ── */}
      <FormSheetModal
        visible={editVisible}
        title="Editează entitate"
        onClose={handleCancelEdit}
        onSave={handleSaveEdit}
        saving={editLoading}
      >
        {!isCard && (
          <RNView>
            <RNText style={[styles.modalLabel, { color: C.textSecondary }]}>Nume</RNText>
            <ThemedTextInput
              style={styles.modalInput}
              placeholder="Nume"
              value={editName}
              onChangeText={setEditName}
              editable={!editLoading && !isReadOnly}
            />
          </RNView>
        )}

        {isVehicle && (
          <VehicleEditFields
            scheme={scheme}
            photoUri={editPhotoUri}
            plate={editPlate}
            fuelType={editFuelType}
            disabled={editLoading || isReadOnly}
            onPickPhoto={handlePickPhoto}
            onRemovePhoto={handleRemovePhoto}
            onChangePlate={setEditPlate}
            onChangeFuelType={setEditFuelType}
          />
        )}

        {isPerson && (
          <PersonEditFields
            scheme={scheme}
            phone={editPhone}
            email={editEmail}
            dateOfBirth={editDateOfBirth}
            disabled={editLoading || isReadOnly}
            onChangePhone={setEditPhone}
            onChangeEmail={setEditEmail}
            onChangeDateOfBirth={setEditDateOfBirth}
          />
        )}

        {isCompany && (
          <CompanyEditFields
            scheme={scheme}
            cui={editCui}
            regCom={editRegCom}
            disabled={editLoading || isReadOnly}
            onChangeCui={setEditCui}
            onChangeRegCom={setEditRegCom}
          />
        )}

        {isAnimal && (
          <AnimalEditFields
            scheme={scheme}
            species={editSpecies}
            disabled={editLoading || isReadOnly}
            onChangeSpecies={setEditSpecies}
          />
        )}

        {isCard && (
          <CardEditFields
            scheme={scheme}
            nickname={editNickname}
            last4={editLast4}
            expiry={editExpiry}
            disabled={editLoading || isReadOnly}
            onChangeNickname={setEditNickname}
            onChangeLast4={setEditLast4}
            onChangeExpiry={setEditExpiry}
          />
        )}
      </FormSheetModal>
    </RNView>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 24, paddingLeft: 8 },
  container: { flex: 1 },

  // Scroll
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 },
  sectionTitle: { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, marginBottom: 10 },
  sectionTitleInline: { marginBottom: 0 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  reorderLink: { fontSize: 13, fontWeight: '600' },
  empty: { fontSize: 14, marginBottom: 16, opacity: 0.7 },

  // Filter chips
  filterBar: { marginBottom: 12 },
  filterBarContent: { gap: 8, paddingVertical: 2 },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
  },
  filterChipText: { fontSize: 13, fontWeight: '500' },

  modalLabel: { fontSize: 14, marginBottom: 6 },
  modalInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 16,
  },
});
