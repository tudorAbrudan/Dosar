/**
 * O zonă CloudKit în memorie și telefoanele care o folosesc, pentru teste cap-coadă: ce
 * trimite unul se vede la celălalt. Push-ul urmează regulile din
 * `ExpoCloudKitShareModule.swift` (câmpuri golite, `mustExist`, fișier neschimbat,
 * curățarea fișierelor `file_*` nemenționate) și întoarce, ca CloudKit, și ecoul propriu.
 */
import type { FetchedRecord, PushRecord } from '@/services/cloudShareMapping';

interface ServerRecord {
  recordType: string;
  tag: string;
  fields: Record<string, string>;
  files: Map<string, Uint8Array>;
}

interface PushOptions {
  records: PushRecord[];
  deletions: string[];
}

export class FakeZone {
  readonly records = new Map<string, ServerRecord>();
  /** Ultima modificare a fiecărui record, în ordine; tokenul = poziția în timp. */
  private readonly changes = new Map<string, number>();
  private clock = 0;

  constructor(readonly zoneName: string) {}

  /** Modulul nativ, văzut de un telefon cu fișierele lui. */
  nativeFor(role: 'owner' | 'participant', disk: Map<string, Uint8Array>) {
    const myScope = role === 'owner' ? 'private' : 'shared';
    const zoneRef = { zoneName: this.zoneName, ownerName: 'owner' };
    return {
      isAvailable: jest.fn(async () => ({ available: true, accountStatus: 'available' })),
      subscribeDatabase: jest.fn(async () => ({ subscribed: true })),
      listSharedZones: jest.fn(async () => (role === 'participant' ? [zoneRef] : [])),
      fetchShareInfo: jest.fn(async () => ({})),
      fetchShareParticipants: jest.fn(async () => [{ id: 'user-dan', status: 'accepted' }]),
      addRemoteChangeListener: jest.fn(() => ({ remove: jest.fn() })),
      fetchDatabaseChanges: jest.fn(async (o: { scope: string }) => ({
        changedZones: o.scope === myScope ? [zoneRef] : [],
        deletedZones: [],
        newToken: `db-${this.clock}`,
      })),
      pushRecords: jest.fn(async (o: PushOptions) => this.push(o, disk)),
      fetchZoneChanges: jest.fn(async (o: { sinceToken?: string | null }) =>
        this.fetch(Number(o.sinceToken ?? 0), disk)
      ),
    };
  }

  private push({ records, deletions }: PushOptions, disk: Map<string, Uint8Array>) {
    const names = records.map(r => r.recordName);
    if (new Set(names).size !== names.length) throw new Error('același record de două ori');
    const succeeded: Record<string, string> = {};
    const failed: Record<string, string> = {};
    for (const rec of records) {
      const existing = this.records.get(rec.recordName);
      if (!existing && rec.mustExist) {
        failed[rec.recordName] = 'record-missing';
        continue;
      }
      const target = existing ?? {
        recordType: rec.recordType,
        tag: '',
        fields: {},
        files: new Map<string, Uint8Array>(),
      };
      Object.assign(target.fields, rec.fields);
      for (const key of rec.cleared ?? []) if (key in target.fields) target.fields[key] = '';
      for (const f of rec.files ?? []) {
        const bytes = f.path && !f.unchanged ? disk.get(f.path) : undefined;
        if (bytes) target.files.set(f.key, bytes);
      }
      const wanted = new Set((rec.files ?? []).map(f => f.key));
      for (const key of [...target.files.keys()]) {
        if (key.startsWith('file_') && !wanted.has(key)) target.files.delete(key);
      }
      this.records.set(rec.recordName, target);
      target.tag = succeeded[rec.recordName] = `tag-${this.touch(rec.recordName)}`;
    }
    for (const name of deletions) {
      succeeded[name] = 'deleted';
      if (this.records.delete(name)) this.touch(name);
    }
    return { succeeded, failed };
  }

  private touch(name: string): number {
    this.changes.set(name, ++this.clock);
    return this.clock;
  }

  private fetch(since: number, disk: Map<string, Uint8Array>) {
    const records: FetchedRecord[] = [];
    const deletedRecordNames: string[] = [];
    for (const [name, at] of this.changes) {
      if (at <= since) continue;
      const rec = this.records.get(name);
      if (!rec) {
        deletedRecordNames.push(name);
        continue;
      }
      records.push({
        recordName: name,
        recordType: rec.recordType,
        changeTag: rec.tag,
        fields: { ...rec.fields },
        assets: [...rec.files].map(([key, bytes]) => {
          const path = `file:///test/Cache/ckasset_${name}_${key}`;
          disk.set(path, bytes);
          return { key, path };
        }),
      });
    }
    return { records, deletedRecordNames, newToken: String(this.clock) };
  }
}
