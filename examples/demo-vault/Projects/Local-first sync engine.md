---
tags: [project/sync-engine, crdt]
type: project
status: in-progress
created: 2026-02-02
---
# Local-first sync engine

A small sync engine for a notes app: offline edits, CRDT merges, a Go relay server.

## Decisions
- CRDTs over operational transform: no central sequencer needed.
- Hybrid logical clocks after the clock-skew bug (see [[Journal/2026-03-20]]).

## Reading that shaped it
- [[Books/Designing Data-Intensive Applications]], chapters 5 and 9.
