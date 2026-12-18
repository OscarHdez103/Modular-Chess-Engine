/**
 * The read-only game-information interface exposed to content (spec §13: "Built-in game
 * information should be exposed through a consistent read-only state interface").
 *
 * This catalogue is the *contract*: the state layer's ExpressionHost must implement every field
 * listed here (verified by tests/unit/state/host-catalog.test.ts). The type checker uses it to
 * type `$piece.moveCount`, `$owner.regions.promotion`, etc.
 */
import { T, type ExprType } from "./types.js";

export interface FieldInfo {
  type: ExprType;
  description: string;
}

export const FIELD_CATALOG: Record<string, Record<string, FieldInfo>> = {
  piece: {
    id: { type: T.string, description: "Unique runtime identifier of the piece instance." },
    type: { type: T.pieceType, description: "The piece's current type definition." },
    startCell: { type: T.nullable(T.cell), description: "The cell the piece was first placed on (its home), or null (dropped from a reserve, or created off the board)." },
    originalType: { type: T.pieceType, description: "The type the piece entered the game with, before any promotion or transformation (= type when it never changed)." },
    previousType: { type: T.nullable(T.pieceType), description: "The type before the most recent transformation; null if the piece never changed type." },
    transformed: { type: T.boolean, description: "True when the current type differs from originalType (e.g. a promoted pawn)." },
    transformations: { type: T.list(T.object), description: "Type changes in order: { from, to, ply, cause } (from/to are piece type ids; cause is absent for ordinary transformations, \"reserve\" for a capture's reserveAs)." },
    owner: { type: T.player, description: "Player who owns (controls) the piece." },
    color: { type: T.string, description: "Display colour (owner's colour unless overridden)." },
    team: { type: T.nullable(T.team), description: "Team of the owner." },
    cell: { type: T.nullable(T.cell), description: "Current cell, or null when off the board." },
    location: { type: T.string, description: '"board", "reserve", "captured" or "removed".' },
    previousCell: { type: T.nullable(T.cell), description: "Cell before the most recent move." },
    moveCount: { type: T.integer, description: "Number of times this piece has moved." },
    captureCount: { type: T.integer, description: "Number of captures made by this piece." },
    hasMoved: { type: T.boolean, description: "True once the piece has moved at least once." },
    tags: { type: T.list(T.string), description: "Tags of the piece type." },
    materialValue: { type: T.number, description: "Material value of the piece type." },
    royal: { type: T.boolean, description: "Whether the piece type is royal." },
    effects: { type: T.list(T.string), description: "IDs of effects currently on the piece." },
    vars: { type: T.object, description: "Custom piece variables." },
  },
  player: {
    id: { type: T.string, description: "Player identifier." },
    name: { type: T.string, description: "Display name." },
    color: { type: T.string, description: "Player colour." },
    team: { type: T.nullable(T.team), description: "Team the player belongs to." },
    status: { type: T.string, description: '"active", "eliminated", "resigned", "won", "lost" or "drawn".' },
    forward: { type: T.coordinate, description: "Forward direction of the player's orientation." },
    right: { type: T.coordinate, description: "Right direction of the player's orientation." },
    regions: { type: T.object, description: "Role → region-name mapping, e.g. regions.promotion." },
    reserve: { type: T.list(T.piece), description: "Pieces in the player's reserve." },
    inCheck: { type: T.boolean, description: "A royal piece of the player is attacked (needs a game session)." },
    movesMade: { type: T.integer, description: "Actions this player has committed (moves, drops, abilities)." },
    turnsTaken: { type: T.integer, description: "Turns this player has started (including the current one)." },
    engine: { type: T.object, description: "The player's engine-scope settings (targetElo, depth, evaluation …)." },
    evaluation: { type: T.nullable(T.number), description: "Latest engine evaluation from this player's view, in centipawns (null until analysed)." },
    lastMoveQuality: { type: T.nullable(T.string), description: "Quality of this player's latest analysed action: best, excellent, good, inaccuracy, mistake, blunder." },
    lastMoveLoss: { type: T.nullable(T.number), description: "Centipawns this player's latest analysed action lost against the engine's best." },
    effects: { type: T.list(T.string), description: "IDs of effects on the player." },
    pieces: { type: T.list(T.piece), description: "The player's pieces currently on the board." },
    vars: { type: T.object, description: "Custom player variables." },
  },
  cell: {
    id: { type: T.string, description: "Stable cell identifier." },
    x: { type: T.integer, description: "Zero-based x (file) coordinate." },
    y: { type: T.integer, description: "Zero-based y (rank) coordinate." },
    coordinate: { type: T.coordinate, description: "[x, y]." },
    exists: { type: T.boolean, description: "False for holes / removed cells." },
    blocked: { type: T.boolean, description: "True if the cell is blocked." },
    empty: { type: T.boolean, description: "Exists, not blocked and unoccupied." },
    occupant: { type: T.nullable(T.piece), description: "Piece on the cell, if any." },
    terrain: { type: T.nullable(T.string), description: "Terrain name." },
    tags: { type: T.list(T.string), description: "Cell tags." },
    regions: { type: T.list(T.string), description: "Names of the regions containing the cell." },
    owner: { type: T.nullable(T.player), description: "Owning player, if any." },
    color: { type: T.string, description: '"light" or "dark" (or custom).' },
    portal: { type: T.nullable(T.cell), description: "Portal destination, if any." },
    inaccessible: { type: T.boolean, description: "Temporarily inaccessible now (setCellInaccessible): no piece may enter or pass." },
    inaccessibleFor: { type: T.integer, description: "Plies until the cell is accessible again (0 when accessible)." },
    inaccessibleFraction: { type: T.number, description: "Share of the inaccessible period still to go, from 1 (just made inaccessible) down to 0 (accessible) — e.g. the intensity of a crumbled look." },
    effects: { type: T.list(T.string), description: "IDs of effects on the cell." },
    vars: { type: T.object, description: "Custom cell variables." },
  },
  pieceType: {
    id: { type: T.string, description: "Definition ID." },
    name: { type: T.string, description: "Display name." },
    symbol: { type: T.string, description: "Notation symbol." },
    tags: { type: T.list(T.string), description: "Tags." },
    materialValue: { type: T.number, description: "Material value." },
    royal: { type: T.boolean, description: "Royal flag." },
    vars: { type: T.object, description: "Piece-type-scoped variables." },
  },
  team: {
    id: { type: T.string, description: "Team identifier." },
    players: { type: T.list(T.player), description: "Members." },
    vars: { type: T.object, description: "Team variables." },
  },
  state: {
    ply: { type: T.integer, description: "Number of committed actions (half-moves) so far." },
    turnNumber: { type: T.integer, description: "Current turn number (starts at 1)." },
    moveNumber: { type: T.integer, description: "Full-move number (increments after the last player in turn order)." },
    currentPlayer: { type: T.nullable(T.player), description: "Player to act." },
    phase: { type: T.string, description: "Current control phase/state." },
    actionsThisTurn: { type: T.integer, description: "Actions taken in the current turn." },
    actionsAllowed: { type: T.integer, description: "Actions the player to act may take this turn (the control's actionsPerTurn plus extra actions)." },
    actionsLeft: { type: T.integer, description: "Actions still allowed in the current turn (actionsAllowed − actionsThisTurn)." },
    lastMove: { type: T.nullable(T.object), description: "Most recent action record." },
    lastCapture: { type: T.nullable(T.object), description: "Most recent capture record." },
    history: { type: T.list(T.object), description: "All committed action records." },
    players: { type: T.list(T.player), description: "All players in turn order." },
    activePlayers: { type: T.list(T.player), description: "Players not eliminated." },
    pieces: { type: T.list(T.piece), description: "All pieces on the board." },
    vars: { type: T.object, description: "Game variables." },
    turnVars: { type: T.object, description: "Turn-scoped variables (reset each turn)." },
    seed: { type: T.string, description: "The game's random seed." },
  },
};
