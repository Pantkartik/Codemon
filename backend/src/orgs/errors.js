export class AppError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export const badRequest = (message, code = "bad_request") => new AppError(400, code, message);
export const unauthorized = (message = "Sign in to continue.") => new AppError(401, "unauthorized", message);
export const forbidden = (message = "You do not have permission to do that.") => new AppError(403, "forbidden", message);
export const notFound = (message = "Not found.") => new AppError(404, "not_found", message);
export const conflict = (message, code = "conflict") => new AppError(409, code, message);
export const tooMany = (message = "Too many attempts. Try again later.") => new AppError(429, "rate_limited", message);
