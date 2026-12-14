### Added
- **A Telegram message to the owner for every paid pass** (owner, 15.12). Whenever a pass is granted against USDC that
  reached the payee (our own settlement, Coinbase's facilitator, a payment found on chain, a late settlement
  reconciled), the owner gets one message within about a minute: "💵💵💵 Payment received: 0.01 USDC, a 10-minute pass
  (600 units a minute), our own settlement, ref <ref>". Never for a payment refused or not known; never the payer's
  address or the transaction, only the ref the reconcile record already uses. The paid-pass module is pinned to a new
  copy that calls an `onPaid` hook once per grant, with the amount from the settled Transfer.
  - stp-web, which holds no bot token, appends each event to a local outbox (`STP_X402_PAID_OUTBOX`,
    `/var/lib/stp-paid`); the public status does not carry it, since a payment's time and amount would name its payer
    on chain. `stp-paid-alert.timer` sends each once through the existing alert bot and keeps what it sent by ref, so a
    restart, a second line or a re-run never repeats one. Its own kind in the severity table (💵), not an alarm.
  - Outside audit, 15.12: a ref is recorded before its message goes, so a sent record that cannot be written sends
    nothing instead of the same payment every minute; Telegram refusing five runs in a row fails the unit; the outbox
    is trimmed of what was said, and walled off from the Telegram bot like the payment ledger. An async hook's
    rejection is caught; a grant that names no route reads as unknown; the site writes one line per ref.
  - Outside audit, 15.12, third pass: an amount not read from the chain is said as "amount unknown", never the price
    asked; the record of alerts sent is walled off from the Telegram bot as well; each ref is in the journal before
    its message goes.
  - Host step once: install the new unit and timer, the changed stp-tg-bot unit, and the token drop-in (deployment/ALERTS.md).
