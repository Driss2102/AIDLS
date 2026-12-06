import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Store {
  constructor(path = ':memory:') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, ticket TEXT, at TEXT, kind TEXT, value TEXT);
      CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, day TEXT, ticket TEXT, run TEXT, at TEXT, value TEXT);
      CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, ticket TEXT, kind TEXT, value TEXT, done INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, error TEXT);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);`);
  }
  get(id) {
    const row = this.db.prepare('SELECT value FROM tickets WHERE id=?').get(id);
    return row ? JSON.parse(row.value) : null;
  }
  list() { return this.db.prepare('SELECT value FROM tickets').all().map(r => JSON.parse(r.value)); }
  save(ticket) {
    ticket.updatedAt = new Date().toISOString();
    this.db.prepare('INSERT INTO tickets VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(ticket.id, JSON.stringify(ticket));
    return ticket;
  }
  event(ticket, kind, value = {}) {
    this.db.prepare('INSERT INTO events(ticket,at,kind,value) VALUES (?,?,?,?)').run(ticket, new Date().toISOString(), kind, JSON.stringify(value));
  }
  events(ticket) {
    return this.db.prepare('SELECT * FROM events WHERE ticket=? ORDER BY seq DESC LIMIT 500').all(ticket).map(r => ({...r, value: JSON.parse(r.value)}));
  }
  meta(key, value) {
    if (value !== undefined) this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
    const row = this.db.prepare('SELECT value FROM meta WHERE key=?').get(key);
    return row ? JSON.parse(row.value) : null;
  }
  reserveCall(ticket, run, limits, now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const daily = this.db.prepare('SELECT count(*) n FROM calls WHERE day=?').get(day).n;
      const perTicket = this.db.prepare('SELECT count(*) n FROM calls WHERE ticket=?').get(ticket).n;
      const perRun = this.db.prepare('SELECT count(*) n FROM calls WHERE run=?').get(run).n;
      if (daily >= limits.daily) throw new Error('Budget IA journalier atteint : attendre le prochain jour UTC.');
      if (perTicket >= limits.ticket) throw new Error('Budget IA du ticket atteint : ajuster explicitement le plafond ou créer un nouvel essai.');
      if (perRun >= limits.role) throw new Error('Budget IA de cette exécution de rôle atteint : examiner son historique avant un nouvel essai.');
      const id = randomUUID();
      this.db.prepare('INSERT INTO calls VALUES (?,?,?,?,?,?)').run(id, day, ticket, run, now.toISOString(), '{}');
      this.db.exec('COMMIT');
      return id;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  finishCall(id, value) { this.db.prepare('UPDATE calls SET value=? WHERE id=?').run(JSON.stringify({...value,finishedAt:new Date().toISOString()}), id); }
  callCounts(ticket,run,now=new Date()) {
    return {daily:this.db.prepare('SELECT count(*) n FROM calls WHERE day=?').get(now.toISOString().slice(0,10)).n,ticket:this.db.prepare('SELECT count(*) n FROM calls WHERE ticket=?').get(ticket).n,run:this.db.prepare('SELECT count(*) n FROM calls WHERE run=?').get(run).n};
  }
  calls(ticket) {
    const rows = ticket ? this.db.prepare('SELECT * FROM calls WHERE ticket=? ORDER BY at DESC').all(ticket) : this.db.prepare('SELECT * FROM calls ORDER BY at DESC LIMIT 100').all();
    return rows.map(r => ({...r, value: JSON.parse(r.value)}));
  }
  enqueue(id, ticket, kind, value) {
    this.db.prepare('INSERT OR IGNORE INTO outbox(id,ticket,kind,value) VALUES (?,?,?,?)').run(id, ticket, kind, JSON.stringify(value));
  }
  pending() { return this.db.prepare('SELECT * FROM outbox WHERE done=0 ORDER BY rowid').all().map(r => ({...r, value: JSON.parse(r.value)})); }
  sent(id) { this.db.prepare('UPDATE outbox SET done=1,error=NULL WHERE id=?').run(id); }
  failed(id, error) { this.db.prepare('UPDATE outbox SET attempts=attempts+1,error=? WHERE id=?').run(error, id); }
  close() { this.db.close(); }
}
