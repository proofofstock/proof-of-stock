### Fixed
- **A no-op build script, so a catalogue that builds with its default steps succeeds.** `npm run build` does nothing and exits 0; the server needs no build.
- **The privacy lock names its check as the test now words it.** The mutation was caught all along; the lock looked for the check's old name.
### Changed
- **nginx gives the site's upstream headers 8 KB.** The 30-day key's offer rides in the 402's headers.
