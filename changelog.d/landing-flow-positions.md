### Changed
- **How it works: the test checks where each sample is drawn** (17.12, outside review). The flow test now runs
  `flow.js` on both drawings as marked up (the wide one and the phone's upright one), with their real wires. It reads
  each sample back from the picture alone and checks it against the stream: it leaves from the asker it names, keeps
  to the wires along the rail, and arrives at the answer it names. Each check lights on its own circle, which stands
  on the rail: held before the check that decided, that one in the answer's colour, the rest passed over. The two
  wires not taken each show a moment, the asker blinks, the answer pulses on its own box and names the sample's reason.
  Every keyframe of a dot lies on its wires (within a pixel of the path), so a trail that cuts a bend on a
  straight chord fails. Locks gain thirteen script mutations and two markup mutations; each one is caught.
