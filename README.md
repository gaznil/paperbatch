# Paperbatch

Design once. Generate a PDF for one record or a batch from a spreadsheet. Paperbatch is a browser-based document maker with fictional certificate and badge samples.

## Run locally

Use Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

Use `npm run build` to make the static site in `dist/`. Serve it from a static web host with JavaScript module support. `npm run preview` serves the built files for a local trial. For a pilot restricted to this computer, run `npm run preview -- --host 127.0.0.1`.

## Make a document

1. Pick the fictional certificate or badge, or choose **New template**.
2. In **Design**, upload PNG or JPEG artwork or the first page of a PDF. Choose **Fixed text** for text that belongs to every copy and **Field** for values that come from each record. Tap the page to place the selected text or enter coordinates.
3. In **Generate**, fill in a single entry, paste a list or table, or import CSV, TSV or Excel. For a Google Sheet, copy its cells or download a CSV first. Excel import reads the first worksheet.
4. Check the preview and download a single PDF, a combined PDF, or a ZIP of per-record PDFs. Exported text and artwork are rendered as images inside the PDF. Text selection and tagging are future work.

## Share a template

**Editable template** files include artwork, placement and field settings. A recipient can import a copy into their library. **Fill-only template** files open in Generate view and are useful for sending uploaded artwork privately by a channel you already trust.

**Fill-only links** contain the design in the URL fragment. This build permits links for small templates without uploaded artwork. Use file sharing for uploaded designs. Fill-only view is a usability feature. Template files and links can be forwarded, and this release has no account access controls or revocation.

## Data handling

The static app has no backend, accounts, analytics, external fonts or remote processing. Imported rows and entries live in memory for the browser session. Templates are stored in the browser on the current origin. Download editable template backups if browser storage is cleared or you need them on another device.

Template exports omit recipient rows and spreadsheet files. They include artwork and defaults you intentionally set. Treat those as part of the shared design. Exported PDFs contain the data you entered. Keep both kinds of files out of public repositories when they use real data.

Uploaded PDF artwork is flattened from its first page into a fresh image. The original PDF structure and metadata are not included in the template file.

## Tests and license

Run `npm test` for model, import, sharing and rendering-logic tests. The production bundle is checked with `npm run build`. See [the pilot notes](docs/pilot-design.md) for the validation steps and release scope.

The source is licensed under [MIT](LICENSE). Dependencies carry their own licenses.
