# Tapeory: printing labels over HTTP

Tapeory designs labels and prints them on Brother P-touch and QL label printers. This page is for
scripts and AI agents: everything the web pages print can be printed with the JSON API below, without
a browser.

Paths are relative to the address you got this page from. If that was
`http://labels.example/llms.txt`, the printers are at `http://labels.example/api/printers`.
Lengths are in millimetres, font sizes in points. Send JSON bodies with
`Content-Type: application/json`.

## Access

{{access}}

A token goes into a header of every request, never into an address:

    Authorization: Bearer tapeory_...

- **To get a token**, a person with an account signs in to the web pages, opens **Settings → Access
  tokens** and creates one. It is shown once, works until it is deleted there, and stands for that
  account: its print jobs show up in the account's history, and it can use the account's private
  templates. It can only design and print labels, not change printers or settings.
- **To print without a token**, an administrator can turn on **Settings → Users → Allow designing and
  printing without signing in**.
- `GET /api/auth/state` needs no sign-in: `hasUsers: false` means that the server is open, and
  `guestPrinting: true` that guests may print.

## In short

1. `GET /api/printers`, and pick one by its `description`.
2. `GET /api/printers/{id}/status`, for the tape that is in it.
3. Preview the label, and look at the image.
4. Print it, then follow the job until it is done.

Printing uses up tape, and what is printed can't be taken back. Print only what you were asked to,
preview first, and put labels that belong together into one job: P-touch printers feed out about
2 cm of empty tape before the first label of each job.

## Printers

`GET /api/printers` lists them. What matters for printing:

| Property | Meaning |
|---|---|
| `id`, `name`, `model` | |
| `description` | What it is for, where it stands, what is loaded. Written by a person; may be null. |
| `isDefault` | Take this one if nothing says otherwise |
| `enabled`, `onThisComputer` | Both must be true. Otherwise nothing comes out. |
| `resolutions` | The values for `quality`: `Standard`, and `High` where the model has it |
| `cutModes` | The values for `cutMode` |
| `customCut` | The limits for `cut` (see Cutting); null if the model can't do that |

`GET /api/printers/{id}/status` asks the printer itself:

- `available`: false if it doesn't answer, for example because it is switched off or asleep.
- `loadedTapeMm`: the width of the tape or roll in it. This is the label's height (`heightMm`).
- `loadedTube`: the id of the heat-shrink tube in it, such as `hse-23.6`, or null. Pass it on as
  `media`, with the number in it as `heightMm`.
- `problem`: why it can't print now, such as an open cover, or null.

If the description says something else about what is loaded, believe the description: some cassettes
of heat-shrink tube report themselves as tape. A label for another width than the loaded one isn't
printed, and the job fails.

## Print a text

The quickest way, without a template. The text is as large as fits, and the label as long as the text.
First the preview:

```
POST /api/print-jobs/quick/preview
{"label": {"text": "Pump 3\nCooling water", "heightMm": 12}, "printerId": 1}
```

It answers with the label's `widthMm`, `heightMm` and `fontSize`, with `missingCharacters` (characters
no font has; they'd print as boxes), and with `image`, a PNG in Base64. Then print it:

```
POST /api/print-jobs/quick
{"label": {"text": "Pump 3\nCooling water", "heightMm": 12}, "printerId": 1, "quantity": 1}
```

- In `label`, all but `text` and `heightMm` can be left out: `widthMm` (a fixed length), `fontSize`,
  `fontFamily` (one of `GET /api/fonts`), `bold`, and `media`, which heat-shrink tube needs.
- `quantity` prints the same label several times.
- `quality`, `cutMode` and `cut` are as below.

## Print a template

Templates are designed labels with fields to fill in. `GET /api/templates` lists them;
`GET /api/templates/{id}` has the size and the `fields` in `currentVersion`, each with its `name`,
`label`, `defaultValue` and `required`.

```
POST /api/templates/{id}/preview
{"fieldValues": {"name": "Pump 3"}}
```

This answers with a PNG image itself (`"format": "pdf"` for a PDF). To print, one item for each label:

```
POST /api/print-jobs
{
  "templateId": {id},
  "printerId": 1,
  "quality": "Standard",
  "cutMode": "AutoCut",
  "items": [
    {"fieldValues": {"name": "Pump 3"}, "quantity": 1},
    {"fieldValues": {"name": "Pump 4"}, "quantity": 2}
  ]
}
```

Without `printerId`, a job is only rendered and nothing is printed. That is good for a trial run.

## Follow the job

All ways of printing answer with 201 and the job. Ask for it again every second or two:

```
GET /api/print-jobs/{job}
```

- `status` goes from `Queued`, `Processing`, `Sending` and `Printing` to `Completed`, `Failed` or
  `Cancelled`. Each of the `items` has its own.
- `errorMessage`, in the job and in each item, says why it failed, such as the wrong tape. That is
  mostly something a person has to put right at the printer.
- `POST /api/print-jobs/{job}/cancel` stops it after the labels the printer already has.
- `POST /api/print-jobs/{job}/reprint-unprinted` makes a new job of the labels that didn't come out.

Don't send a print request again just because it timed out or failed: labels may have come out.

## Cutting

`cutMode` is one of the printer's `cutModes`:

| | |
|---|---|
| `AutoCut` | Cuts off every label. The default. |
| `HalfCut` | One strip, cut through the labels but not the backing between them |
| `AutoAndHalfCut` | Cuts off every label, with a half-cut tab to peel it by |
| `CutAtEnd` | One strip without cuts, cut off at the end |
| `ChainPrinting` | Keeps the last label in the printer, which saves the empty tape before the next job. It comes out with the next job, or with the printer's feed button. |
| `CutMarks` | One strip with dashed lines to cut along by hand |

For anything else, leave `cutMode` out and send `cut`, within the printer's `customCut`. Strips of ten
labels, with half cuts between them:

```json
{"cutEvery": 10, "halfCut": true, "cutMarks": false, "afterLast": "Cut"}
```

- `cutEvery`: cut off after every so many labels; 0 doesn't cut between labels. On printers with a
  `stripLeadMm` in `customCut`, every strip of several labels starts with that much blank tape.
- `halfCut`: cut the labels, but not the backing, between them.
- `cutMarks`: dashed lines instead of cuts. Only with `cutEvery` 0 and without `halfCut`.
- `afterLast`: `Cut` (feed out and cut off), `Keep` (leave in the printer) or `Feed` (feed out
  only, with `cutEvery` 0). `customCut` lists the ones a printer has.

## Design a template

For labels with more than a text, or many labels that differ in a few places:

```
POST /api/templates
{
  "name": "Asset tag",
  "widthMm": 40,
  "heightMm": 12,
  "fields": [{"name": "asset", "label": "Asset number", "defaultValue": null, "required": true}],
  "editorJson": "{\"formatVersion\":1,\"widthMm\":40,\"heightMm\":12,\"media\":\"tze-12\",\"objects\":[...]}"
}
```

It answers with the new template's `id`. `editorJson` is the design, itself JSON in a string:

```json
{
  "formatVersion": 1,
  "widthMm": 40,
  "heightMm": 12,
  "media": "tze-12",
  "objects": [
    {"id": "code", "type": "barcode", "x": 2, "y": 2, "width": 8, "height": 8,
     "symbology": "qr", "data": "", "fieldName": "asset"},
    {"id": "title", "type": "text", "x": 12, "y": 1.5, "width": 26, "height": 4,
     "text": "Property of the lab", "fontSize": 7, "fontFamily": "Inter", "fit": "shrink"},
    {"id": "number", "type": "dynamicField", "x": 12, "y": 5.5, "width": 26, "height": 5,
     "fieldName": "asset", "fontSize": 12, "fontFamily": "Inter", "fontWeight": "bold", "fit": "shrink"}
  ]
}
```

- `x` and `y` are the top left corner of an object, from the label's top left corner.
- `media` is the tape by its width: `tze-3.5`, `tze-6`, `tze-9`, `tze-12`, `tze-18`, `tze-24` or
  `tze-36`; for heat-shrink tube the printer's `loadedTube`; for QL rolls `dk-62`, `dk-29` and so on.
- `text` has a fixed `text`; `dynamicField` prints the field `fieldName`, or with a `template` that
  text with the values of the fields in it: `"template": "Port {{port}} / {{room}}"`. Then
  `fieldName` is the first of them, and `moreFields` has the others: `[{"name": "room", "label": "",
  "defaultValue": "", "required": true}]`. `{{port+23:02}}` calculates (`+ - * / // %` as in Python)
  and prints a number with two digits (`03`, `.1f`, `X`; and `A` for letters), and `{{port=12}}` or
  `{{port:02=12}}` gives a default; put the same one into `defaultValue`. All of them have to be in
  the template's `fields`. Both take `align` (`left`, `center`, `right`), `verticalAlign` (`top`,
  `middle`, `bottom`), `fontWeight` (`normal`, `bold`) and `fit`: `shrink` keeps the text inside its
  box, `wrap` breaks lines first.
- `barcode` takes its value from `fieldName` if that is set, else from `data`. `symbology`: `qr`,
  `datamatrix`, `aztec`, `pdf417`, `code128`, `code39`, `ean13`, `ean8`, `upca`, `upce`, `itf` or
  `codabar`. `showText` prints the value below a one-dimensional code.
- `rect` and `ellipse` (`x`, `y`, `width`, `height`, `stroke`, `strokeWidth`, `fill`) and `line`
  (`points`: `[x1, y1, x2, y2]`, relative to `x` and `y`) draw shapes.
- The printer can't print up to the edges of the tape.
  `GET /api/printers/print-area?widthMm=40&heightMm=12&media=tze-12` tells the margins.
- A QR code needs about 0.3 mm for each of its squares to scan well: 6 mm across for a short number,
  more than 8 mm for a web address.

A label for one job doesn't have to become a template. Send the same design (without `name`) as
`design`, and nothing is saved but the job:

- `POST /api/print-jobs/design/preview` with `design` and `fieldValues` answers with the image.
- `POST /api/print-jobs/design` takes `design` in place of `templateId`, and otherwise what
  `POST /api/print-jobs` takes: `printerId`, `quality`, `cutMode` or `cut`, and `items`.
- `POST /api/print-jobs/quick/layout` makes such a design for you, for a series of texts on labels of
  one size: `{"label": {"heightMm": 12}, "texts": ["Port 1", "Port 2"], "printerId": 1}`. In the
  `design` it answers with, the text is a field called `text`.

Preview the template before printing it. `POST /api/templates/{id}/versions` with `widthMm`,
`heightMm`, `editorJson` and `fields` changes its design, and `DELETE /api/templates/{id}` removes it;
do that with templates you made for one job only.

## Errors

| Status | Meaning |
|---|---|
| 400 | Something in the request is wrong. `errors`, `detail` or `title` says what. |
| 401 | Sign-in needed, or the token isn't valid: see Access |
| 403 | Not allowed with a token |
| 404 | It doesn't exist, or it is private to another account |
| 503 | The server isn't set up yet |
