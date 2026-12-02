export interface AgendaBinding {
    entityId: string;
    name: string;
    profileId: string | null;
    writable: boolean;
    reminderMinutes?: number | null;
    reminderRecipient?: string | null;
}
export interface AgendaSettings {
    enabled: boolean;
    revision: number;
    calendars: AgendaBinding[];
}
export interface AgendaCalendar {
    entityId: string;
    name: string;
    available: boolean;
    features: number;
}
export interface AgendaEvent {
    entityId: string;
    summary: string;
    start: string;
    end: string;
    description: string;
    location: string;
    uid: string | null;
    recurrenceId: string | null;
    rrule: string | null;
}
