import * as SQLite from 'expo-sqlite';

export function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const db = SQLite.openDatabaseSync('documente.db');

/**
 * Rulează un `ALTER TABLE` de migrare idempotent. „duplicate column name"
 * (coloana există deja după un upgrade anterior) e comportamentul normal și se
 * ignoră tăcut; ORICE alt mesaj (disc plin, DB blocată, sintaxă) e logat cu
 * `console.warn` în loc să fie înghițit tăcut ca înainte — altfel o eroare reală
 * de migrare rămânea invizibilă. Centralizează clasificarea erorii într-un singur
 * loc, în locul a ~40 de `catch {}` goale duplicate.
 *
 * Notă audit/teste: `scripts/alter-table-trycatch-audit.js` recunoaște apelurile
 * `safeAlterTable('ALTER TABLE …')` ca ALTER-uri protejate (try/catch e în
 * interiorul helper-ului), iar `__tests__/helpers/testDbSetup.ts` le extrage ca să
 * aplice migrările pe DB-ul de test. Dacă redenumești helper-ul, actualizează
 * ambele.
 */
function safeAlterTable(sql: string): void {
  try {
    db.execSync(sql);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/duplicate column name/i.test(msg)) {
      console.warn('[db.migrate] migrare coloană eșuată:', msg, '—', sql);
    }
  }
}

db.execSync(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS document_pages (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    page_order INTEGER NOT NULL DEFAULT 0,
    file_path TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS persons (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS properties (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS service_providers (
    id TEXT PRIMARY KEY,
    property_id TEXT NOT NULL,
    type TEXT NOT NULL,
    provider_name TEXT,
    customer_code TEXT,
    consumption_point_code TEXT,
    support_phone TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_providers_property ON service_providers(property_id);

  CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    last4 TEXT NOT NULL,
    expiry TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    issue_date TEXT,
    expiry_date TEXT,
    note TEXT,
    file_path TEXT,
    person_id TEXT,
    property_id TEXT,
    vehicle_id TEXT,
    card_id TEXT,
    animal_id TEXT,
    custom_type_id TEXT,
    metadata TEXT,
    auto_delete TEXT,
    calendar_event_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS animals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    species TEXT NOT NULL DEFAULT 'câine',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS custom_document_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fuel_records (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL,
    date TEXT NOT NULL,
    liters REAL,
    km_total INTEGER,
    price REAL,
    created_at TEXT NOT NULL
  );

  DROP TABLE IF EXISTS vehicle_fuel_settings;

  CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cui TEXT,
    reg_com TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS document_entities (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_doc_entities_doc ON document_entities(document_id);
  CREATE INDEX IF NOT EXISTS idx_doc_entities_entity ON document_entities(entity_type, entity_id);

  CREATE TABLE IF NOT EXISTS chat_threads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vehicle_maintenance_tasks (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL,
    name TEXT NOT NULL,
    preset_key TEXT,
    trigger_km INTEGER,
    trigger_months INTEGER,
    last_done_km INTEGER,
    last_done_date TEXT,
    note TEXT,
    calendar_event_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cloud_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_manifest_hash TEXT,
    last_manifest_uploaded_at INTEGER,
    last_snapshot_at INTEGER,
    device_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pending_uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_path TEXT NOT NULL UNIQUE,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );

  -- Grace period pentru fișiere șterse din app: ștergerea efectivă din iCloud se
  -- amână până când N snapshot-uri ulterioare au fost luate, ca să poți restaura
  -- documentele dintr-un snapshot anterior. Vezi cloudSync.dequeueFileDelete +
  -- maybeSnapshot.
  CREATE TABLE IF NOT EXISTS cloud_pending_deletes (
    file_path TEXT PRIMARY KEY,
    queued_at INTEGER NOT NULL,
    snapshots_remaining INTEGER NOT NULL
  );

  -- Partajare entități între conturi (CloudKit). Ambele tabele sunt LOCAL-ONLY
  -- (stare de sync device-specific) → excluse din backup (scripts/backup-audit.js
  -- EXCLUDED_TABLES). Vezi docs/superpowers/specs/2026-07-22-cloudkit-entity-sharing.md.
  --
  -- Registru al entităților partajate (owner) sau primite (participant).
  CREATE TABLE IF NOT EXISTS shared_entities (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    zone_name TEXT NOT NULL,
    role TEXT NOT NULL,            -- 'owner' | 'participant'
    share_url TEXT,
    owner_name TEXT,              -- CloudKit owner name (zone participant)
    created_at TEXT NOT NULL,
    revoked_at TEXT
  );

  -- Mapare rând local ↔ CKRecord (bookkeeping sync + LWW pe change_tag).
  CREATE TABLE IF NOT EXISTS cloud_records (
    id TEXT PRIMARY KEY,
    zone_name TEXT NOT NULL,
    record_name TEXT NOT NULL,   -- CKRecord.recordID.recordName (de regulă = local_id)
    record_type TEXT NOT NULL,   -- numele tabelului sau 'document'
    local_table TEXT NOT NULL,
    local_id TEXT NOT NULL,
    change_tag TEXT,             -- recordChangeTag pentru last-write-wins
    synced_at TEXT
  );

  -- Coadă de push CloudKit (offline-resilient, model pending_uploads). Un rând
  -- per (zonă, record) de urcat/șters; procesat la sync + după mutație când online.
  -- LOCAL-ONLY (exclus din backup). op: 'upsert' | 'delete'. scope: 'private' (owner)
  -- | 'shared' (participant).
  CREATE TABLE IF NOT EXISTS pending_share_pushes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    zone_name TEXT NOT NULL,
    record_name TEXT NOT NULL,
    op TEXT NOT NULL,
    scope TEXT NOT NULL,
    owner_name TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_docs_expiry ON documents(expiry_date);
  CREATE INDEX IF NOT EXISTS idx_docs_person ON documents(person_id);
  CREATE INDEX IF NOT EXISTS idx_docs_vehicle ON documents(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_docs_property ON documents(property_id);
  CREATE INDEX IF NOT EXISTS idx_pages_doc ON document_pages(document_id);
  CREATE INDEX IF NOT EXISTS idx_fuel_vehicle ON fuel_records(vehicle_id, date DESC);
  CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_chat_threads_updated ON chat_threads(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON vehicle_maintenance_tasks(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_pending_uploads_attempts ON pending_uploads(attempt_count);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_shared_entities_zone ON shared_entities(zone_name);
  CREATE INDEX IF NOT EXISTS idx_shared_entities_entity ON shared_entities(entity_type, entity_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_records_uniq ON cloud_records(zone_name, record_name);
  CREATE INDEX IF NOT EXISTS idx_cloud_records_local ON cloud_records(local_table, local_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_share_pushes_uniq ON pending_share_pushes(zone_name, record_name);
`);

// Schema medical (reintegrare din DosarMedical, v3.5.x → v3.6+).
// 6 tabele + 1 virtual FTS5 + 3 triggeri pentru sincronizarea summary → FTS.
// Toate cu CREATE IF NOT EXISTS — idempotent.
// Datele medicale se stochează plaintext (vezi spec 2026-06-05); protejate de App Lock + sandbox iOS.
try {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS medical_record (
      id TEXT PRIMARY KEY,
      person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      ai_consent_at TEXT,
      ai_consent_version INTEGER DEFAULT 1,
      encryption_key_ref TEXT NOT NULL,
      blood_group TEXT,
      allergies TEXT,
      emergency_contact_name TEXT,
      emergency_contact_phone TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_medrec_person ON medical_record(person_id);

    -- user_corrected: distinguishes AI-extracted observations from manually-edited ones (Timeline UX)
    -- updated_at: hygiene for future cloud sync conflict resolution; both are plaintext metadata, no PII
    CREATE TABLE IF NOT EXISTS medical_observations (
      id TEXT PRIMARY KEY,
      medical_record_id TEXT NOT NULL REFERENCES medical_record(id) ON DELETE CASCADE,
      source_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      value TEXT,
      unit TEXT,
      ref_min TEXT,
      ref_max TEXT,
      observed_at TEXT,
      category TEXT NOT NULL,
      confidence REAL NOT NULL,
      needs_review INTEGER NOT NULL DEFAULT 0,
      user_corrected INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_medobs_record ON medical_observations(medical_record_id);
    CREATE INDEX IF NOT EXISTS idx_medobs_observed_at ON medical_observations(observed_at);
    CREATE INDEX IF NOT EXISTS idx_medobs_category ON medical_observations(category);

    CREATE TABLE IF NOT EXISTS medical_chat_threads (
      id TEXT PRIMARY KEY,
      medical_record_id TEXT NOT NULL REFERENCES medical_record(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS medical_chat_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES medical_chat_threads(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      citations_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_medmsg_thread ON medical_chat_messages(thread_id);

    CREATE TABLE IF NOT EXISTS medical_document_summaries (
      document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      summary TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      model_used TEXT
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS medical_fts USING fts5(
      document_id UNINDEXED,
      medical_record_id UNINDEXED,
      chunk_type,
      chunk_text,
      tokenize = 'unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS medical_fts_summary_ai
    AFTER INSERT ON medical_document_summaries BEGIN
      INSERT INTO medical_fts(document_id, medical_record_id, chunk_type, chunk_text)
      VALUES (new.document_id, '', 'summary', new.summary);
    END;

    CREATE TRIGGER IF NOT EXISTS medical_fts_summary_au
    AFTER UPDATE ON medical_document_summaries BEGIN
      DELETE FROM medical_fts WHERE document_id = old.document_id AND chunk_type = 'summary';
      INSERT INTO medical_fts(document_id, medical_record_id, chunk_type, chunk_text)
      VALUES (new.document_id, '', 'summary', new.summary);
    END;

    CREATE TRIGGER IF NOT EXISTS medical_fts_summary_ad
    AFTER DELETE ON medical_document_summaries BEGIN
      DELETE FROM medical_fts WHERE document_id = old.document_id AND chunk_type = 'summary';
    END;

    CREATE TABLE IF NOT EXISTS medical_shares (
      id TEXT PRIMARY KEY,
      medical_record_id TEXT NOT NULL REFERENCES medical_record(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      doc_count INTEGER NOT NULL,
      obs_count INTEGER NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_medshares_record ON medical_shares(medical_record_id);
    CREATE INDEX IF NOT EXISTS idx_medshares_expires ON medical_shares(expires_at);
  `);
} catch {
  // best-effort — FTS5 indisponibil sau schemă deja existentă nu blochează pornirea
}

// Inițializare cloud_state single-row (idempotent)
try {
  const cloudStateRow = db.getFirstSync<{ id: number }>('SELECT id FROM cloud_state WHERE id = 1');
  if (!cloudStateRow) {
    db.runSync('INSERT INTO cloud_state (id, device_id) VALUES (1, ?)', [generateId()]);
  }
} catch {
  // jest mock pentru expo-sqlite nu implementează getFirstSync
}

// Migrare: adaugă custom_type_id dacă nu există
safeAlterTable('ALTER TABLE documents ADD COLUMN custom_type_id TEXT');

// Migrare: adaugă metadata dacă nu există
safeAlterTable('ALTER TABLE documents ADD COLUMN metadata TEXT');

// Migrare: adaugă animal_id dacă nu există
safeAlterTable('ALTER TABLE documents ADD COLUMN animal_id TEXT');

// Migrare: adaugă auto_delete dacă nu există
safeAlterTable('ALTER TABLE documents ADD COLUMN auto_delete TEXT');

// Index pe animal_id — creat după migrare pentru a garanta că există coloana
try {
  db.execSync('CREATE INDEX IF NOT EXISTS idx_docs_animal ON documents(animal_id)');
} catch {
  // indexul există deja sau coloana lipsă (fallback safe)
}

// Migrare: adaugă company_id dacă nu există
safeAlterTable('ALTER TABLE documents ADD COLUMN company_id TEXT');

// Index pe company_id
try {
  db.execSync('CREATE INDEX IF NOT EXISTS idx_docs_company ON documents(company_id)');
} catch {
  // indexul există deja
}

// Migrare: adaugă ocr_text dacă nu există
safeAlterTable('ALTER TABLE documents ADD COLUMN ocr_text TEXT');

// Migrare: deduplicare document_entities + UNIQUE index (previne duplicate la restart)
try {
  db.execSync(`
    DELETE FROM document_entities
    WHERE id NOT IN (
      SELECT MIN(id) FROM document_entities
      GROUP BY document_id, entity_type, entity_id
    )
  `);
  db.execSync(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_entities_unique
    ON document_entities(document_id, entity_type, entity_id)
  `);
} catch {
  // Index poate exista deja
}

// Migrare: populează document_entities din coloanele legacy (o singură dată)
// Cu UNIQUE index activ, INSERT OR IGNORE sare peste combinații existente
try {
  db.execSync(`
    INSERT OR IGNORE INTO document_entities (id, document_id, entity_type, entity_id)
    SELECT lower(hex(randomblob(16))), id, 'person', person_id
    FROM documents WHERE person_id IS NOT NULL
  `);
  db.execSync(`
    INSERT OR IGNORE INTO document_entities (id, document_id, entity_type, entity_id)
    SELECT lower(hex(randomblob(16))), id, 'vehicle', vehicle_id
    FROM documents WHERE vehicle_id IS NOT NULL
  `);
  db.execSync(`
    INSERT OR IGNORE INTO document_entities (id, document_id, entity_type, entity_id)
    SELECT lower(hex(randomblob(16))), id, 'property', property_id
    FROM documents WHERE property_id IS NOT NULL
  `);
  db.execSync(`
    INSERT OR IGNORE INTO document_entities (id, document_id, entity_type, entity_id)
    SELECT lower(hex(randomblob(16))), id, 'card', card_id
    FROM documents WHERE card_id IS NOT NULL
  `);
  db.execSync(`
    INSERT OR IGNORE INTO document_entities (id, document_id, entity_type, entity_id)
    SELECT lower(hex(randomblob(16))), id, 'animal', animal_id
    FROM documents WHERE animal_id IS NOT NULL
  `);
  db.execSync(`
    INSERT OR IGNORE INTO document_entities (id, document_id, entity_type, entity_id)
    SELECT lower(hex(randomblob(16))), id, 'company', company_id
    FROM documents WHERE company_id IS NOT NULL
  `);
} catch {
  // Migrare deja aplicată sau eroare neesențială
}

// Migrare: cleanup legături orfan în document_entities.
// `document_entities.entity_id` e doar TEXT fără FK CASCADE, deci când o
// entitate e ștearsă (înainte de fix-ul pe delete*() din entities.ts), legătura
// rămâne și apare în UI ca UUID nerezolvabil. Această migrare rulează la
// fiecare pornire — sigur (idempotentă) și ieftină.
try {
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'person' AND entity_id NOT IN (SELECT id FROM persons)
  `);
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'vehicle' AND entity_id NOT IN (SELECT id FROM vehicles)
  `);
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'property' AND entity_id NOT IN (SELECT id FROM properties)
  `);
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'card' AND entity_id NOT IN (SELECT id FROM cards)
  `);
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'animal' AND entity_id NOT IN (SELECT id FROM animals)
  `);
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'company' AND entity_id NOT IN (SELECT id FROM companies)
  `);
  db.execSync(`
    DELETE FROM document_entities
    WHERE entity_type = 'medical_record' AND entity_id NOT IN (SELECT id FROM medical_record)
  `);
} catch {
  // Cleanup safe; eroare doar dacă o tabelă lipsește (nu se aplică).
}

// Migrare: adaugă phone, email la persons dacă nu există
safeAlterTable('ALTER TABLE persons ADD COLUMN phone TEXT');
safeAlterTable('ALTER TABLE persons ADD COLUMN email TEXT');
// Migrare: adaugă date_of_birth la persons (folosit pentru calcul vârstă
// în detaliul dosar medical + viitoare reminders specifice vârstei).
safeAlterTable('ALTER TABLE persons ADD COLUMN date_of_birth TEXT');

// Migrare: adaugă file_hash la documents pentru detecție duplicate
safeAlterTable('ALTER TABLE documents ADD COLUMN file_hash TEXT');
try {
  db.execSync('CREATE INDEX IF NOT EXISTS idx_docs_file_hash ON documents(file_hash)');
} catch {
  // indexul există deja
}

// Notă privată — NU se trimite niciodată la AI. Vezi .claude/rules/ai-privacy.md
safeAlterTable('ALTER TABLE documents ADD COLUMN private_notes TEXT');

// Migrare: adaugă photo_uri la vehicles
safeAlterTable('ALTER TABLE vehicles ADD COLUMN photo_uri TEXT');

// Migrare: path-urile vechi absolute (file:// sau /var/...) conțin UUID-ul containerului iOS,
// care se invalidează la reinstalări native. Convertim la path relativ față de documentDirectory.
try {
  const rows =
    db.getAllSync<{ id: string; photo_uri: string }>(
      "SELECT id, photo_uri FROM vehicles WHERE photo_uri IS NOT NULL AND (substr(photo_uri, 1, 7) = 'file://' OR substr(photo_uri, 1, 1) = '/')"
    ) ?? [];
  for (const r of rows) {
    const match = r.photo_uri.match(/\/Documents\/(.+)$/);
    if (match) {
      db.runSync('UPDATE vehicles SET photo_uri = ? WHERE id = ?', [match[1], r.id]);
    } else {
      db.runSync('UPDATE vehicles SET photo_uri = NULL WHERE id = ?', [r.id]);
    }
  }
} catch {
  // best-effort; dacă migrarea eșuează, app-ul continuă — path-urile vechi vor face render silent fail
}

// Migrare: adaugă plate_number la vehicles
safeAlterTable('ALTER TABLE vehicles ADD COLUMN plate_number TEXT');

// Backfill: pozele vehiculelor existente nu au fost niciodată enqueue-uite în
// `pending_uploads` (bug istoric — enqueueFileUpload era apelat doar pentru
// documente). Marcăm tot ce există local ca pending pentru ca processQueue să
// le urce la următoarea sincronizare cloud. INSERT OR IGNORE păstrează rândurile
// existente (UNIQUE pe file_path) — nu resetează attempt_count pentru cele deja
// procesate. Idempotent: re-rularea migrării n-are efect dacă rândurile există.
try {
  db.execSync(`
    INSERT OR IGNORE INTO pending_uploads (file_path, attempt_count, created_at)
    SELECT photo_uri, 0, CAST(strftime('%s','now') AS INTEGER) * 1000
    FROM vehicles
    WHERE photo_uri IS NOT NULL AND photo_uri != ''
  `);
} catch {
  // best-effort — coloanele lipsă fac SELECT-ul să eșueze, sărim
}

// Backfill: fișierele documentelor existente (și ale paginilor lor) nu au fost
// enqueue-uite la creare dacă cloud backup era dezactivat la momentul respectiv.
// Pe restore cross-device, `Dosar/files/` lipsește binarul → DB are file_path,
// disk-ul nu — vizualizarea PDF/JPG eșuează cu NSURLErrorDomain -1100.
// Idempotent (UNIQUE pe file_path); re-rularea pentru fișiere deja urcate
// repune-l rândul în coadă, fiind reprocesat (writeFile suprascrie remote-ul).
try {
  db.execSync(`
    INSERT OR IGNORE INTO pending_uploads (file_path, attempt_count, created_at)
    SELECT file_path, 0, CAST(strftime('%s','now') AS INTEGER) * 1000
    FROM documents
    WHERE file_path IS NOT NULL AND file_path != ''
  `);
} catch {
  // best-effort
}
try {
  db.execSync(`
    INSERT OR IGNORE INTO pending_uploads (file_path, attempt_count, created_at)
    SELECT file_path, 0, CAST(strftime('%s','now') AS INTEGER) * 1000
    FROM document_pages
    WHERE file_path IS NOT NULL AND file_path != ''
  `);
} catch {
  // best-effort
}

// Cleanup: rânduri blocate de bug-ul cloudStorage cu URI `file://` trimis nativ.
// Înainte de fix, `cs.uploadFile`/`downloadFile` primea URI cu schemă, iar Swift
// `URL(fileURLWithPath:)` îl interpreta ca POSIX path → `fileNotFound`.
// Mesajul stocat în `last_error` e de forma `File not found at path: file:/…`.
// Resetăm rândurile ca processQueue să le reîncerce cu codul corect. Idempotent.
try {
  db.execSync(`
    UPDATE pending_uploads
    SET attempt_count = 0, last_error = NULL
    WHERE uploaded_at IS NULL
      AND last_error LIKE 'File not found at path: file:%'
  `);
} catch {
  // best-effort
}

// Migrare: adaugă fuel_type la vehicles
safeAlterTable("ALTER TABLE vehicles ADD COLUMN fuel_type TEXT DEFAULT 'diesel'");

// Migrare: adaugă calendar_event_id la vehicle_maintenance_tasks
safeAlterTable('ALTER TABLE vehicle_maintenance_tasks ADD COLUMN calendar_event_id TEXT');

// Migrare: adaugă is_full la fuel_records (default 1 = plin complet — datele existente rămân tratate ca pline)
safeAlterTable('ALTER TABLE fuel_records ADD COLUMN is_full INTEGER NOT NULL DEFAULT 1');

// Migrare: adaugă station la fuel_records (text liber: brand + adresă, ex. "OMV Cluj-Napoca, Calea Turzii")
safeAlterTable('ALTER TABLE fuel_records ADD COLUMN station TEXT');

// Profil de urgență al dosarului medical (medicamente, afecțiuni, implanturi, medic etc.).
// Toate TEXT nullable, completate manual de user.
safeAlterTable('ALTER TABLE medical_record ADD COLUMN current_medications TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN chronic_conditions TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN medical_devices TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN pregnancy_status TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN height_cm TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN weight_kg TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN family_doctor_name TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN family_doctor_phone TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN health_insurance TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN organ_donor TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN tetanus_vaccine_date TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN medical_directives TEXT');
safeAlterTable('ALTER TABLE medical_record ADD COLUMN emergency_notes TEXT');

// Index pentru filtrări/agregări după benzinărie (LIKE / substring)
try {
  db.execSync('CREATE INDEX IF NOT EXISTS idx_fuel_records_station ON fuel_records(station)');
} catch {
  // indexul există deja
}

// Index pentru algoritm full-to-full
try {
  db.execSync(
    'CREATE INDEX IF NOT EXISTS idx_fuel_records_vehicle_full ON fuel_records(vehicle_id, is_full)'
  );
} catch {
  // indexul există deja
}

// Entity ordering: poziție globală reorderabilă manual peste toate tipurile de entitate.
// sort_order e REAL ca să permită inserări între elemente fără renumerotare completă.
try {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS entity_order (
      entity_type TEXT NOT NULL,
      entity_id   TEXT NOT NULL,
      sort_order  REAL NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_entity_order_sort ON entity_order(sort_order);
  `);
} catch {
  // tabela/indexul există deja
}

// Migrare: populează entity_order pentru entitățile existente.
// Ordinea inițială = ordinea anterioară a app-ului (persoane, proprietăți, vehicule,
// carduri, animale, firme), fiecare tip sortat după created_at DESC (cele mai noi primele).
// INSERT OR IGNORE sare peste rândurile deja populate dacă migrarea rulează din nou.
try {
  db.execSync(`
    INSERT OR IGNORE INTO entity_order (entity_type, entity_id, sort_order)
    SELECT entity_type, entity_id,
           (ROW_NUMBER() OVER (ORDER BY type_rank, created_at DESC)) * 1000.0 AS sort_order
    FROM (
      SELECT 1 AS type_rank, 'person'   AS entity_type, id AS entity_id, created_at FROM persons
      UNION ALL
      SELECT 2, 'property', id, created_at FROM properties
      UNION ALL
      SELECT 3, 'vehicle',  id, created_at FROM vehicles
      UNION ALL
      SELECT 4, 'card',     id, created_at FROM cards
      UNION ALL
      SELECT 5, 'animal',   id, created_at FROM animals
      UNION ALL
      SELECT 6, 'company',  id, created_at FROM companies
    )
  `);
} catch {
  // Migrare deja aplicată sau ROW_NUMBER indisponibil pe SQLite vechi — fallback safe: ordonarea se va construi din created_at
}

// ────────────────────────────────────────────────────────────────────────────
// Migrație fuel_records: vehicle_id NULLABLE + adaugă coloane noi (pump_number,
// currency, fuel_type) ȘI elimină coloana legacy `account_id` rămasă din
// versiunea cu hub financiar.
// SQLite nu suportă ALTER COLUMN / DROP COLUMN simplu — verificăm schema cu
// PRAGMA și recreăm tabela când e nevoie.
// ────────────────────────────────────────────────────────────────────────────
try {
  const cols = db.getAllSync<{ name: string; notnull: number }>(
    "PRAGMA table_info('fuel_records')"
  );
  const vehicleCol = cols.find(c => c.name === 'vehicle_id');
  const hasAccountIdLegacy = cols.some(c => c.name === 'account_id');
  const needsRecreate =
    (vehicleCol !== undefined && vehicleCol.notnull === 1) || hasAccountIdLegacy;

  if (needsRecreate) {
    db.execSync(`
      CREATE TABLE fuel_records_v2 (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT,
        date TEXT NOT NULL,
        liters REAL,
        km_total INTEGER,
        price REAL,
        currency TEXT NOT NULL DEFAULT 'RON',
        fuel_type TEXT,
        is_full INTEGER NOT NULL DEFAULT 1,
        station TEXT,
        pump_number TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO fuel_records_v2 (id, vehicle_id, date, liters, km_total, price, currency, fuel_type, is_full, station, pump_number, created_at)
      SELECT id, vehicle_id, date, liters, km_total, price,
             ${cols.some(c => c.name === 'currency') ? "COALESCE(currency, 'RON')" : "'RON'"},
             ${cols.some(c => c.name === 'fuel_type') ? 'fuel_type' : 'NULL'},
             ${cols.some(c => c.name === 'is_full') ? 'COALESCE(is_full, 1)' : '1'},
             ${cols.some(c => c.name === 'station') ? 'station' : 'NULL'},
             ${cols.some(c => c.name === 'pump_number') ? 'pump_number' : 'NULL'},
             created_at
      FROM fuel_records;
      DROP TABLE fuel_records;
      ALTER TABLE fuel_records_v2 RENAME TO fuel_records;
    `);
  } else {
    try {
      db.execSync('ALTER TABLE fuel_records ADD COLUMN pump_number TEXT');
    } catch {
      /* coloana există */
    }
    try {
      db.execSync("ALTER TABLE fuel_records ADD COLUMN currency TEXT NOT NULL DEFAULT 'RON'");
    } catch {
      /* coloana există */
    }
    try {
      db.execSync('ALTER TABLE fuel_records ADD COLUMN fuel_type TEXT');
    } catch {
      /* coloana există */
    }
  }

  db.execSync(`
    CREATE INDEX IF NOT EXISTS idx_fuel_vehicle ON fuel_records(vehicle_id, date DESC);
    CREATE INDEX IF NOT EXISTS idx_fuel_records_station ON fuel_records(station);
    CREATE INDEX IF NOT EXISTS idx_fuel_records_vehicle_full ON fuel_records(vehicle_id, is_full);
  `);
} catch {
  // best-effort: dacă migrarea eșuează, app-ul continuă cu schema existentă
}

// Backstop fuel_records: garantăm explicit toate coloanele așteptate de cod.
// Pe device-uri unde migrarea istorică a eșuat silent (catch înghite eroarea
// fără retry), schema rămânea incompletă și INSERT-urile picau cu „no column".
// PRAGMA citește schema curentă reală; ALTER rulează doar pentru ce lipsește.
try {
  const fuelCols = db.getAllSync<{ name: string }>("PRAGMA table_info('fuel_records')");
  const names = new Set(fuelCols.map(c => c.name));
  if (!names.has('currency')) {
    db.execSync("ALTER TABLE fuel_records ADD COLUMN currency TEXT NOT NULL DEFAULT 'RON'");
  }
  if (!names.has('fuel_type')) {
    db.execSync('ALTER TABLE fuel_records ADD COLUMN fuel_type TEXT');
  }
  if (!names.has('pump_number')) {
    db.execSync('ALTER TABLE fuel_records ADD COLUMN pump_number TEXT');
  }
  if (!names.has('is_full')) {
    db.execSync('ALTER TABLE fuel_records ADD COLUMN is_full INTEGER NOT NULL DEFAULT 1');
  }
  if (!names.has('station')) {
    db.execSync('ALTER TABLE fuel_records ADD COLUMN station TEXT');
  }
} catch {
  // best-effort
}

// Migrare: orientation_locked pe document_pages — devine 1 după ce userul rotește
// manual o pagină; OCR-ul respectă apoi orientarea fixată și nu mai încearcă
// auto-rotire (vezi ocrWithAutoRotate în ecranele documentelor).
safeAlterTable(
  'ALTER TABLE document_pages ADD COLUMN orientation_locked INTEGER NOT NULL DEFAULT 0'
);

// Migrare: main_orientation_locked pe documents — analog cu document_pages, dar
// pentru pagina principală (doc.file_path), care nu are rând în document_pages.
safeAlterTable(
  'ALTER TABLE documents ADD COLUMN main_orientation_locked INTEGER NOT NULL DEFAULT 0'
);

// Migrare: adaugă calendar_event_id la documents pentru dedupe reminder calendar
safeAlterTable('ALTER TABLE documents ADD COLUMN calendar_event_id TEXT');

// Migrare: ai_summary (rezumat AI per document medical — spec 2026-05-24)
safeAlterTable('ALTER TABLE documents ADD COLUMN ai_summary TEXT');

// Migrare: ordinea manuală a documentelor în dosarul unei entități (drag & drop).
// NULL = nereordonat → ordinea implicită (data emiterii). Documentele noi rămân NULL și
// apar primele în entitățile deja reordonate.
safeAlterTable('ALTER TABLE document_entities ADD COLUMN sort_order INTEGER');

// Migrare: medical_reminders_prompted_at (timestamp prima decizie reminder — spec 2026-05-24, D10)
safeAlterTable('ALTER TABLE documents ADD COLUMN medical_reminders_prompted_at TEXT');

// Migrare: pending_reminders_json (JSON actionable_items între extracție și prima vizitare — D13)
safeAlterTable('ALTER TABLE documents ADD COLUMN pending_reminders_json TEXT');

// Migrare: pending_uploads.uploaded_at + file_size — păstrăm rândurile după
// upload reușit cu uploaded_at setat, ca reconcile-ul să NU re-uploadeze fișiere
// deja sincronizate. file_size e cache-uit la primul stat, ca să putem afișa
// progres în bytes fără să stat-uim fiecare fișier la fiecare refresh.
safeAlterTable('ALTER TABLE pending_uploads ADD COLUMN uploaded_at INTEGER');
safeAlterTable('ALTER TABLE pending_uploads ADD COLUMN file_size INTEGER');
try {
  db.execSync(
    'CREATE INDEX IF NOT EXISTS idx_pending_uploads_uploaded ON pending_uploads(uploaded_at)'
  );
} catch {
  // indexul există deja
}

// Migrare: pending_uploads.uploaded_remote_path — calea relativă remote (sub
// files/) unde fișierul e stocat curent în iCloud. NULL = neuploadat încă.
// Sursa de adevăr pentru move-on-rename + pentru fileMap-ul manifestului.
safeAlterTable('ALTER TABLE pending_uploads ADD COLUMN uploaded_remote_path TEXT');

// Migrare: cloud_pending_deletes.remote_rel — calea relativă remote exactă de
// șters (sub files/). Permite ștergerea locației VECHI după un move, nu doar a
// basename-ului din file_path.
safeAlterTable('ALTER TABLE cloud_pending_deletes ADD COLUMN remote_rel TEXT');

// Migrare: sharing bidirecțional (spec 2026-07-27). shared_entities.change_token =
// CKServerChangeToken serializat (base64) per zonă, pentru fetch incremental.
// shared_entities.permission = 'read' | 'readwrite' (default 'read' — share-urile
// existente rămân read-only, comportament neschimbat).
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN change_token TEXT');
safeAlterTable("ALTER TABLE shared_entities ADD COLUMN permission TEXT NOT NULL DEFAULT 'read'");

// Migrare: sharing bidirecțional Increment 2 (motor live). Diagnostics per zonă
// (SharingBetaSection/partajare.tsx) + hash pentru CKAsset skip-la-neschimbat +
// tipul rândului dintr-un push în așteptare (ca flushSharePushes să re-derive
// payload-ul la flush time fără o cloud_records preexistentă).
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN last_synced_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN last_sync_error TEXT');
safeAlterTable('ALTER TABLE cloud_records ADD COLUMN file_hash TEXT');
// JSON cu câmpurile documentului la ultima sincronizare. Fără el nu se vede ce s-a schimbat
// pe telefonul ăsta și ce e doar o copie rămasă în urmă (vezi `changedSince`).
safeAlterTable('ALTER TABLE cloud_records ADD COLUMN synced_fields TEXT');
safeAlterTable("ALTER TABLE pending_share_pushes ADD COLUMN kind TEXT NOT NULL DEFAULT 'document'");

// Migrare: nume afișabil al owner-ului unui share primit (din CKUserIdentity),
// SEPARAT de owner_name (care rămâne `CKRecordZone.ID.ownerName` — identificator
// opac CloudKit, necesar pentru construcția zoneID în apelurile native, NU un
// nume). owner_display_name poate rămâne NULL dacă owner-ul nu e descoperibil.
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN owner_display_name TEXT');

// Migrare: titlul share-ului primit (CKShare.SystemFieldKey.title = numele
// entității, setat de owner la partajare). Singura sursă de nume pentru un share
// primit ÎNAINTE de primul pull reușit — fără el, „Partajat cu mine" afișa doar
// eticheta de tip („Vehicul"), niciodată numele entității.
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN share_title TEXT');

// Migrare: ștergerea unei entități partajate „și la ei" (spec 2026-10-15).
// Owner: delete_requested_at = zona se golește, partajarea rămâne deschisă;
// delete_sent_at = ștergerea rădăcinii a ajuns pe server (de aici curg cele 30 de
// zile până la închiderea zonei). Participant: owner_deleted_at = am primit
// ștergerea și am curățat copia; owner_deleted_seen_at = userul a văzut mesajul.
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN delete_requested_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN delete_sent_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN owner_deleted_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN owner_deleted_seen_at TEXT');

// Migrare: confirmări de la participanți (spec 2026-10-15, pasul 2). Owner:
// stop_requested_at = „Revocă" cerut, partajarea rămâne deschisă până confirmă
// toți; stop_sent_at = semnalul a ajuns pe server; closing_participants = JSON cu
// participanții care trebuie să confirme (ștergere sau oprire). Participant:
// owner_stopped_at = owner-ul a oprit partajarea; owner_stopped_seen_at = mesaj văzut.
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN stop_requested_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN stop_sent_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN closing_participants TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN owner_stopped_at TEXT');
safeAlterTable('ALTER TABLE shared_entities ADD COLUMN owner_stopped_seen_at TEXT');

// Migrare: marchează mesajele care sunt de fapt erori afișate în conversație.
// Erorile se persistă ca mesaje `assistant` (ca să nu rămână două mesaje `user`
// consecutive, pe care template-ele stricte le resping), dar NU trebuie trimise
// înapoi modelului: le vede ca pe propriile replici și continuă în registrul lor
// — la o întrebare ulterioară inventa variațiuni pe „serviciul e indisponibil"
// în loc să răspundă. Raportat pe device 2026-09-09.
safeAlterTable('ALTER TABLE chat_messages ADD COLUMN is_error INTEGER NOT NULL DEFAULT 0');

// Backfill unic: erorile salvate ÎNAINTE de migrare au is_error = 0 (default-ul
// coloanei), deci ar continua să fie trimise modelului ca replici proprii —
// exact bug-ul pe care coloana îl repară. Marcăm după prefixele produse de
// `humanizeAiError`; sunt propoziții fixe, generate de noi, nu text de la model.
// Fals-pozitiv posibil doar dacă modelul a început un răspuns cu exact aceeași
// frază — caz în care efectul e că mesajul nu mai intră în context. Inofensiv.
try {
  db.runSync(
    `UPDATE chat_messages SET is_error = 1
     WHERE role = 'assistant' AND is_error = 0 AND (
       content LIKE 'Serviciul AI e temporar indisponibil.%' OR
       content LIKE 'Serviciul AI inclus e ocupat acum%' OR
       content LIKE 'Cheie API invalidă sau expirată.%' OR
       content LIKE 'Contul de la providerul AI nu mai are credit.%' OR
       content LIKE 'Providerul AI a refuzat cererea%' OR
       content LIKE 'Ai atins limita de%' OR
       content LIKE 'Fără conexiune la internet.%' OR
       content LIKE 'Dosar AI nu este disponibil%' OR
       content LIKE 'Întrebarea depășește cât poate ține minte%' OR
       content LIKE 'Fișierul imaginii nu se găsește%'
     )`
  );
} catch {
  // Tabelul poate lipsi la prima pornire — migrarea rulează oricum la următoarea.
}

// Tabelul reminders — sursă unică pentru toate reminderele (documente, medical, expirări).
// document_id: FK cu CASCADE DELETE (reminder dispare la ștergerea documentului sursă).
// origin: 'ai' | 'derived' | 'manual' — pentru filtrare și audit.
// dismissed_at: soft-delete (NULL = activ, TEXT = data dismiss).
try {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      source_type TEXT NOT NULL,
      document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
      person_id TEXT,
      vehicle_id TEXT,
      property_id TEXT,
      animal_id TEXT,
      card_id TEXT,
      label TEXT NOT NULL,
      reminder_date TEXT NOT NULL,
      calendar_event_id TEXT,
      origin TEXT NOT NULL,
      created_at TEXT NOT NULL,
      dismissed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_reminders_date ON reminders(reminder_date);
    CREATE INDEX IF NOT EXISTS idx_reminders_source ON reminders(source_type);
    CREATE INDEX IF NOT EXISTS idx_reminders_document ON reminders(document_id);
  `);
} catch {
  // tabela/indexurile există deja
}

// Migrare one-time (idempotentă, rulează la fiecare pornire): curăță orfanii din
// tabelele legate prin FK rămași din era pre-`PRAGMA foreign_keys = ON`. Înainte
// de activarea FK, ștergerea unei persoane/dosar/document nu declanșa CASCADE, deci
// rămâneau rânduri orfan (dosar medical al unei persoane șterse, observații/
// thread-uri/mesaje/share-uri fără dosar, sumar-uri/remindere fără document). Acele
// orfane REINTRĂ în backup/iCloud prin `SELECT *` din exportBackup/buildManifestPayload
// = retenție de date medicale după ștergere explicită.
//
// Plasată DUPĂ crearea tuturor tabelelor referite (medical_* + reminders + documents).
// Ordinea DELETE-urilor e strict top-down (părinte → copil) ca fiecare pas să prindă
// și orfanii produși de pasul anterior, INDEPENDENT de cascade — rămâne corectă chiar
// dacă PRAGMA FK eșuează pe un device. Cu FK ON, primul DELETE cascadează deja copiii,
// iar pașii următori devin no-op idempotenți.
try {
  // 1. Dosare medicale ale unei persoane inexistente.
  db.execSync('DELETE FROM medical_record WHERE person_id NOT IN (SELECT id FROM persons)');
  // 2. Thread-uri chat fără dosar (inclusiv cele rămase orfane de la pasul 1).
  db.execSync(
    'DELETE FROM medical_chat_threads WHERE medical_record_id NOT IN (SELECT id FROM medical_record)'
  );
  // 3. Mesaje chat fără thread (inclusiv cele rămase orfane de la pasul 2).
  db.execSync(
    'DELETE FROM medical_chat_messages WHERE thread_id NOT IN (SELECT id FROM medical_chat_threads)'
  );
  // 4. Observații fără dosar.
  db.execSync(
    'DELETE FROM medical_observations WHERE medical_record_id NOT IN (SELECT id FROM medical_record)'
  );
  // 5. Share-uri fără dosar.
  db.execSync(
    'DELETE FROM medical_shares WHERE medical_record_id NOT IN (SELECT id FROM medical_record)'
  );
  // 6. Sumar-uri AI ale unui document inexistent.
  db.execSync(
    'DELETE FROM medical_document_summaries WHERE document_id NOT IN (SELECT id FROM documents)'
  );
  // 7. Remindere atașate unui document șters (FK document_id ON DELETE CASCADE).
  db.execSync(
    'DELETE FROM reminders WHERE document_id IS NOT NULL AND document_id NOT IN (SELECT id FROM documents)'
  );
  // 8. Observații cu sursă document dispărută → NULL (semantica FK ON DELETE SET NULL).
  db.execSync(
    'UPDATE medical_observations SET source_document_id = NULL WHERE source_document_id IS NOT NULL AND source_document_id NOT IN (SELECT id FROM documents)'
  );
} catch (e) {
  console.warn('[db.migrate] cleanup orfani medicali eșuat:', e instanceof Error ? e.message : e);
}

// Backfill remindere derivate din documente existente (idempotent)
// Lazy require pentru a evita import circular (reminders.ts importă din db.ts)
(async () => {
  try {
    const { backfillDocumentExpiryReminders } = require('./reminders');
    await backfillDocumentExpiryReminders();
  } catch (e) {
    console.warn(
      '[initDb] backfillDocumentExpiryReminders failed:',
      e instanceof Error ? e.message : e
    );
  }
})();

// Migrare one-time: decriptează datele medicale _enc → coloane TEXT plain și
// șterge cheia master (spec 2026-06-05). Idempotent: skip dacă tabelele sunt deja
// în schema nouă. Lazy require pentru a evita import circular.
(async () => {
  try {
    const { migrateMedicalEncToPlaintext } = require('./medicalKeyMigration');
    await migrateMedicalEncToPlaintext();
  } catch (e) {
    console.warn(
      '[initDb] migrateMedicalEncToPlaintext failed:',
      e instanceof Error ? e.message : e
    );
  }
})();

// Reparare căi de fișiere rupte de o schimbare de container iOS (reinstalare,
// restore, trecere dev build → App Store). Rândurile cu cale absolută din
// containerul vechi sunt rescrise la calea relativă a fișierului real de pe
// disc. Idempotentă și non-distructivă — vezi `services/filePathRepair.ts`.
(async () => {
  try {
    const { repairFilePathsOnStartup } = require('./filePathRepair');
    await repairFilePathsOnStartup();
  } catch (e) {
    console.warn('[initDb] repairFilePaths failed:', e instanceof Error ? e.message : e);
  }
})();
