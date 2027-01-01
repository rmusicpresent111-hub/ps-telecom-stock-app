'use client';

/**
 * Admin data-refresh hook.
 *
 * Re-runs loaders whenever the underlying data can have changed:
 *  - any local write (offline-service fires onLocalDataChanged)
 *  - a completed D1 sync cycle (D1 pull may have written new rows)
 *  - window focus / connectivity
 *  - a gentle 20s poll (other-device changes between pull ticks)
 */

import { useEffect, useState } from 'react';
import { onLocalDataChanged } from '@/lib/sync-events';
import { subscribeD1Status } from '@/lib/d1-sync';

export function useAdminDataTick(): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const bump = () => {
      // v2.80.0 perf — a hidden tab / backgrounded APK WebView has no visible
      // data to refresh; bumping there only queues invisible reloads. The
      // visibilitychange listener below refreshes the moment it returns.
      if (typeof document !== 'undefined' && document.hidden) return;
      setTick((t) => t + 1);
    };

    const offLocal = onLocalDataChanged(() => bump());

    let prevSyncState = '';
    const offSync = subscribeD1Status((s) => {
      // bump once when a sync cycle finishes (idle after syncing)
      if (s.state === 'idle' && prevSyncState === 'syncing') bump();
      prevSyncState = s.state;
    });

    window.addEventListener('focus', bump);
    window.addEventListener('online', bump);
    // v2.80.0 perf — the 20s poll sat on top of the sync engine's ~12s status
    // churn, so a connected console re-ran every mounted section's full data
    // load roughly every 12 seconds. 60s poll + hidden-tab guard + refresh
    // the moment the tab returns keeps data just as fresh at a fraction of
    // the work (writes and finished sync cycles still bump instantly).
    const iv = setInterval(bump, 60_000);
    const onVis = () => {
      if (!document.hidden) bump();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      offLocal();
      offSync();
      window.removeEventListener('focus', bump);
      window.removeEventListener('online', bump);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(iv);
    };
  }, []);

  return tick;
}
