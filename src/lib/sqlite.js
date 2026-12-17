const { DatabaseSync } = require('node:sqlite');

// Synchronous SQLite interface used by the store. Savepoints support nested orders.
class StoreDB {
  constructor(filename) {
    this.conn = new DatabaseSync(filename, {enableDoubleQuotedStringLiterals:true});
    this.filename = filename;
    this.seq = 0;
    this.open = true;
  }
  close() { this.conn.close(); this.open = false; }
  exec(sql) { this.conn.exec(sql); }
  pragma(sql) { this.exec('PRAGMA ' + sql); }
  prepare(sql) {
    const stmt = this.conn.prepare(sql);
    const bind = args => args.flat().map(v => typeof v === 'boolean' ? Number(v) : v);
    const row = r => r && {...r};
    return {
      run: (...args) => stmt.run(...bind(args)),
      get: (...args) => row(stmt.get(...bind(args))),
      all: (...args) => stmt.all(...bind(args)).map(row)
    };
  }
  transaction(fn) {
    const db = this;
    return function (...args) {
      const name = 'store_' + (++db.seq);
      db.exec('SAVEPOINT ' + name);
      try {
        const value = fn.apply(this, args);
        if (value && typeof value.then === 'function') throw new Error('Expected synchronous transaction');
        db.exec('RELEASE ' + name);
        return value;
      } catch (error) {
        if (db.conn.isTransaction) db.exec('ROLLBACK TO ' + name + '; RELEASE ' + name);
        throw error;
      }
    };
  }
  // Copy one consistent snapshot, including committed WAL rows, before editing.
  previewCopy() {
    const copy = new StoreDB(':memory:');
    try {
      copy.exec('PRAGMA foreign_keys=OFF; PRAGMA busy_timeout=5000');
      copy.prepare('ATTACH DATABASE ? AS original').run(this.filename);
      copy.transaction(() => {
        const schema = copy.prepare("SELECT type,name,sql FROM original.sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
        for (const item of schema.filter(x => x.type === 'table')) {
          const name = '"' + item.name.replaceAll('"','""') + '"';
          copy.exec(item.sql);
          copy.exec('INSERT INTO main.' + name + ' SELECT * FROM original.' + name);
        }
        for (const item of schema.filter(x => x.type !== 'table')) copy.exec(item.sql);
      })();
      copy.exec('DETACH DATABASE original; PRAGMA foreign_keys=ON');
      return copy;
    } catch (err) { copy.close(); throw err; }
  }
}
module.exports = StoreDB;
