import * as Y from "yjs";

/**
 * An ordered collection of records stored CRDT-style:
 *
 *   items: Y.Map<id, Y.Map<field, value>>   one nested map per record
 *   order: Y.Array<id>                       display / z-order
 *
 * Nested maps give field-level merging (one user restyles while another
 * renames → both survive). A codec maps records ⇄ fields, so a record can
 * group fields that must change atomically (e.g. markup geometry) into one
 * JSON value.
 *
 * Reads return cached, referentially-stable plain objects — rebuilt only for
 * records that actually changed — so React (useSyncExternalStore) and the
 * canvas can read them every frame for free.
 */
export interface Codec<T> {
  encode(item: T): Record<string, unknown>;
  decode(fields: Y.Map<unknown>): T | null;
}

export class YCollection<T extends { id: string }> {
  readonly items: Y.Map<Y.Map<unknown>>;
  readonly order: Y.Array<string>;
  private cache = new Map<string, T>();
  private dirty = new Set<string>();
  private list: T[] | null = null;

  constructor(
    private doc: Y.Doc,
    itemsKey: string,
    orderKey: string,
    private codec: Codec<T>,
    onChange: () => void,
    /** Called for every record whose snapshot changed (prev/next undefined = added/removed). */
    private onRecord?: (id: string, prev: T | undefined, next: T | undefined) => void,
  ) {
    this.items = doc.getMap<Y.Map<unknown>>(itemsKey);
    this.order = doc.getArray<string>(orderKey);
    this.items.forEach((_, id) => this.dirty.add(id)); // doc may arrive pre-populated
    this.items.observeDeep((events) => {
      for (const ev of events) {
        if (ev.target === this.items) ev.changes.keys.forEach((_, id) => this.dirty.add(id));
        else this.dirty.add(String(ev.path[0])); // change inside one record
      }
      this.list = null;
      onChange();
    });
    this.order.observe(() => {
      this.list = null;
      onChange();
    });
  }

  // ── writes (call inside doc.transact to tag an origin) ──────────────────
  add(item: T) {
    const y = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(this.codec.encode(item))) if (v !== undefined) y.set(k, v);
    this.items.set(item.id, y);
    this.order.push([item.id]);
  }

  /** Set raw fields on one record (only the given fields change). */
  setFields(id: string, fields: Record<string, unknown>) {
    const y = this.items.get(id);
    if (!y) return false;
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) y.set(k, v);
    return true;
  }

  field<V>(id: string, key: string): V | undefined {
    return this.items.get(id)?.get(key) as V | undefined;
  }

  remove(ids: Iterable<string>) {
    const set = new Set(ids);
    if (!set.size) return;
    const arr = this.order.toArray();
    for (let i = arr.length - 1; i >= 0; i--) if (set.has(arr[i]!)) this.order.delete(i, 1);
    set.forEach((id) => this.items.delete(id));
  }

  // ── reads ────────────────────────────────────────────────────────────────
  /** Bring snapshots (and anything derived via onRecord, e.g. spatial indexes) up to date. */
  sync() {
    if (!this.dirty.size) return;
    for (const id of this.dirty) {
      const prev = this.cache.get(id);
      const y = this.items.get(id);
      const v = y ? this.codec.decode(y) : null;
      if (v) this.cache.set(id, v);
      else this.cache.delete(id);
      this.onRecord?.(id, prev, v ?? undefined);
    }
    this.dirty.clear();
  }
  private flush() {
    this.sync();
  }

  get(id: string): T | undefined {
    this.flush();
    return this.cache.get(id);
  }

  has(id: string) {
    return this.items.has(id);
  }

  /** All records in `order`. Stable reference until something changes. */
  all(): readonly T[] {
    this.flush();
    if (!this.list) {
      const seen = new Set<string>();
      this.list = [];
      for (const id of this.order.toArray()) {
        const v = this.cache.get(id);
        // Two peers can concurrently push the same id (e.g. seeding defaults) — dedupe on read.
        if (v && !seen.has(id)) {
          seen.add(id);
          this.list.push(v);
        }
      }
    }
    return this.list;
  }

  get ydoc() {
    return this.doc;
  }
}
