// Server only: the PDF bytes as an HTTP download (uses Buffer / Response; the browser makes a Blob instead).
export function pdfResponse(bytes: Uint8Array, planDate: string): Response {
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="PlayPlan_${planDate}.pdf"`, "Cache-Control": "no-store" },
  });
}
