/** Rândul unei entități primite de la altcineva (partajare iCloud sau pachet trimis ca fișier). */
import type { EntityType } from '@/types';

import { db } from './db';
import { assignNextOrder } from './entityOrder';
import { shareEntityTable } from './shareZones';
import { ENTITY_SYNC_FIELDS, REQUIRED_ENTITY_FIELDS } from './sharing';

/**
 * Upsert NON-DESTRUCTIV pe DOAR coloanele din whitelist (`ENTITY_SYNC_FIELDS`),
 * NICIODATĂ `INSERT OR REPLACE` — coloane locale în afara whitelist-ului
 * (nimic azi pe entități, dar tiparul rămâne valabil dacă apar) supraviețuiesc.
 */
export async function upsertReceivedEntity(
  entityType: EntityType,
  entityId: string,
  fields: Record<string, string>
): Promise<void> {
  const table = shareEntityTable(entityType);
  if (!table) return;
  if (!fields.name) return; // NOT NULL guard — record de sistem/payload incomplet

  const allowed =
    (ENTITY_SYNC_FIELDS as Partial<Record<EntityType, readonly string[]>>)[entityType] ?? [];
  // Absent = expeditorul n-a trimis niciodată câmpul (versiune veche) → rămâne ce e local.
  // Șir gol = l-a golit → NULL, mai puțin pe coloanele obligatorii.
  const cols = allowed.filter(
    c => c in fields && (fields[c] !== '' || !REQUIRED_ENTITY_FIELDS.has(c))
  );
  const setClause =
    cols.length > 0 ? cols.map(c => `${c} = excluded.${c}`).join(', ') : 'name = excluded.name';
  const createdAt = fields.created_at ?? new Date().toISOString();
  const allCols = ['id', ...cols, 'created_at'];

  await db.runAsync(
    `INSERT INTO ${table} (${allCols.join(', ')}) VALUES (${allCols.map(() => '?').join(', ')})
     ON CONFLICT(id) DO UPDATE SET ${setClause}`,
    [entityId, ...cols.map(c => fields[c] || null), createdAt]
  );

  // Ordinea globală din lista Entități: fără un rând în `entity_order`, entitatea
  // primită se duce DUPĂ toate entitățile proprii (vezi sortarea din
  // `app/(tabs)/entitati/index.tsx`) — invizibilă în practică la o listă lungă.
  // `assignNextOrder` o pune în TOP, la fel ca o entitate nou creată local.
  const hasOrder = await db.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM entity_order WHERE entity_type = ? AND entity_id = ?',
    [entityType, entityId]
  );
  if (!hasOrder?.cnt) await assignNextOrder(entityType, entityId);
}
