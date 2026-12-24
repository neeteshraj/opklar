# The look of the console

The console is the window the website shows: a Mac app. A grey sheet with the pages on the left, and beside it one open
white page. It should feel calm. A person who opens it at night wants one answer, "what is wrong", and then the proof.

The website's feature windows (`website/app/features`) are the specification for each page. When the two differ, make
them the same.

## Rules

1. **Every page says how it stands in its title line**: a light and a few words. `<PageBar title="Alerts" state={<State tone="red">2 firing</State>}>`.
   Words a colleague would say: "2 of 9 need a look", "Search is at risk", "1 pod restarting", "All 9 working",
   "Ida is on call until 09:00". No light where there is nothing to judge: then plain words ("38 a second").
2. **Colour is a statement.** Red is broken, amber is watch it, green is working. Nothing else is coloured, with one
   exception: the lines of a chart with several series. No coloured type badges, no coloured icons, no brand blue.
3. **Open pages, not boxes.** Parts of a page are separated by air (44 px) and a heading, never by a border or a card. Grey
   ground (`bg-panel`, `rounded-xl`) is for a few things only: code, the panels of a dashboard, evidence, groups of
   settings, a node with its pods. Never a box in a box. Never a coloured edge.
4. **One black button** on a screen: the thing one came to do. All others are grey (`variant="outline"`) or bare (`ghost`).
5. **Numbers are the system's font**, tabular (`num`). The typewriter font (`font-mono`, `<code>`) is for what was written by
   a machine: log lines, statements, ids, stack traces, paths in code. Never for numbers, names or labels.
6. **A picture before a number, a number before a sentence.** But no decoration: every mark is data.
7. **Say it plainly.** Headings and labels in everyday words, sentence case, no full stop after a label. "How long it takes", not
   "Latency distribution". Keep the known names of the trade where people search for them: p95, Apdex, SLO, span.
   No em dashes, no middle dots between facts (use commas), no exclamation marks, no "successfully".
8. **Empty is a page too**: what would be here, and the one thing to do for it (`<Empty>`; `slim` where the page has other parts).
   Loading shows the shape of what comes, never a spinner. An answer that failed is said, never shown as "none", and a page
   never says that all is well while an answer is missing.
9. **More of something is not better or worse by itself.** `Delta` has a colour only for figures where one direction is good
   (errors, latency). Requests are grey.

## Type and space

Size | For
---|---
`text-2xl` 26 px, `font-heading` | the title of a page (PageBar does it), nowhere else
`text-2xl` 26 px, system font | the one sentence or figure that matters on a page
`text-xl` 20 px | the value of a chart, the title of a dialog
`text-lg` 16 px semibold | the heading of a part (`Panel`, `Group`)
`text-base` 14 px | everything one reads: rows, fields, sentences
`text-sm` 13 px | table heads, hints, buttons, menus
`text-xs` 12 px | axis marks, tags, code in lists

Text is `text-foreground`; what is less important is `text-muted-foreground`. `text-faint` only for marks of an axis and
placeholders, and never on grey ground. Bold (`font-semibold`) is for names and for what is wrong.
Radii: `rounded-full` for what one presses, `rounded-lg` for fields and rows, `rounded-xl` for sheets.

## Parts (use these, do not make new ones)

- `components/shell.tsx` `PageBar`: the title, how it stands, and the actions. `components/sidebar.tsx`: the pages; on `/settings` and
  `/preferences` it lists their sections instead, so those pages have no second menu.
- `components/kit.tsx`: `Lamp` `State` `Tag` `Level` · `Panel` (an open part; `tile` lies on grey) · `Group` `GroupRow` (settings) ·
  `Stat` `StatStrip` (open figures) · `DataTable` · `Once` (loading, failed, then its children) · `More` (the way to the page with all of
  it) · `Empty` `ErrorBox` `Loading` `ChartSkeleton` · `Segmented` (2 to 4 choices, always visible) · `Chip` `WhereChips` · `Sparkline` ·
  `Meter` · `Delta` (with `words`: "slower", "faster") · `Field` (label, field, hint or error) · `CopyButton` · `Switch` · `errorTone`.
- `components/filters.tsx`: `SearchField` (searches as one types) and `SearchBox` (searches on Enter), and under the title one row of filters: `FilterBar` with `FilterMenu` (pick from a list, with
  counts) and `FilterPill` (anything else opens under it). There is no column of filters beside a page.
- `components/side-sheet.tsx`: `Beside` + `SideSheet` with `SheetPart`, `Facts`, `KeyValues`: the details of one row, beside the list.
  Escape closes it.
- `components/confirm.tsx` `confirmed({ title, body, action })`: asks before what cannot be undone. Never `window.confirm`.
- `components/chart.tsx` `TimeSeries`, `components/metric-chart.tsx` `MetricView`: `limit` draws a rule's line, `markers` the deployments.
  One line is ink with its value above it. Percentiles are three greys with p95 in ink. Counts are bars (`sums`: a bucket without any
  is 0, not a gap): grey, and red for the failed part. All marks of one axis have the same unit.
- `components/log-rows.tsx` `LogRows`, `components/services-table.tsx`, `components/evidence.tsx` (the proof for something that is wrong).
- `components/ui/*`: Button, Input, Select, Dialog, DropdownMenu, Popover, Checkbox, Textarea, Tabs, Tooltip.

## Tables

`DataTable`, or a `<table className="cells">` where rows need more. The first column is what the row is about: its light, then its name in
semibold. The rest is quiet; only a bad number is red and bold. Numbers to the right. A row opens its page. Pills in cells are rare: a
state is a light with a word.

## Forms and dialogs

Label above the field, a hint under it, the error under it in red. Fields that belong together stand in one row. A dialog has a title
that says what happens ("Add an alert"), and its buttons at the bottom right: a bare Cancel, then the black one that repeats the
verb ("Add alert"). Settings of a page live on the page in a `Group`, not in a dialog. Fields and settings are at most 46rem wide.
An action one takes rarely (import, export, delete) is in the menu "More" (`aria-label="More"`), not beside the black button.

The first visit (`pages/welcome.tsx`) is the same window with the steps on the grey sheet: one step on the page, its black button
always in sight at the bottom.

## Both themes, all sizes

Use the tokens, never a hex value. Look at each page in light and dark, at 1512 px and at 390 px. Parts that change with their own
width use container queries (`@container`, `@3xl:`). A table scrolls inside itself; the page never scrolls sideways.
The preferences must keep working: accent, compact density, larger text, less motion.
