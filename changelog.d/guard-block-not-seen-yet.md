### Fixed
- **Guard 0.7.2: a node a block behind is asked again, not read as a chain that could not say.** On Base and Robinhood
  Chain the guard reads the latest block, then makes its pause and sequencer calls at that block number. A public RPC is
  many nodes behind one address, so those calls can land on a node that has not seen the block yet. That node answers
  "block not found", and the guard turned it into `sequencer_unknown`, so the Demo Agent said "Could not check" for a
  listed token. The batch is now asked again after a short pause, three times at most. A revert is still an answer,
  never asked again, even when its message says "block not found".
- **The Demo Agent's trader view names the guard's reason code** when it does not allow a buy, so a refusal or a check
  that could not be made says why. The browser canary already reads that line.
- **Known limits, guard 0.7.2:** none new; those of 0.7.0 stand. A node that stays behind for all three asks still
  makes the decision unknown, never a buy.
