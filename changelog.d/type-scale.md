### Changed
- **Every public page reads in one type scale, taken from /agent-test** (owner, 09.12). Body text is 15px, secondary
  text, tables and code 13px, section titles 26px (22px on a phone), the title of a data page 32px; the dense tables of
  /now and /token keep 12.5px so their widest row still fits a 1024px window. Docs prose stays one step larger, 18px,
  for long reading. The scale is written once in `style.css` as `--fs-*` steps in rem, so a larger default font in the
  reader's browser enlarges every page; a test fails on a size written anywhere else.
  - Two page widths instead of six: 980px for text pages (the landing, /status, /history, /demo), 1120px for pages
    built round a table or cards (/now, /token, /impostors, /api, /agent-test, /lab).
