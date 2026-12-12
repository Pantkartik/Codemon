// Bug vocabulary and the status workflow. Like access.js, the tables here are the single source
// of truth for what is allowed; the service only asks.

export const BUG_TYPES = Object.freeze(["functional", "ui", "performance", "security", "crash", "data", "other"]);
export const SEVERITIES = Object.freeze(["low", "medium", "high", "critical"]);
export const PRIORITIES = Object.freeze(["low", "medium", "high", "urgent"]);
export const BUG_STATUSES = Object.freeze(["open", "triaged", "in_progress", "resolved", "closed", "reopened"]);

// Who may move a bug from one status to another:
//   lead      holds bug:triage (project leads and org owners/admins)
//   resolver  the person whose assignment request was approved
//   reporter  the person who filed it
export const TRANSITIONS = Object.freeze({
    open:        { triaged: ["lead"], closed: ["lead"] },
    triaged:     { in_progress: ["lead", "resolver"], closed: ["lead"] },
    in_progress: { resolved: ["lead", "resolver"], triaged: ["lead"] },
    resolved:    { closed: ["lead", "reporter"], reopened: ["lead", "reporter"] },
    closed:      { reopened: ["lead", "reporter"] },
    reopened:    { triaged: ["lead"], in_progress: ["lead", "resolver"], closed: ["lead"] }
});

/** Statuses the actor may move this bug to, given the capacities they hold on it. */
export function allowedTransitions(status, capacities) {
    const out = [];
    for (const [to, who] of Object.entries(TRANSITIONS[status] ?? {})) {
        if (who.some((w) => capacities[w])) out.push(to);
    }
    return out;
}

/** Statuses that count a bug as finished for milestone progress. */
export const DONE_STATUSES = Object.freeze(["resolved", "closed"]);
/** Statuses in which a bug is still being worked on (default list view). */
export const ACTIVE_STATUSES = Object.freeze(["open", "triaged", "in_progress", "reopened"]);
