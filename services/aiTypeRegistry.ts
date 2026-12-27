import type { DocumentType } from '@/types';
import { DOCUMENT_TYPE_LABELS } from '@/types';

export interface AiTypeEntry {
  /** Label canonical (același din DOCUMENT_TYPE_LABELS). */
  label: string;
  /** Sinonime user-facing pe care AI le poate vedea în document. */
  aliases: string[];
  /** Descriere scurtă pentru clasificator: ce e tipul și cum îl recunoști. */
  description: string;
  /** Semne distinctive concrete pe document (antet, câmpuri caracteristice). */
  distinguishingMarks?: string[];
}

export const DOC_TYPE_AI_REGISTRY: Partial<Record<DocumentType, AiTypeEntry>> = {
  buletin: {
    label: DOCUMENT_TYPE_LABELS.buletin,
    aliases: ['buletin', 'carte de identitate', 'CI', 'CNP'],
    description: 'Cartea de identitate românească emisă de autoritățile române.',
    distinguishingMarks: ['CNP 13 cifre', 'Antet ROMANIA', 'Câmpul „Cetățenia"'],
  },
  pasaport: {
    label: DOCUMENT_TYPE_LABELS.pasaport,
    aliases: ['pasaport', 'passport'],
    description: 'Pașaport românesc sau străin.',
    distinguishingMarks: ['Cuvântul „PASSPORT/PAȘAPORT"', 'Pagină biometrică cu fotografie'],
  },
  permis_auto: {
    label: DOCUMENT_TYPE_LABELS.permis_auto,
    aliases: ['permis auto', 'permis de conducere', 'driving licence'],
    description: 'Permis de conducere românesc sau european.',
    distinguishingMarks: ['Categorii vehicul (B, C, D)', 'Data emiterii și expirării'],
  },
  talon: {
    label: DOCUMENT_TYPE_LABELS.talon,
    aliases: ['talon', 'certificat de înmatriculare'],
    description: 'Certificatul de înmatriculare al unui vehicul (talon).',
    distinguishingMarks: [
      'Câmpuri A, B, C, D, E, F (caroserie, motor, masă)',
      'Titlul „ANEXA LA CERTIFICATUL DE ÎNMATRICULARE"',
      'Tabelul „INSPECȚII TEHNICE PERIODICE", cu ștampile: e parte din talon, NU îl face document „itp"',
      'Numărul de înmatriculare în format „B 123 ABC"',
    ],
  },
  carte_auto: {
    label: DOCUMENT_TYPE_LABELS.carte_auto,
    aliases: ['carte auto', 'carte de identitate vehicul', 'CIV'],
    description:
      'Cartea de identitate a vehiculului (CIV): document separat de talon, fără număr de înmatriculare.',
  },
  rca: {
    label: DOCUMENT_TYPE_LABELS.rca,
    aliases: [
      'RCA',
      'asigurare auto obligatorie',
      'răspundere civilă auto',
      'asigurare mașină obligatorie',
      'poliță RCA',
    ],
    description: 'Asigurare auto obligatorie (RCA) emisă de un asigurator autorizat ASF.',
    distinguishingMarks: [
      'Numărul de înmatriculare al vehiculului',
      'Antet ASF + asigurator',
      'Mențiunea „răspundere civilă"',
    ],
  },
  casco: {
    label: DOCUMENT_TYPE_LABELS.casco,
    aliases: ['CASCO', 'asigurare auto facultativă', 'asigurare mașină full'],
    description: 'Asigurare auto facultativă (CASCO) care acoperă daune proprii ale vehiculului.',
    distinguishingMarks: ['Mențiunea „CASCO" sau „facultativ"', 'Lista acoperiri (furt, daune)'],
  },
  itp: {
    label: DOCUMENT_TYPE_LABELS.itp,
    aliases: ['ITP', 'inspecție tehnică periodică', 'verificare tehnică'],
    description:
      'Raportul unei singure inspecții tehnice periodice, dat de stația ITP (separat de talon).',
    distinguishingMarks: [
      'Titlul „RAPORT DE INSPECȚIE TEHNICĂ"',
      'Rezultatul ADMIS / RESPINS și kilometrajul',
      'NEGATIV: dacă are câmpurile codificate D.1, F.1, P.1 sau „Numărul certificatului", e „talon", chiar dacă scrie „INSPECȚII TEHNICE PERIODICE"',
    ],
  },
  vigneta: {
    label: DOCUMENT_TYPE_LABELS.vigneta,
    aliases: ['rovignetă', 'rovinieta', 'vignetă', 'taxă drum', 'CNAIR'],
    description: 'Rovinietă (taxă de utilizare a rețelei de drumuri).',
    distinguishingMarks: ['CNAIR', 'Perioadă valabilitate (zile/lună/an)'],
  },
  act_proprietate: {
    label: DOCUMENT_TYPE_LABELS.act_proprietate,
    aliases: ['act de proprietate', 'contract vânzare-cumpărare imobil', 'titlu de proprietate'],
    description: 'Document care atestă dreptul de proprietate asupra unui imobil.',
  },
  cadastru: {
    label: DOCUMENT_TYPE_LABELS.cadastru,
    aliases: ['cadastru', 'extras de carte funciară', 'ANCPI', 'plan cadastral'],
    description: 'Document cadastral / extras de carte funciară de la ANCPI.',
  },
  factura: {
    label: DOCUMENT_TYPE_LABELS.factura,
    aliases: ['factură', 'invoice', 'factură fiscală'],
    description: 'Factură (utilități, servicii, produse).',
    distinguishingMarks: ['Număr factură', 'Furnizor + cumpărător', 'Total de plată', 'Scadență'],
  },
  impozit_proprietate: {
    label: DOCUMENT_TYPE_LABELS.impozit_proprietate,
    aliases: ['impozit clădire', 'impozit teren', 'decizie impunere', 'taxă locală'],
    description: 'Decizie de impunere sau dovadă de plată impozit local.',
  },
  pad: {
    label: DOCUMENT_TYPE_LABELS.pad,
    aliases: [
      'PAD',
      'PAID',
      'asigurare locuință',
      'asigurare casă',
      'asigurare obligatorie locuință',
      'poliță locuință',
      'poliță obligatorie',
    ],
    description:
      'Polița de Asigurare obligatorie a Locuinței împotriva Dezastrelor naturale (PAD) emisă prin PAID.',
    distinguishingMarks: [
      'Cuvântul „PAD" sau „PAID"',
      'Mențiunea „dezastre naturale" (cutremur, alunecări de teren, inundații)',
      'Adresa locuinței',
    ],
  },
  contract: {
    label: DOCUMENT_TYPE_LABELS.contract,
    aliases: ['contract', 'chirie', 'închiriere', 'prestări servicii', 'vânzare-cumpărare'],
    description:
      'Contract civil sau comercial (chirie, prestări servicii, vânzare etc.). Document de sine stătător cu părți, clauze și semnături — NU este un alt document care doar conține un număr de contract administrativ în antet.',
    distinguishingMarks: [
      'Titlul „CONTRACT" sau „CONVENȚIE" ca antet central al documentului (nu doar număr de înregistrare în colț)',
      'Părți contractante listate cu nume complet + CNP/CUI (Locatar/Locator, Cumpărător/Vânzător, Prestator/Beneficiar)',
      'Articole sau clauze numerotate (Art. 1, Art. 2, ...) sau secțiuni „Obiectul contractului", „Durata", „Prețul"',
      'Termen/durată + valoare/preț precizate explicit',
      'Semnături + ștampile ale părților la final',
      'NEGATIV: dacă singura mențiune „Contract / convenție Nr X" apare doar ca număr administrativ în antet (lângă „CAS", „CNAS", denumire furnizor de servicii medicale), iar documentul are conținut medical (diagnostic, recomandări, scrisoare către alt medic), NU este contract — verifică tipurile medicale (scrisoare_medicala, bilet_externare, fisa_consultatie).',
    ],
  },
  card: {
    label: DOCUMENT_TYPE_LABELS.card,
    aliases: ['card bancar', 'card de credit', 'card debit'],
    description: 'Card bancar (debit, credit, prepaid).',
    distinguishingMarks: ['16 cifre vizibile', 'Logo Visa/Mastercard', 'Data expirării MM/AA'],
  },
  card_sanatate: {
    label: DOCUMENT_TYPE_LABELS.card_sanatate,
    aliases: [
      'card de sănătate',
      'card sănătate',
      'card sanatate',
      'CNAS',
      'card asigurat',
      'card european de sănătate',
      'CEASS',
    ],
    description:
      'Card de sănătate emis de CNAS (Casa Națională de Asigurări de Sănătate) sau cardul european (CEASS).',
    distinguishingMarks: [
      'Sigla CNAS / „Casa Națională de Asigurări de Sănătate"',
      'CNP-ul asiguratului',
      'Dată valabilitate (poate să apară sau nu)',
    ],
  },
  certificat_nastere: {
    label: DOCUMENT_TYPE_LABELS.certificat_nastere,
    aliases: [
      'certificat de naștere',
      'certificat nastere',
      'extras nastere',
      'extras de naștere',
      'consiliul popular',
      'comitetul executiv',
      'republica socialistă românia',
      'seria N.C.',
      'starea civilă',
    ],
    description:
      'Certificat de naștere emis de Starea Civilă (Consiliul Local / Direcția de Evidență a Persoanelor) — orice variantă, INCLUSIV cele vechi din era comunistă cu antet „REPUBLICA SOCIALISTĂ ROMÂNIA" și „CONSILIUL POPULAR / COMITETUL EXECUTIV". NU are termen de expirare — valabil permanent. Decisiv: emis de stat (NU de biserică — vezi certificat_botez), are CNP-ul și data nașterii a unei persoane.',
    distinguishingMarks: [
      'Titlul mare „CERTIFICAT DE NAȘTERE" (centrat, font mare)',
      'Antet de stat: „ROMÂNIA" / „REPUBLICA SOCIALISTĂ ROMÂNIA" / „Consiliul Popular" / „Direcția de Evidență a Persoanelor"',
      'Câmp „CODUL NUMERIC PERSONAL" sau „CNP" cu 13 cifre (sau 11 pe variantele vechi pre-1979)',
      'Secțiune „PĂRINȚII" cu nume tată și mamă',
      'Câmp „Data nașterii" și „Locul nașterii copilului"',
      'Câmp „Seria" + „nr." pe spate sau la final',
    ],
  },
  certificat_casatorie: {
    label: DOCUMENT_TYPE_LABELS.certificat_casatorie,
    aliases: [
      'certificat de căsătorie',
      'certificat casatorie',
      'act căsătorie',
      'extras căsătorie',
    ],
    description:
      'Certificat de căsătorie emis de starea civilă. NU are termen de expirare — valabil permanent.',
    distinguishingMarks: [
      'Cuvântul „CĂSĂTORIE" / „CERTIFICAT DE CĂSĂTORIE"',
      'Numele soților',
      'Data și locul căsătoriei',
    ],
  },
  certificat_botez: {
    label: DOCUMENT_TYPE_LABELS.certificat_botez,
    aliases: [
      'certificat de botez',
      'certificat botez',
      'act botez',
      'taină botez',
      'sfânta taină a botezului',
      'parohia',
    ],
    description:
      'Certificat eliberat de o biserică (PAROHIA/ARHIEPISCOPIA ortodoxă/catolică/etc.) ce atestă săvârșirea Tainei Botezului. Antet TIPĂRIT „CERTIFICAT DE BOTEZ" în titlul mare, plus emiterea unei parohii (semn-cheie). ATENȚIE: certificatul de botez REFERĂ numărul certificatului de naștere („Certificatul de Nastere nr. ...") — acea mențiune NU îl face certificat de naștere. Decisive: emisă de biserică, NU de Starea Civilă. NU expiră.',
    distinguishingMarks: [
      'Titlul mare „CERTIFICAT DE BOTEZ" (de obicei centrat)',
      'Antet „PAROHIA BISERICII" / „ARHIEPISCOPIA" / „MITROPOLIA" / parohie ortodoxă/catolică',
      'Mențiunea „Sfânta Taină a Botezului"',
      'Numele preotului paroh + semnătură (pe stânga jos sau dreapta)',
      'Numele nașilor (după „asistând ca naș")',
      'Numele primit la botez (după „primind din botez numele")',
    ],
  },
  garantie: {
    label: DOCUMENT_TYPE_LABELS.garantie,
    aliases: ['certificat de garanție', 'garanție produs', 'bon de garanție'],
    description: 'Certificat de garanție pentru un produs (electrocasnice, IT, mobilă etc.).',
  },
  abonament: {
    label: DOCUMENT_TYPE_LABELS.abonament,
    aliases: ['abonament', 'subscription', 'Netflix', 'Spotify', 'sală fitness'],
    description: 'Abonament la un serviciu (streaming, telecom, sală, salubritate etc.).',
  },
  bon_cumparaturi: {
    label: DOCUMENT_TYPE_LABELS.bon_cumparaturi,
    aliases: ['bon fiscal', 'bon de cumpărături', 'chitanță magazin'],
    description: 'Bon fiscal de la un magazin sau hypermarket.',
  },
  bon_parcare: {
    label: DOCUMENT_TYPE_LABELS.bon_parcare,
    aliases: ['bon parcare', 'ticket parcare', 'taxă parcare'],
    description: 'Bon sau ticket de parcare cu plată.',
  },
  stingator_incendiu: {
    label: DOCUMENT_TYPE_LABELS.stingator_incendiu,
    aliases: ['stingător', 'extinctor', 'verificare stingător'],
    description: 'Document de verificare/încărcare stingător de incendiu.',
  },
  vaccin_animal: {
    label: DOCUMENT_TYPE_LABELS.vaccin_animal,
    aliases: ['vaccin animal', 'carnet vaccinări', 'pașaport animal'],
    description: 'Vaccin sau carnet de vaccinări pentru animal de companie.',
  },
  deparazitare: {
    label: DOCUMENT_TYPE_LABELS.deparazitare,
    aliases: ['deparazitare', 'antiparazitar', 'tratament purici'],
    description: 'Tratament deparazitar pentru animal de companie.',
  },
  vizita_vet: {
    label: DOCUMENT_TYPE_LABELS.vizita_vet,
    aliases: ['vizită veterinar', 'fișă veterinară', 'consult animal'],
    description: 'Documentație vizită la veterinar.',
  },
  bilet: {
    label: DOCUMENT_TYPE_LABELS.bilet,
    aliases: ['bilet', 'ticket avion', 'bilet tren', 'bilet eveniment', 'boarding pass'],
    description: 'Bilet de transport sau eveniment.',
  },
  certificat_inregistrare: {
    label: DOCUMENT_TYPE_LABELS.certificat_inregistrare,
    aliases: ['certificat înregistrare', 'CUI', 'ONRC certificat'],
    description: 'Certificat de înregistrare al unei firme la ONRC.',
  },
  autorizatie_activitate: {
    label: DOCUMENT_TYPE_LABELS.autorizatie_activitate,
    aliases: ['autorizație activitate', 'autorizație funcționare'],
    description: 'Autorizație de funcționare a unei activități comerciale.',
  },
  act_constitutiv: {
    label: DOCUMENT_TYPE_LABELS.act_constitutiv,
    aliases: ['act constitutiv', 'statut societate'],
    description: 'Act constitutiv al unei societăți comerciale.',
  },
  certificat_tva: {
    label: DOCUMENT_TYPE_LABELS.certificat_tva,
    aliases: ['certificat TVA', 'plătitor de TVA', 'cod TVA'],
    description: 'Certificat de înregistrare în scop de TVA.',
  },
  asigurare_profesionala: {
    label: DOCUMENT_TYPE_LABELS.asigurare_profesionala,
    aliases: [
      'asigurare profesională',
      'malpraxis',
      'răspundere profesională',
      'asigurare răspundere civilă profesională',
    ],
    description:
      'Asigurare de răspundere civilă profesională (medici, avocați, contabili, arhitecți etc.).',
    distinguishingMarks: [
      'Mențiunea „răspundere civilă profesională"',
      'Profesia / colegiul profesional al asiguratului',
    ],
  },
  asigurare_personala: {
    label: DOCUMENT_TYPE_LABELS.asigurare_personala,
    aliases: [
      'asigurare de viață',
      'poliță de viață',
      'asigurare deces',
      'asigurare protecție',
      'asigurare sănătate',
      'asigurare medicală privată',
      'abonament medical privat',
      'asigurare călătorie',
      'asigurare voiaj',
      'asigurare turism',
      'travel insurance',
      'life insurance',
      'health insurance',
    ],
    description:
      'Asigurare personală a unei persoane fizice: viață (deces/invaliditate/boli grave), sănătate privată sau călătorie. Discriminator în metadata.tip_asigurare.',
    distinguishingMarks: [
      'Asiguratul = persoană fizică (nu vehicul, nu locuință)',
      'Pentru viață: beneficiar nominalizat + tip eveniment',
      'Pentru sănătate: pachet servicii medicale + plafon anual',
      'Pentru călătorie: destinație + perioadă voiaj scurtă (zile)',
    ],
  },
  diploma: {
    label: DOCUMENT_TYPE_LABELS.diploma,
    aliases: ['diplomă', 'diplomă licență', 'diplomă bacalaureat'],
    description: 'Diplomă de studii (bacalaureat, licență, master, doctorat).',
  },
  foaie_matricola: {
    label: DOCUMENT_TYPE_LABELS.foaie_matricola,
    aliases: ['foaie matricolă', 'situație școlară'],
    description: 'Foaie matricolă cu situația școlară.',
  },
  certificat_absolvire: {
    label: DOCUMENT_TYPE_LABELS.certificat_absolvire,
    aliases: ['certificat absolvire', 'adeverință absolvire'],
    description: 'Certificat de absolvire a unui program de studii.',
  },
  certificat_curs: {
    label: DOCUMENT_TYPE_LABELS.certificat_curs,
    aliases: ['certificat curs', 'diplomă curs', 'training'],
    description: 'Certificat de absolvire a unui curs/training.',
  },
  adeverinta_studii: {
    label: DOCUMENT_TYPE_LABELS.adeverinta_studii,
    aliases: ['adeverință studii', 'adeverință student'],
    description: 'Adeverință de la o instituție de învățământ.',
  },
  // ─── Medical (Art. 9 GDPR) ────────────────────────────────────────────────
  reteta_medicala: {
    label: DOCUMENT_TYPE_LABELS.reteta_medicala,
    aliases: ['rețetă', 'rețetă medicală', 'prescripție', 'prescripție medicală', 'Rp.'],
    description:
      'Rețetă/prescripție medicală emisă de un medic — listă de medicamente cu posologie. Valabilă 30 zile de la emitere în RO.',
    distinguishingMarks: [
      'Antet „REȚETĂ" / „Rp." / „Prescripție medicală"',
      'Listă medicamente cu doză și frecvență',
      'Numele și parafa medicului prescriptor',
      'Numele pacientului + CNP',
    ],
  },
  analize_medicale: {
    label: DOCUMENT_TYPE_LABELS.analize_medicale,
    aliases: [
      'analize',
      'analize medicale',
      'buletin de analiză',
      'rezultat laborator',
      'Synevo',
      'Regina Maria',
      'MedLife',
    ],
    description:
      'Buletin de analiză medicală (sânge, urină, hormonal, lipidic etc.) de la un laborator. Conține valori cu unități și intervale de referință. Snapshot punctual, NU expiră formal.',
    distinguishingMarks: [
      'Tabel cu coloane „Analiză / Valoare / Unitate / Interval de referință"',
      'Antet laborator (Synevo, Regina Maria, MedLife, Bioclinica, etc.)',
      'Nume pacient + CNP + data recoltării',
      'Valori numerice cu unități (mg/dL, mmol/L, U/L, μIU/mL)',
    ],
  },
  scrisoare_medicala: {
    label: DOCUMENT_TYPE_LABELS.scrisoare_medicala,
    aliases: ['scrisoare medicală', 'recomandare medicală', 'aviz medical', 'opinie specialist'],
    description:
      'Scrisoare medicală narativă de la un medic specialist către medicul de familie sau pacient. Conține diagnostic, recomandări, plan terapeutic. NU expiră.',
    distinguishingMarks: [
      'Titlul „SCRISOARE MEDICALĂ" central, ca antet principal al documentului (chiar dacă mai sus apare un număr de contract servicii „Contract/convenție Nr X" către CAS/CNAS — acela e doar referință administrativă)',
      'Antet cabinet medical/spital + numele medicului specialist + specialitatea (Neurologie/Cardiologie/etc.)',
      'Adresare „Către Dr. [Nume]" sau „Stimate(ă) coleg(ă)" la începutul corpului',
      'Text narativ structurat (Diagnostic / Anamneza / Examinări paraclinice / Recomandări / Tratament)',
      'Numele pacientului + data consultației + CNP/cod asigurat',
      'Semnătură + parafă medic la final',
    ],
  },
  bilet_externare: {
    label: DOCUMENT_TYPE_LABELS.bilet_externare,
    aliases: ['bilet de externare', 'externare', 'bilet ieșire spital', 'epicriză'],
    description:
      'Bilet de externare emis la finalul unei internări în spital. Conține diagnostic, evoluție pe parcursul spitalizării, tratament la externare. NU expiră.',
    distinguishingMarks: [
      'Titlul „BILET DE EXTERNARE" sau „EPICRIZĂ" ca antet principal',
      'Antet spital + numele secției',
      'Datele internării și externării',
      'Secțiuni „Diagnostic la internare/externare", „Anamneza", „Evoluție", „Recomandări"',
      'Numărul foii de observație',
    ],
  },
  imagistica: {
    label: DOCUMENT_TYPE_LABELS.imagistica,
    aliases: ['imagistică', 'radiografie', 'RMN', 'CT', 'ecografie', 'mamografie', 'scintigrafie'],
    description:
      'Rezultat imagistic (RX, RMN, CT, ecografie, mamografie, scintigrafie) cu descrierea radiologului. Snapshot punctual, NU expiră.',
    distinguishingMarks: [
      'Cuvinte cheie: „Radiografie", „RMN", „CT", „Ecografie", „Mamografie"',
      'Antet centru de imagistică',
      'Secțiunea „Descriere / Concluzie" semnată de medicul radiolog',
      'Identificator examen + numele pacientului',
    ],
  },
  vaccin_persoana: {
    label: DOCUMENT_TYPE_LABELS.vaccin_persoana,
    aliases: ['vaccin', 'certificat vaccinare', 'adeverință vaccinare', 'carnet vaccinări'],
    description:
      'Certificat sau adeverință de vaccinare pentru o persoană. Conține tipul vaccinului, lotul, data administrării. Atenție: anumite vaccinuri au validitate (febră galbenă 10 ani, gripă sezonier) — câmpul expiry poate marca data următoarei doze.',
    distinguishingMarks: [
      'Cuvinte „VACCIN" / „VACCINARE" / „CERTIFICAT VACCINARE"',
      'Tipul vaccinului (BCG, DTPa, ROR, HPV, gripă, COVID-19 etc.)',
      'Numărul lotului (Lot/Batch)',
      'Data administrării + numele cabinetului/centrului',
    ],
  },
  fisa_consultatie: {
    label: DOCUMENT_TYPE_LABELS.fisa_consultatie,
    aliases: [
      'fișă consultație',
      'fișă de consultație',
      'fisa de consultatie',
      'fisa consultatie',
      'consultație medicală',
      'consult medical',
      'raport consultație',
    ],
    description:
      'Fișă emisă de medic la finalul unei consultații în ambulator/cabinet. Conține datele pacientului, anamneza, examenul clinic, diagnosticul și recomandările. Diferită de scrisoarea medicală (acolo medicul scrie altui medic) și de biletul de externare (acolo pacientul iese din spital). Snapshot punctual, NU expiră.',
    distinguishingMarks: [
      'Antet clinică/spital + cuvântul „FIȘĂ DE CONSULTAȚIE" / „FIȘA DE CONSULTAȚIE"',
      'Tabel cu date pacient (Nume, Prenume, CNP, Adresa, Cod pacient)',
      'Secțiuni: „Antecedente", „Examen clinic", „Diagnostic", „Recomandări"',
      'Numele și parafa medicului consultant + data consultației',
      'NU conține „epicriză" (specific bilet externare) sau „prescriu" (specific rețetă)',
    ],
  },
  bilet_trimitere: {
    label: DOCUMENT_TYPE_LABELS.bilet_trimitere,
    aliases: [
      'bilet de trimitere',
      'bilet trimitere',
      'trimitere medicală',
      'trimitere specialist',
      'trimitere investigații',
      'trimitere paraclinic',
      'referral medical',
    ],
    description:
      'Bilet de trimitere CNAS emis de medicul de familie (sau alt medic) pentru consultație la specialist sau pentru investigații paraclinice (analize, RX, RMN, CT, ecografie etc.). Document de regim special cu serie+număr și bar code. EXPIRĂ în 30 zile pentru afecțiuni acute/subacute și 90 zile pentru afecțiuni cronice — citește câmpul „Tip afecțiune" / „Acut / Cronic" și calculează expiry_date = data_emiterii + 30 sau 90 zile.',
    distinguishingMarks: [
      'Antet „BILET DE TRIMITERE" + tip („pentru consultație specialitate" / „pentru investigații paraclinice")',
      'Serie + număr (regim special, ex „BT 1234567")',
      'Bar code corespunzător seriei/numărului',
      'Câmp „Cod diagnostic" cu format ICD-10 / CIM-10 (ex „I10", „M54.5")',
      'Câmp „Specialitate" sau „Tip investigație" (ex „Cardiologie", „Hemoleucogramă completă")',
      'Casetă „Tip afecțiune" sau „Acut / Subacut / Cronic" — determină valabilitatea (30 vs 90 zile)',
      'Casa de asigurări de sănătate + nr. contract furnizor CNAS',
      'NU confunda cu „bilet de externare" (acolo apare „epicriză", interval internare, secție)',
    ],
  },
};

export function getRegistryEntry(type: DocumentType): AiTypeEntry {
  const entry = DOC_TYPE_AI_REGISTRY[type];
  if (entry) return entry;
  return {
    label: DOCUMENT_TYPE_LABELS[type] ?? type,
    aliases: [type],
    description: 'Tip generic, fără semne distinctive specifice.',
  };
}

/**
 * Construiește un catalog markdown-style cu tipurile candidate.
 * Folosit ca parte din prompt-ul de clasificare AI.
 */
export function buildClassifierCatalog(candidates: DocumentType[]): string {
  const lines: string[] = [];
  for (const type of candidates) {
    const entry = DOC_TYPE_AI_REGISTRY[type];
    if (!entry) continue;
    const aliases = entry.aliases.join(', ');
    const marks = entry.distinguishingMarks?.length
      ? ` Semne distinctive: ${entry.distinguishingMarks.join('; ')}.`
      : '';
    lines.push(
      `- "${type}" — ${entry.label}. ${entry.description} Cuvinte cheie: ${aliases}.${marks}`
    );
  }
  return lines.join('\n');
}
