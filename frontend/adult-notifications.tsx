import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { hasAdultDescriptor } from '../shared/adult-content';
import { isHidingAdult } from './adult-filter';
import { subscribe } from './collections';
import { Boundary } from './components';
import { markSeen } from './diagnostics';

// ESteamNotificationType for a wishlist sale, in the server notification's rollup.
const WISHLIST_SALE = 8;

interface NotificationGroup {
  notifications?: readonly { data?: { type?: number; item?: { body_data?: string } } }[];
}

interface StoreItemCache {
  GetApp(appid: number): { GetContentDescriptorIDs(): number[] } | undefined;
  QueueAppRequest(appid: number, dataRequest: Record<string, never>): Promise<unknown>;
}

interface MenuProps {
  ssGroups: NotificationGroup[];
  [prop: string]: unknown;
}

interface FilterProps extends MenuProps {
  ssMenu: ComponentType<MenuProps>;
}

function wishlistAppId(group: NotificationGroup): number | undefined {
  const rollup = group.notifications?.[0]?.data;
  if (rollup?.type !== WISHLIST_SALE || !rollup.item?.body_data) return undefined;
  try {
    // A Steam usa esse appid para o título e a imagem, mesmo em promoções de vários jogos.
    const raw: unknown = JSON.parse(rollup.item.body_data)?.appid;
    const appid = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
    if (typeof appid === 'number' && Number.isSafeInteger(appid) && appid > 0) return appid;
  } catch {
    /* formato desconhecido: segue a renderização da Steam */
  }
  return undefined;
}

function FilteredNotificationMenu({ ssMenu: Menu, ssGroups, ...props }: FilterProps) {
  const hide = useSyncExternalStore(subscribe, isHidingAdult);
  const cache = (window as Window & { StoreItemCache?: StoreItemCache }).StoreItemCache;
  const [checked, setChecked] = useState<ReadonlySet<number>>(() => new Set());
  const missing = new Set<number>();
  const visible = hide ? ssGroups.filter((group) => {
    const appid = wishlistAppId(group);
    if (!appid) return true;
    const descriptors = cache?.GetApp(appid)?.GetContentDescriptorIDs();
    if (Array.isArray(descriptors)) return !hasAdultDescriptor(descriptors);
    missing.add(appid);
    return false;
  }) : ssGroups;

  // A Steam já enfileira esses jogos para mostrar os cartões. A mesma cache cobre
  // jogos fora da Biblioteca e junta pedidos simultâneos pelo mesmo appid.
  const pending = [...missing].filter((id) => !checked.has(id)).join(',');
  useEffect(() => {
    if (!cache || !pending) return undefined;
    let active = true;
    const ids = pending.split(',').map(Number);
    void Promise.allSettled(ids.map(async (id) => cache.QueueAppRequest(id, {}))).then(() => {
      if (active) setChecked((previous) => new Set([...previous, ...ids]));
    });
    return () => { active = false; };
  }, [cache, pending]);

  const lookupIncomplete = missing.size > 0 && (!cache || [...missing].some((id) => checked.has(id)));
  useEffect(() => {
    markSeen('notifications', lookupIncomplete ? 'notification-lookup' : null);
  }, [lookupIncomplete]);

  // Preserva a identidade da lista quando nada foi ocultado.
  return <Menu {...props} ssGroups={visible.length === ssGroups.length ? ssGroups : visible} />;
}

export function NotificationMenu({ ssMenu: Menu, ...props }: FilterProps) {
  return (
    <Boundary where="notifications" surface="notifications" fallback={<Menu {...props} />}>
      <FilteredNotificationMenu {...props} ssMenu={Menu} />
    </Boundary>
  );
}
