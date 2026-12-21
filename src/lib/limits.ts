// Shared by the server check and the browser check (the browser checks first,
// because Vercel itself rejects requests over 4.5 MB before our code runs).
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
