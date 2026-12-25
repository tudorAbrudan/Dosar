import { db } from './db';

let last: Promise<unknown> = Promise.resolve();

/**
 * Singura cale prin care se deschide o tranzacție. Aplicația are o singură conexiune, iar
 * `withTransactionAsync` nu e exclusiv: un al doilea `BEGIN` pornit cât rulează primul
 * eșua, iar `ROLLBACK`-ul lui anula munca celuilalt (import de pachet peste un sync de
 * partajare: jumătate din documente rămâneau, tokenul zonei avansa). Aici se așteaptă.
 *
 * Nu o apela din interiorul altei tranzacții: s-ar aștepta la nesfârșit.
 */
export function runInTransaction(task: () => Promise<void>): Promise<void> {
  const run = last.then(() => db.withTransactionAsync(task));
  last = run.catch(() => undefined);
  return run;
}
