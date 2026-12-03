# Modular Chess Platform

A data-driven chess engine, variant system and gamemode editor. Standard chess and every variant
are described by JSON content interpreted by generic primitives.

**Current state: Phase 2 (rules engine) of 7 complete.** Standard Chess, King Capture and
Chess960 are fully playable headlessly through the generic rules engine (conditions, actions,
triggers, effects, abilities, rulesets, control, clocks, FEN/SAN/PGN), verified by perft and
integration tests. The graphical interface arrives in Phase 3. See `PROGRESS.md` for exact status.

Dead-position detection covers insufficient material only, so complete FIDE dead-position
compliance is not claimed.

## Documents

| File | Purpose |
|---|---|
| `PROJECT_SPEC.md` | Master specification (authoritative requirements) |
| `ROADMAP.md` | Phases, milestones, exit criteria |
| `PROGRESS.md` | Generated status of all 1,708 indexed requirements, test results, limitations |
| `docs/ARCHITECTURE.md` | Stack, layering, state model, schema conventions, interfaces |
| `docs/requirements/` | Requirement index, statuses, challenge-coverage analysis |
| `docs/guides/` | Content authoring and extension guides |
| `schemas/` | Generated JSON Schemas for every definition kind and primitive |

## Requirements

Node.js 20 or newer (developed on Node 22).

## Install, build, run

```bash
npm install
npm run check              # typecheck + all tests + content validation
npm test                   # tests only
npm run validate-content   # validate all packs (add -- --safe-mode or -- --verbose)
npm run demo               # headless demo: positions, pseudo-legal moves, threat maps
npm run perft              # perft suite (worker threads); add -- --max-nodes 1e9 for all depth-5 counts
npm run schemas            # regenerate schemas/
npm run req:index          # re-index PROJECT_SPEC.md requirements
npm run progress           # regenerate PROGRESS.md from docs/requirements/status.json
```

## Layout

```text
src/        engine (core, content, expressions, variables, board, state, movement, events,
            conditions, actions, triggers, effects, abilities, rules, control, clocks,
            persistence, session, runtime) + platform adapters + CLI
content/    builtin/standard (protected standard chess), builtin/examples, custom/ (your packs)
schemas/    generated JSON Schemas
tests/      unit, integration (standard chess, King Capture, modularity, systems), architecture
            and requirement-coverage tests
docs/       architecture, requirements, guides
tools/      requirement indexing and progress generation
```
