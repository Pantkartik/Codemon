/** Pure helpers for the timeline view. Days are UTC so they match the server's date filters. */

export const CATEGORIES = [["all", "Everything"], ["project", "Project"], ["people", "People and teams"], ["milestones", "Milestones and tasks"], ["bugs", "Bugs"]];

export const dayOf = (iso) => new Date(iso).toISOString().slice(0, 10);

/** Newest-first events into [{ day, items }] keeping order. */
export function groupByDay(events) {
  const groups = [];
  for (const e of events) {
    const day = dayOf(e.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(e);
    else groups.push({ day, items: [e] });
  }
  return groups;
}

/** Milestones in schedule order: dated ones by due date, then undated ones by title. */
export function scheduleOf(milestones) {
  return [...milestones].sort((a, b) => {
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return a.title.localeCompare(b.title);
  });
}

/** Query params for the events endpoint from the filter form, dropping empty values. */
export function eventParams(filters, extra = {}) {
  const out = { ...extra };
  if (filters.category && filters.category !== "all") out.category = filters.category;
  if (filters.actorId) out.actorId = filters.actorId;
  if (filters.from) out.from = filters.from;
  if (filters.to) out.to = filters.to;
  return out;
}
