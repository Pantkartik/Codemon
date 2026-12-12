import { projectRoleLabel } from "./permissions.js";

const label = (status) => String(status ?? "").replace("_", " ");
const bugRef = (p) => (p.bugNumber ? `bug #${p.bugNumber}` : "a bug") + (p.bugTitle ? ` \u201c${p.bugTitle}\u201d` : "");
const who = (e) => e.actor ?? "Someone";

/** One plain sentence per project history entry. Unknown types degrade to their raw name. */
export function describeEvent(e) {
  const p = e.payload ?? {};
  switch (e.type) {
    case "project.created": return `${who(e)} created the project`;
    case "project.updated": return `${who(e)} edited the ${(p.changed ?? []).join(" and ") || "project"}`;
    case "project.archived": return `${who(e)} archived the project`;
    case "project.unarchived": return `${who(e)} restored the project`;
    case "member.added": return `${who(e)} added ${p.username} as ${projectRoleLabel(p.role).toLowerCase()}`;
    case "member.role_changed": return `${who(e)} changed ${p.username} from ${p.from} to ${p.to}`;
    case "member.removed": return `${who(e)} removed ${p.username}`;
    case "team.assigned": return `${who(e)} assigned team ${p.teamName} as ${p.role}`;
    case "team.role_changed": return `${who(e)} set team ${p.teamName} to ${p.role}`;
    case "team.unassigned": return p.reason === "team_deleted"
      ? `Team ${p.teamName} was deleted and removed from the project`
      : `${who(e)} removed team ${p.teamName}`;
    case "milestone.created": return `${who(e)} created milestone ${p.milestoneTitle}`;
    case "milestone.updated": return `${who(e)} edited milestone ${p.milestoneTitle}`;
    case "milestone.closed": return `${who(e)} closed milestone ${p.milestoneTitle} at ${p.progress ?? 0}%`;
    case "milestone.reopened": return `${who(e)} reopened milestone ${p.milestoneTitle}`;
    case "milestone.deleted": return `${who(e)} deleted milestone ${p.milestoneTitle}`;
    case "task.added": return `${who(e)} added task "${p.taskTitle}" to ${p.milestoneTitle}`;
    case "task.completed": return `${who(e)} completed task "${p.taskTitle}" in ${p.milestoneTitle}`;
    case "task.reopened": return `${who(e)} reopened task "${p.taskTitle}" in ${p.milestoneTitle}`;
    case "task.renamed": return `${who(e)} renamed a task in ${p.milestoneTitle} to "${p.taskTitle}"`;
    case "task.removed": return `${who(e)} removed task "${p.taskTitle}" from ${p.milestoneTitle}`;
    case "bug.reported": return `${who(e)} reported ${bugRef(p)}`;
    case "bug.updated": return `${who(e)} edited ${bugRef(p)} (${(p.changed ?? []).join(", ")})`;
    case "bug.status_changed": return `${who(e)} moved ${bugRef(p)} from ${label(p.from)} to ${label(p.to)}`;
    case "bug.assignment_requested": return `${p.requester ?? who(e)} asked to resolve ${bugRef(p)}`;
    case "bug.assignment_approved": return `${who(e)} approved ${p.resolver} as resolver of ${bugRef(p)}`;
    case "bug.assignment_rejected": return `${who(e)} declined ${p.resolver}'s request on ${bugRef(p)}`;
    case "bug.unassigned": return `${who(e)} removed ${p.previous ?? "the resolver"} from ${bugRef(p)}`;
    case "bug.commented": return `${who(e)} commented on ${bugRef(p)}`;
    default: return e.type;
  }
}
