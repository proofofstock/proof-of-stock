### Fixed
- **Terminal `scan`: a chain is named as scanned only when it read every contract it set out to read** (outside review
  of #647, 18.12). A chain with no error that read none of its contracts was named in "No tokenized stocks here"; now
  the answer is "Not the whole answer". A summary with no `unread` count, or whose total read is none, is "we could not
  scan", never clean. A summary missing a count no longer says "Nothing was read" when it read some: it says the answer
  came back incomplete.
