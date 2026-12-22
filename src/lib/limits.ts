// Shared by the server check and the browser check (the browser checks first,
// because Vercel itself rejects requests over 4.5 MB before our code runs).
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** The browser parses and plans the workbook itself, so the file never goes through the server (Vercel rejects request bodies over
 *  4.5 MB). The browser checks the chosen file against this limit; the server keeps MAX_UPLOAD_BYTES for the uploads it still accepts. */
export const MAX_BROWSER_UPLOAD_BYTES = 10 * 1024 * 1024;
