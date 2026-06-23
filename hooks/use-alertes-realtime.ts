import { useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/store/useAppStore';
import type { AlerteIA } from '@/store/types';

/**
 * Hook that subscribes to realtime inserts on the alertes_ia table.
 * When a new alerte arrives, it updates the unread count and shows the banner.
 */
export function useAlertesRealtime() {
  const setUnreadCount = useAppStore((s) => s.setUnreadAlertesCount);
  const setLatestAlerte = useAppStore((s) => s.setLatestAlerte);
  const setShowBanner = useAppStore((s) => s.setShowAlerteBanner);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const { count } = await supabase
        .from('alertes_ia')
        .select('id', { count: 'exact', head: true })
        .eq('lu', false);
      setUnreadCount(count ?? 0);
    } catch {
      // Silent
    }
  }, [setUnreadCount]);

  useEffect(() => {
    // Fetch initial unread count
    fetchUnreadCount();

    // Subscribe to realtime inserts
    const channel = supabase
      .channel('alertes-ia-realtime')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'alertes_ia',
        },
        (payload) => {
          const newAlerte = payload.new as AlerteIA;
          setLatestAlerte(newAlerte);
          setShowBanner(true);
          // Increment unread count
          const currentCount = useAppStore.getState().unreadAlertesCount;
          setUnreadCount(currentCount + 1);
        }
      )
      .subscribe();

    return () => {
      channel.unsubscribe();
    };
  }, [fetchUnreadCount, setLatestAlerte, setShowBanner, setUnreadCount]);
}
