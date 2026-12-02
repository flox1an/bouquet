import type { Catalog } from './catalog';

/**
 * Main-thread handle for the catalog. Every call executes in a worker thread
 * (`catalogWorker.ts`); function-valued arguments (relay loaders, availability
 * probes) are transparently bridged back to this thread, so callers keep
 * passing ordinary functions. Change notifications arrive as the same
 * `bouquet-catalog-changed` window event the in-thread catalog used to fire.
 */

type WorkerMessage = {
  id?: number;
  event?: string;
  error?: string;
  stack?: string;
  result?: unknown;
  bridgeId?: number;
  args?: unknown[];
};
type WorkerPort = {
  postMessage(message: unknown): void;
  onmessage?: ((event: MessageEvent) => void) | null;
  onerror?: Worker['onerror'];
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
  removeEventListener(type: string, listener: (event: MessageEvent) => void): void;
};
export const catalogMethodNames = [
  'ingestServerList',
  'reset',
  'listAdditionalPubkeys',
  'addAdditionalPubkey',
  'removeAdditionalPubkey',
  'ingestUpload',
  'recordBlobsRemoved',
  'ingestAuthoredEvents',
  'syncAuthoredEvents',
  'syncAdditionalEvents',
  'syncReverseLookups',
  'enrichHls',
  'enrichBlobPrefix',
  'queryPlaylistHashes',
  'queryUnidentifiedBlobs',
  'ingestId3',
  'getCatalogStatus',
  'updateBlobServerMetadata',
  'queryCatalogTimeline',
  'queryCatalogAssetIds',
  'getCatalogTimelineAsset',
  'planCatalogAction',
  'getAssetReplicaMap',
  'refreshReplicaAvailability',
  'refreshEventUrlAvailability',
] as const satisfies readonly (keyof Catalog)[];
type CatalogMethodName = (typeof catalogMethodNames)[number];

// Worker methods are installed on the prototype below.
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class CatalogClient {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private readonly bridges = new Map<number, (...args: unknown[]) => unknown>();
  private readonly worker: WorkerPort | undefined;

  constructor(port?: WorkerPort) {
    if (port) {
      this.worker = port;
    } else if (typeof Worker !== 'undefined' && import.meta.env?.MODE !== 'test') {
      this.worker = new Worker(new URL('./catalogWorker.ts', import.meta.url), { type: 'module' });
    }
    if (!this.worker) return;
    this.worker.onmessage = event => this.receive(event.data as WorkerMessage);
    this.worker.onerror = event => {
      const error = new Error(event.message || 'Catalog worker failed');
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    };
  }

  private receive(message: WorkerMessage) {
    if (message.event === 'changed') {
      window.dispatchEvent(new Event('bouquet-catalog-changed'));
      return;
    }
    if (message.event === 'bridge') {
      const bridge = this.bridges.get(message.bridgeId!);
      if (!bridge) return;
      Promise.resolve()
        .then(() => bridge(...(message.args ?? [])))
        .then(
          result => this.worker!.postMessage({ bridgeId: message.bridgeId, result }),
          error =>
            this.worker!.postMessage({
              bridgeId: message.bridgeId,
              error: error instanceof Error ? error.message : String(error),
            })
        );
      return;
    }
    const pending = this.pending.get(message.id!);
    if (!pending) return;
    this.pending.delete(message.id!);
    if (message.error) {
      const error = new Error(message.error);
      if (message.stack) error.stack = `${error.stack}\nWorker stack: ${message.stack}`;
      pending.reject(error);
    } else pending.resolve(message.result);
  }

  private call(method: CatalogMethodName, ...args: unknown[]): Promise<unknown> {
    if (!this.worker) return Promise.reject(new Error('Catalog worker is unavailable'));
    const id = this.nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    this.pending.set(id, { resolve, reject });
    const prepared = args.map(arg => {
      if (typeof arg !== 'function') return arg;
      const bridgeId = this.nextId++;
      this.bridges.set(bridgeId, arg as (...bridgeArgs: unknown[]) => unknown);
      return { __bridge: bridgeId };
    });
    this.worker.postMessage({ id, method, args: prepared });
    return promise;
  }

  static {
    for (const method of catalogMethodNames) {
      if (method === 'reset') continue;
      Object.defineProperty(this.prototype, method, {
        configurable: true,
        writable: true,
        value(this: CatalogClient, ...args: unknown[]) {
          return this.call(method, ...args);
        },
      });
    }
  }

  /** Wipes every catalog record. Resolves once the wipe is durable, then announces
      the change so open views re-query an empty catalog while the rescan refetches. */
  async reset(): Promise<void> {
    await this.call('reset');
    window.dispatchEvent(new Event('bouquet-catalog-changed'));
  }
}

// The worker methods mirror Catalog's public signatures while reset stays hand-written.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging
export interface CatalogClient extends Omit<Pick<Catalog, CatalogMethodName>, 'reset'> {}


let client: CatalogClient | undefined;
export function getCatalogClient(): CatalogClient {
  if (!client) client = new CatalogClient();
  return client;
}

