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
  todoEntity?: string;
  todoError?: string;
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

export interface NotesNotifyDiscovery {
  version: string | null;
  available: boolean;
  entities: { id: string; name: string; available: boolean }[];
}

export interface NotesTodoDiscovery {
  version: string | null;
  actions: string[];
  entities: {id:string;name:string;available:boolean}[];
}
