/**
 * The services "View Archived" can open a link on, in the reader's order. Kept on this device
 * (storage.local) and carried by Export/Import/Reset. Eleven ships with general web archives;
 * the reader can edit them or add any service that takes the link in its address.
 */
export interface ArchiveService {
  name: string;
  /**
   * The service's address with a token where the link goes: `{url}` as it is, or
   * `{url_encoded}` for services that take it as a query parameter.
   */
  url: string;
}

export const defaultServices: readonly ArchiveService[] = [
  // Both go to the newest saved copy, or say there is none yet.
  { name: 'Archive.ph', url: 'https://archive.ph/newest/{url}' },
  { name: 'Archive.org', url: 'https://web.archive.org/web/{url}' },
];

const KEY = 'archives';
const TOKEN = /\{url(_encoded)?\}/g;
/** An https address whose host is the service's own, with a token somewhere after it. */
const TEMPLATE = /^https:\/\/[^/?#{}\s]+[/?]\S*\{url(_encoded)?\}\S*$/;

let services: readonly ArchiveService[] = defaultServices;
const listeners = new Set<() => void>();

export const getServices = () => services;

/** `link` on a service: its address with the token filled in. */
export function archiveUrl(service: ArchiveService, link: string): string {
  return service.url.replace(TOKEN, (_, encoded) => (encoded ? encodeURIComponent(link) : link));
}

/** A service as it may be saved, or undefined: a name, and an https address with a token. */
export function validService(name: unknown, url: unknown): ArchiveService | undefined {
  if (typeof name !== 'string' || typeof url !== 'string') return undefined;
  const service = { name: name.trim().slice(0, 40), url: url.trim() };
  return service.name && TEMPLATE.test(service.url) ? service : undefined;
}

/** Keeps what is well-formed from stored or imported data; the defaults when there is none. */
export function validServices(data: unknown): readonly ArchiveService[] {
  if (!Array.isArray(data)) return defaultServices;
  return data.flatMap((item: Partial<ArchiveService> | null) => {
    const service = validService(item?.name, item?.url);
    return service ? [service] : [];
  });
}

function changed(next: readonly ArchiveService[]) {
  services = next;
  for (const listener of listeners) listener();
}

export async function loadServices(): Promise<void> {
  const data = await chrome.storage.local.get(KEY);
  services = validServices(data[KEY]);
  chrome.storage.onChanged.addListener((changes, area) => {
    // Other tabs' edits. Our own come back identical and change nothing.
    if (area !== 'local' || !(KEY in changes)) return;
    const next = validServices(changes[KEY]?.newValue);
    if (JSON.stringify(next) !== JSON.stringify(services)) changed(next);
  });
}

/** Applies a change in this tab right away and saves it. */
export function updateServices(
  change: (current: readonly ArchiveService[]) => readonly ArchiveService[],
) {
  changed(change(services));
  chrome.storage.local
    .set({ [KEY]: services })
    .catch((error) => console.error('[eleven] could not save archive services', error));
}

export function onServicesChanged(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
