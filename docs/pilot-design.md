# Paperbatch pilot design

Goal: Create a reusable, fixed-page document and generate one PDF or a batch on a phone, tablet or desktop.

- The editor places reusable text fields on a blank page, an uploaded PDF page or image, or fictional sample artwork.
- The generator reads a form, a pasted list or table, or a CSV/XLSX file. A field-to-column mapping drives preview and single PDF, combined PDF and ZIP exports.
- Templates are saved locally and can travel as editable or fill-only files. Small templates without uploaded artwork can be sent as fill-only links containing the template in the URL fragment. Fill-only files and links have no access control or revocation.
- The browser processes imported data. There is no database, analytics, remote font request, or transmission of recipient rows. Sharing a template is an explicit action. Fixture records and designs are fictional.
- Before the trial, verify real downloads, template handoff and narrow layouts. Test Safari on hardware separately. Shared workspaces, direct Sheets connections, and API/MCP access are later stages.

## Trial checklist

1. Open the preview address in Safari on a phone or iPad connected to the host's local network.
2. Choose the sample certificate, tap **Paste list**, then **Try sample**.
3. Download the ZIP, open it in Files, and check the first and last PDFs. Repeat with a single entry and confirm it opens directly.
4. Use the sample event badge with a two-column list to check the spreadsheet flow.
5. Import a fill-only template file or open a fill-only link on the second device and confirm it opens in Generate view.
6. Once the sample trial works, use your own artwork and recipient list inside the browser. Keep these files separate from the public source.

The first release uses fixed pages with fixed text and variable fields. Further work can add accounts and revocable links, direct Sheets access, flowing documents, print-sheet layouts, and external automation.
