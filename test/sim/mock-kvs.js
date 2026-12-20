const db = new Map();
globalThis.__kvs = db;
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const WhereConditions = { beginsWith: (v) => ({ condition: 'BEGINS_WITH', value: v }) };
class Q { constructor(){ this.o = {}; } where(_k, c){ this.o.prefix = c.value; return this; } limit(n){ this.o.limit = n; return this; } cursor(c){ this.o.cursor = c; return this; }
  async getMany(){ const keys = [...db.keys()].filter(k => k.startsWith(this.o.prefix)).sort(); const start = this.o.cursor ? Number(this.o.cursor) : 0; const lim = this.o.limit || 10; const slice = keys.slice(start, start+lim);
    return { results: slice.map(k => ({ key: k, value: clone(db.get(k)) })), nextCursor: start+lim < keys.length ? String(start+lim) : undefined }; } }
export const kvs = { async get(k){ return clone(db.get(k)); }, async set(k, v){ db.set(k, clone(v)); }, async delete(k){ db.delete(k); }, query(){ return new Q(); } };
export default kvs;
