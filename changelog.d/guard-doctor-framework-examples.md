### Added
- **Guard 0.6.7: `npx @proofofstock/guard doctor`, and examples for the Vercel AI SDK, the OpenAI Agents SDK and
  LangChain.** `doctor` joins the decision journal's `verify-journal` command and prints one plain line per check: the guard
  installed and npm's latest (a failed npm read is only said), whether `proofofstock.com/api/status` answers and in how
  many ms, how old each issuer list is there (past 15 minutes is a failure: no verdict is given for that chain), and with
  `--policy <file>` the spending policy as the guard reads it. Exit 0 when all passed, 1 when one failed; it reads only,
  and prints nothing an answer says beyond numbers and short codes. Both commands share the package's existing `bin`, and
  `cli.mjs` and `doctor.mjs` ship. Any other issuer's list on a chain fails
  too when the service does not call it fresh by its own window, or when its last read failed. `agentkit` gains
  `buyAction(guardOptions, { swap })`: the guard asked inside the buy about its own contract and dollars, and the host's
  swap called only on an allow, with exactly those. A check on its own stays advisory, since its `usd` is the model's
  word and nothing ties a later swap to it. The three examples (`examples/vercel-ai.mjs`, `openai-agents.mjs`,
  `langchain.mjs`) give the model that buy tool, plus an advisory check made without the policy, in each framework's
  tool helper (the Agents SDK in strict mode, every field required). They run offline against a made-up issuer list.
  The tools take chain, tokenAddress, claimedSymbol and usd alone; `usd` must be a number above 0; the policy and
  `approve` (a callback to a human) are the host's, never the model's.
  The host's `swap` answers `{ ok: true }` (made), `{ ok: false, sent: false }` (never broadcast: the dollars go back
  to the day) or anything else, a throw included, which may have been sent: counted as spent, and the model is told
  OUTCOME UNKNOWN, do not retry (`agentkit.d.ts`, new). `failOpen` never makes a buy. In doctor, a chain whose status gives
  no `co_lists` fails, and so does another issuer's list with no age.

### Security
- **Known limits, guard 0.6.7:** a standalone check remains advisory; the host must execute the guarded buy action to bind the check to the amount and swap. The journal's existing same-user rewrite limit remains.

### Fixed
- Framework examples give the journal file a single owner, the guarded buy action. Advisory checks keep no journal and still call the host's decision hook. The publication gate also tests the CLI, doctor and framework adapters.
