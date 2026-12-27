import { useCallback, useEffect, useRef, useState } from 'react';

import { on } from '@/services/events';
import {
  connectDrive,
  disconnectDrive,
  getDriveAccount,
  isDriveCancelled,
} from '@/services/googleDrive/account';

export interface UseGoogleDriveAccount {
  /** Adresa contului conectat; null = niciun cont. */
  account: string | null;
  /** Se deschide ecranul Google sau se retrage accesul. */
  busy: boolean;
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  /** true = conectat; false = utilizatorul a renunțat. @throws cu mesaj pentru utilizator. */
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
}

/** Contul Google în care se face backup-ul pe Android (`services/googleDrive/account.ts`). */
export function useGoogleDriveAccount(): UseGoogleDriveAccount {
  const [account, setAccount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const email = await getDriveAccount();
      if (!mountedRef.current) return;
      setAccount(email);
      setError(null);
    } catch (e) {
      if (mountedRef.current) setError(e instanceof Error ? e.message : 'Eroare necunoscută');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const off = on('cloud:account', () => void refresh());
    return () => {
      mountedRef.current = false;
      off();
    };
  }, [refresh]);

  const connect = useCallback(async () => {
    setBusy(true);
    try {
      await connectDrive();
      return true;
    } catch (e) {
      if (isDriveCancelled(e)) return false;
      throw e;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    setBusy(true);
    try {
      await disconnectDrive();
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, []);

  return { account, busy, loading, error, refresh, connect, disconnect };
}
