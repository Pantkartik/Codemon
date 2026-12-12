// Small, pure field validators. Each returns an error string or "". Messages say how to fix the problem.
export const required = (label) => (value) => (String(value ?? "").trim() ? "" : `${label} is required.`);

export const minLength = (label, n) => (value) =>
  String(value ?? "").trim().length >= n ? "" : `${label} must be at least ${n} characters.`;

export const maxLength = (label, n) => (value) =>
  String(value ?? "").trim().length <= n ? "" : `${label} must be ${n} characters or fewer.`;

export const matches = (re, message) => (value) => (re.test(String(value ?? "").trim()) ? "" : message);

export const email = (value) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value ?? "").trim()) ? "" : "Enter a valid email address, like you@example.com.";

/** Runs validators in order and returns the first message, so a field shows one problem at a time. */
export const compose = (...checks) => (value) => {
  for (const check of checks) {
    const message = check(value);
    if (message) return message;
  }
  return "";
};

/** rules = { fieldName: validator }; returns { fieldName: message } for failing fields only. */
export function validateAll(values, rules) {
  const errors = {};
  for (const [name, check] of Object.entries(rules)) {
    const message = check(values[name]);
    if (message) errors[name] = message;
  }
  return errors;
}

export const authRules = (mode) => ({
  ...(mode === "register"
    ? {
        username: compose(required("Username"), minLength("Username", 3), maxLength("Username", 24)),
        email: compose(required("Email"), email),
      }
    : { identifier: required("Email or username") }),
  password: compose(required("Password"), minLength("Password", 8), maxLength("Password", 128)),
});
