export const categories = ['Homework', 'Project', 'Exam Preparation', 'Other'] as const;
export const defaultColumns = [
  { name: 'To Do', color: 'gray' }, { name: 'In Progress', color: 'orange' }, { name: 'Complete', color: 'green' },
] as const;

export type Member = { id: string; name: string };
export type Task = {
  id: string; columnId: string; title: string; description: string;
  category: typeof categories[number]; assigneeId: string | null; dueDate: string | null;
};
export type Column = { id: string; name: string; color: 'gray' | 'orange' | 'green' | 'blue'; isCustom: boolean; tasks: Task[] };
export type BoardSummary = { id: string; name: string; role: 'owner' | 'member'; shared: boolean };
export type Board = BoardSummary & { revision: number; members: Member[]; columns: Column[] };
export type Invitation = { id: string; name: string };

export function reorder(ids: string[], id: string, position: number) {
  const next = ids.filter((item) => item !== id);
  next.splice(Math.max(0, Math.min(position, next.length)), 0, id);
  return next;
}

export function calendarDate(date = new Date(), timeZone?: string) {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  const parts = new Intl.DateTimeFormat('en', { ...options, timeZone }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}
