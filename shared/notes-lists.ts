export interface NotesRecipient {
  name: string;
  service: string;
  profileId: string | null;
}
export interface NotesSettings {
  enabled: boolean;
  recipients: NotesRecipient[];
}
export interface NotesItem {
  id: string;
  text: string;
  quantity: string;
  checked: boolean;
}
export interface NotesList {
  id: string;
  name: string;
  profileId: string | null;
  items: NotesItem[];
}
export interface NotesNote {
  id: string;
  name: string;
  text: string;
  profileId: string | null;
}
export interface NotesView {
  settings: NotesSettings;
  lists: NotesList[];
  notes: NotesNote[];
}
