export const BUG_TYPES = [["functional", "Functional"], ["ui", "UI"], ["performance", "Performance"], ["security", "Security"], ["crash", "Crash"], ["data", "Data"], ["other", "Other"]];
export const SEVERITIES = [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["critical", "Critical"]];
export const PRIORITIES = [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["urgent", "Urgent"]];
const STATUS_LABEL = { open: "Open", triaged: "Triaged", in_progress: "In progress", resolved: "Resolved", closed: "Closed", reopened: "Reopened" };
export const statusLabel = (s) => STATUS_LABEL[s] ?? s;
