// Fachliche Fehler mit HTTP-Status und deutscher Meldung
export class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
export const bad = (msg, d) => new AppError(400, msg, d);
export const notFound = (msg = 'Nicht gefunden.') => new AppError(404, msg);
export const conflict = (msg, d) => new AppError(409, msg, d);
export const forbidden = (msg = 'Keine Berechtigung.') => new AppError(403, msg);
