### Fixed
- **The outside canary's exam-chip check no longer goes red on its own free minute.** The chip hides when `api/exam` is
  refused, and by the time the check ran, the steps before it had spent the runner's free minute (HTTP 402), so the check
  failed on every run while the exam was fresh. A hidden chip with a 402 behind it is now waited out once (a minute) and
  the page opened again; a second refusal, or a hidden chip for any other reason, stays red and names the refused requests.
