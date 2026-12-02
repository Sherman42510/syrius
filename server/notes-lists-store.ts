import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NotesItem, NotesList, NotesNote, NotesSettings, NotesView } from '../shared/notes-lists.js';

export const notesListsMigration = `
CREATE TABLE IF NOT EXISTS notes_lists_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  recipients TEXT NOT NULL DEFAULT '[]'
) STRICT;
INSERT OR IGNORE INTO notes_lists_settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS notes_lists (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL,
  profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS notes_lists_owner_name ON notes_lists(COALESCE(profile_id,''),name_key);
CREATE TABLE IF NOT EXISTS notes_list_items (
  id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES notes_lists(id) ON DELETE CASCADE,
  text TEXT NOT NULL, text_key TEXT NOT NULL, quantity TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0 CHECK(checked IN (0,1)), UNIQUE(list_id,text_key)
) STRICT;
CREATE TABLE IF NOT EXISTS notes_entries (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, text TEXT NOT NULL,
  profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS notes_entries_owner_name ON notes_entries(COALESCE(profile_id,''),name_key);`;

export const notesKey = (s: string) => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/gu,' ').trim();
const owner = (row: Record<string, unknown>) => row.profile_id === null ? null : String(row.profile_id);
export class NotesListsRepository {
  constructor(private readonly db: DatabaseSync) {}
  settings(): NotesSettings {
    const row = this.db.prepare('SELECT * FROM notes_lists_settings WHERE id=1').get()!;
    return { enabled: row.enabled === 1, recipients: JSON.parse(String(row.recipients)) };
  }
  saveSettings(settings: NotesSettings) {
    this.db.prepare('UPDATE notes_lists_settings SET enabled=?, recipients=? WHERE id=1').run(Number(settings.enabled),JSON.stringify(settings.recipients));
  }
  lists(): NotesList[] {
    return this.db.prepare('SELECT * FROM notes_lists ORDER BY name,id').all().map(row => ({
      id: String(row.id), name: String(row.name), profileId: owner(row),
      items: this.db.prepare('SELECT * FROM notes_list_items WHERE list_id=? ORDER BY rowid').all(String(row.id)).map(item => ({
        id: String(item.id), text: String(item.text), quantity: String(item.quantity), checked: item.checked === 1,
      })),
    }));
  }
  notes(): NotesNote[] {
    return this.db.prepare('SELECT * FROM notes_entries ORDER BY rowid DESC').all().map(row => ({
      id: String(row.id), name: String(row.name), text: String(row.text), profileId: owner(row),
    }));
  }
  view(): NotesView { return { settings: this.settings(), lists: this.lists(), notes: this.notes() }; }
  createList(profileId: string | null,name: string): NotesList {
    const id = randomUUID();
    this.db.prepare('INSERT INTO notes_lists(id,name,name_key,profile_id) VALUES(?,?,?,?)').run(id,name,notesKey(name),profileId);
    return { id,name,profileId,items:[] };
  }
  addItem(listId: string,text: string,quantity: string): void {
    // Une quantité répétée remplace la précédente : aucun double comptage après rejeu vocal.
    this.db.prepare(`INSERT INTO notes_list_items(id,list_id,text,text_key,quantity) VALUES(?,?,?,?,?)
      ON CONFLICT(list_id,text_key) DO UPDATE SET quantity=CASE WHEN excluded.quantity='' THEN notes_list_items.quantity ELSE excluded.quantity END,checked=0`)
      .run(randomUUID(),listId,text,notesKey(text),quantity);
  }
  checkItem(id:string,checked:boolean): boolean {
    return Number(this.db.prepare('UPDATE notes_list_items SET checked=? WHERE id=?').run(Number(checked),id).changes)>0;
  }
  removeItem(id:string): boolean { return Number(this.db.prepare('DELETE FROM notes_list_items WHERE id=?').run(id).changes)>0; }
  clearChecked(listId:string): void { this.db.prepare('DELETE FROM notes_list_items WHERE list_id=? AND checked=1').run(listId); }
  createNote(profileId:string|null,name:string,text:string): void {
    this.db.prepare('INSERT INTO notes_entries(id,name,name_key,text,profile_id) VALUES(?,?,?,?,?)').run(randomUUID(),name,notesKey(name),text,profileId);
  }
  updateNote(id:string,text:string): void { this.db.prepare('UPDATE notes_entries SET text=? WHERE id=?').run(text,id); }
  deleteNote(id:string): boolean { return Number(this.db.prepare('DELETE FROM notes_entries WHERE id=?').run(id).changes)>0; }
  item(list:NotesList,text:string): NotesItem|undefined { return list.items.find(i=>notesKey(i.text)===notesKey(text)); }
}
