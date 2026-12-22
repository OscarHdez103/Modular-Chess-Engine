/**
 * Schemas of the rule-level definition kinds (Phase 2). Polymorphic nodes use registered
 * primitives: "x-primitive": "action" | "rule"; conditions use "x-condition".
 */
import { TAG_MATCH_SCHEMA } from "../../core/tags.js";
import { Type } from "@sinclair/typebox";
import { DefinitionRef, CompositionRef, Expr, Primitive, definitionSchema } from "./common.js";
import { VariableDeclaration } from "./variable-decl.js";

const Cond = (description: string, context = "condition") => Type.Unsafe<unknown>({ "x-condition": true, "x-context": context, description });
const Actions = (description: string, context = "action") => Type.Array(Primitive("action"), { description, "x-context": context });
/** Small icon of a definition: an emoji, or the id of an image asset (svg/png/…); without it a fallback is generated. */
export const IconRef = (what: string) => Type.String({ minLength: 1, description: `Icon ${what}: an emoji (e.g. "🐉"), the id of an image asset (e.g. "mypack:asset/dragon") or the id of a piece (drawn with that piece's appearance, e.g. "standard:piece/knight"). Without it a generated icon is used.`, "x-icon": true });

const Ids = (kind: Parameters<typeof DefinitionRef>[0], description: string) => Type.Array(DefinitionRef(kind), { description, default: [] });

const Selector = Type.Object(
  { types: Type.Optional(Type.Array(DefinitionRef("piece"))), tags: Type.Optional(Type.Unsafe<unknown>({ ...TAG_MATCH_SCHEMA })), players: Type.Optional(Type.Array(Type.String())) },
  { additionalProperties: false, description: "Pieces matching all given filters." },
);

export const Parameter = Type.Object(
  {
    key: Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$", description: "Available to content as $params.<key>." }),
    label: Type.String(),
    description: Type.Optional(Type.String()),
    type: Type.Union([Type.Literal("integer"), Type.Literal("number"), Type.Literal("boolean"), Type.Literal("string"), Type.Literal("choice"), Type.Literal("pieceType")], { description: "Control shown on the play screen." }),
    default: Type.Unsafe<unknown>({ description: "Default value." }),
    min: Type.Optional(Type.Number()),
    max: Type.Optional(Type.Number()),
    step: Type.Optional(Type.Number()),
    options: Type.Optional(Type.Array(Type.Object({ value: Type.Unsafe<unknown>({}), label: Type.String(), description: Type.Optional(Type.String({ description: "Shown under the control when this option is selected." })) }, { additionalProperties: false }), { description: "The allowed values: the play screen shows a selection list (whatever the type)." })),
    showWhen: Type.Optional(Type.Object({ param: Type.String({ description: "Key of another parameter." }), values: Type.Array(Type.Unsafe<unknown>({}), { minItems: 1, description: "This parameter is offered only while that one has one of these values." }) }, { additionalProperties: false, description: "Only offer this parameter when another parameter has certain values (e.g. a distance only for distance-based sight)." })),
  },
  { additionalProperties: false, title: "Gamemode parameter" },
);

const Heuristics = Type.Object(
  {
    material: Type.Optional(Type.Number({ description: "Weight of material (piece materialValue × 100 centipawns)." })),
    centrality: Type.Optional(Type.Number({ description: "Centipawns per step towards the board centre." })),
    mobility: Type.Optional(Type.Number({ description: "Centipawns ×100 per extra pseudo-legal action (costly)." })),
    threats: Type.Optional(Type.Number()),
    safety: Type.Optional(Type.Number()),
    quiescence: Type.Optional(Type.Integer({ minimum: 0, maximum: 12, description: "Capture-search depth beyond the nominal depth." })),
    contempt: Type.Optional(Type.Number({ minimum: -500, maximum: 500, description: "How much the engine dislikes draws, in centipawns (default 20): it avoids repetitions and other draws unless it is behind by more than this. 0 = indifferent; negative = it prefers draws." })),
    algorithm: Type.Optional(Type.Union([Type.Literal("alphabeta"), Type.Literal("mcts")], { description: "alphabeta (default; paranoid search for more than two players) or mcts (Monte Carlo Tree Search; samples random rule outcomes)." })),
    playoutPlies: Type.Optional(Type.Integer({ minimum: 0, maximum: 200, description: "MCTS playout length before the heuristic evaluation." })),
    tagWeights: Type.Optional(Type.Array(Type.Object({ tags: Type.Unsafe<unknown>({ ...TAG_MATCH_SCHEMA }), multiplier: Type.Number() }, { additionalProperties: false }), { description: "Material multipliers for pieces whose tags match (e.g. value pieces tagged mypack:valuable twice as much)." })),
    objective: Type.Optional(Expr("number", { "x-context": "endCondition", description: "Extra score (centipawns) for $player, the player to move." })),
  },
  { additionalProperties: false },
);

export const gamemodeSchema = definitionSchema(
  "gamemode",
  "Gamemode",
  "Combines boards, players, rulesets, control, clocks, triggers, effects, abilities and parameters into a playable game.",
  {
    icon: Type.Optional(IconRef("on the gamemode card (default: a generated icon and mini-board)")),
    preview: Type.Optional(Type.String()),
    version: Type.Optional(Type.String({ default: "1.0.0" })),
    players: Type.Array(DefinitionRef("player"), { minItems: 1, description: "Player configurations (must match the starting boards' players)." }),
    minPlayers: Type.Optional(Type.Integer({ minimum: 1 })),
    maxPlayers: Type.Optional(Type.Integer({ minimum: 1 })),
    startingBoards: Type.Array(DefinitionRef("starting_board"), { minItems: 1, description: "Compatible starting boards; the first is the default." }),
    rulesets: Type.Array(DefinitionRef("ruleset"), { description: "Rulesets in order; later rule entries with the same key replace earlier ones." }),
    cellAppearances: Type.Optional(Ids("cell_appearance", "How cells look in this gamemode (terrain, crumbled cells, effects on cells…), besides those of its rulesets and board.")),
    control: DefinitionRef("control"),
    clocks: Type.Optional(Ids("clock", "Compatible clocks.")),
    defaultClock: Type.Optional(Type.Union([DefinitionRef("clock"), Type.Null()])),
    triggers: Type.Optional(Ids("trigger", "Active triggers (in addition to ruleset triggers).")),
    variables: Type.Optional(Ids("variable", "Reusable variable definitions used by this gamemode.")),
    gameVariables: Type.Optional(Type.Array(VariableDeclaration, { description: "Inline variable declarations (any scope)." })),
    effects: Type.Optional(Ids("effect", "Effects available in this gamemode.")),
    abilities: Type.Optional(Ids("ability", "Abilities available in this gamemode.")),
    abilityGrants: Type.Optional(Type.Array(Type.Object({ ability: DefinitionRef("ability"), players: Type.Optional(Type.Array(Type.String())), pieces: Type.Optional(Selector) }, { additionalProperties: false }), { description: "Abilities every (or listed) player starts with; with `pieces`, every matching piece (e.g. by tag) has the ability instead." })),
    notation: Type.Optional(Type.Union([DefinitionRef("notation"), Type.Null()])),
    parameters: Type.Optional(Type.Array(Parameter, { description: "Settings the play screen offers (read as $params.<key>)." })),
    customEvents: Type.Optional(Type.Array(Type.Object({ type: Type.String({ pattern: "^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$" }), description: Type.Optional(Type.String()), payload: Type.Optional(Type.Record(Type.String(), Type.String())) }, { additionalProperties: false }))),
    drawOffers: Type.Optional(Type.Boolean({ default: true })),
    noLegalActions: Type.Optional(
      Type.Object(
        {
          result: Type.Optional(Type.Union([Type.Literal("draw"), Type.Literal("loss"), Type.Literal("pass"), Type.Literal("none")], { default: "draw" })),
          reason: Type.Optional(Type.String()),
        },
        { additionalProperties: false, description: "What happens when the player(s) to act have no legal action and no ruleset end condition decided the game. Default: draw." },
      ),
    ),
    premoves: Type.Optional(Type.Object({ enabled: Type.Boolean({ default: true }), multiple: Type.Optional(Type.Boolean({ default: false })) }, { additionalProperties: false })),
    display: Type.Optional(
      Type.Object(
        {
          variables: Type.Optional(
            Type.Array(
              Type.Object(
                {
                  scope: Type.Union([Type.Literal("game"), Type.Literal("player"), Type.Literal("piece"), Type.Literal("engine")]),
                  key: Type.String(),
                  label: Type.String(),
                  format: Type.Optional(Type.String({ description: 'e.g. "{value} Elo".' })),
                  icon: Type.Optional(IconRef("next to the value")),
                  location: Type.Optional(Type.Union([Type.Literal("playerBar"), Type.Literal("sidebar"), Type.Literal("piece"), Type.Literal("header")], { default: "sidebar" })),
                },
                { additionalProperties: false },
              ),
            ),
          ),
          showReserves: Type.Optional(Type.Boolean()),
          showPhase: Type.Optional(Type.Boolean()),
          turnActions: Type.Optional(
            Type.Object(
              {
                show: Type.Optional(Type.Union([Type.Literal("auto", { title: "When a turn has several", description: "Shown whenever the player to act has more than one action this turn." }), Type.Literal("always"), Type.Literal("never")], { default: "auto" })),
                label: Type.Optional(Type.String({ default: "Moves this turn" })),
              },
              { additionalProperties: false, description: "The actions of the current turn (allowed, used, left — $state.actionsAllowed / actionsLeft), shown beside the status; updated after every action. Any gamemode with several actions per turn gets it automatically." },
            ),
          ),
        },
        { additionalProperties: false, description: "Which custom values the play screen shows." },
      ),
    ),
    playModes: Type.Optional(Type.Array(Type.String(), { description: '"local", "engine", "engineVsEngine", "online".' })),
    engineRequirements: Type.Optional(Type.Object({ variant: Type.Optional(Type.String({ description: 'UCI variant name if an external engine supports it (e.g. "chess").' })), standardChessCompatible: Type.Optional(Type.Boolean()) }, { additionalProperties: false })),
    botProfiles: Type.Optional(Ids("bot_profile", "Suggested bots.")),
    tagGroups: Type.Optional(Ids("tag_group", "Tag groups (derived tags) active in this gamemode.")),
    openingBooks: Type.Optional(Ids("opening_book", "Opening books bots use in this gamemode (unless a bot profile names its own).")),
    review: Type.Optional(
      Type.Object(
        {
          disable: Type.Optional(Type.Array(Type.String(), { description: "Built-in review concepts that do not apply here (ids such as \"castling\", \"opposition\", \"isolated-pawn\"; see the engines guide)." })),
          concepts: Type.Optional(Ids("review_concept", "Explanations for this gamemode's own mechanics.")),
        },
        { additionalProperties: false, description: "Game review explanations: which built-in concepts apply and which custom ones to add." },
      ),
    ),
    engineEvaluation: Type.Optional(Type.Unsafe<Record<string, unknown>>({ ...Heuristics, description: "How the built-in engine judges positions in this gamemode (defaults for every bot; a bot profile's own evaluation overrides each value). E.g. a higher contempt where repetitions come easily." })),
    assistance: Type.Optional(
      Type.Object(
        {
          evaluation: Type.Optional(Type.Boolean({ default: false, description: "Show the engine evaluation bar during live games." })),
          moveQuality: Type.Optional(Type.Boolean({ default: false, description: "Show move-quality marks (?!, ?, ??) during live games." })),
          suggestions: Type.Optional(Type.Boolean({ default: false, description: "Show the engine's best moves (arrows) during live games." })),
        },
        { additionalProperties: false, description: "Engine assistance permitted during live games (external help: off unless allowed). Analysis mode (after the game) always permits both; the player's display settings still apply. Engine requests made by the rules themselves are unaffected." },
      ),
    ),
    engineCompatibility: Type.Optional(
      Type.Object(
        {
          allowPartial: Type.Optional(Type.Boolean({ default: true, description: "Engines may analyse/play an approximation of this gamemode when they cannot express every rule (moves are always validated; evaluations are marked approximate)." })),
          pieceApproximations: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Piece type → Betza notation used by Fairy-Stockfish in partial mode (e.g. { \"examples:piece/ghost_rook\": \"R\" })." })),
        },
        { additionalProperties: false },
      ),
    ),
    analysisEngine: Type.Optional(DefinitionRef("engine", { description: "Engine for evaluations, move quality and rule engine requests (default: the strongest compatible bundled engine)." })),
    recommended: Type.Optional(Type.Record(Type.String(), Type.Unsafe<unknown>({}))),
    pieceValues: Type.Optional(
      Type.Array(
        Type.Object(
          {
            pieces: Type.Optional(Type.Object(Selector.properties, { additionalProperties: false, description: "Which pieces (types, tags, owners); all pieces when omitted." })),
            value: Type.Optional(Type.Number({ minimum: 0, description: "Material value these pieces get in this gamemode (replaces the piece's materialValue; 0 = worth nothing, so no AI gains anything by taking it)." })),
            multiplier: Type.Optional(Type.Number({ minimum: 0, description: "Multiplies the value (after value, if both are given)." })),
          },
          { additionalProperties: false },
        ),
        {
          description:
            "Piece values for this gamemode, used everywhere material counts: the built-in engine and bots, analysis and move explanations, material displays and the materialValue fields of expressions. Entries apply in order; effects (materialValue modifiers) apply on top. UCI engines (Stockfish) keep their own values.",
          examples: [[{ pieces: { types: ["standard:piece/queen"] }, value: 12 }, { pieces: { tags: { any: ["pawn"] } }, value: 0 }]],
        },
      ),
    ),
    category: Type.Optional(Type.String({ description: "Where the New game screen lists this gamemode (e.g. \"Classic variants\", \"Fairy pieces\", \"Multiplayer\"). Without it: the pack's gamemodeCategory, else the pack's name.", examples: ["Classic variants", "Fairy pieces", "Multiplayer", "Rule experiments"] })),
    visibility: Type.Optional(Type.Unsafe<unknown>({ "x-phase": 6, description: "Hidden-information rules (interpreted from phase 6)." })),
  },
);


export const rulesetSchema = definitionSchema(
  "ruleset",
  "Ruleset",
  "A reusable collection of keyed rule entries (movement additions/modifiers, promotion, royal safety, filters, end conditions, draw claims, repetition keys, drops, triggers, variables).",
  {
    includes: Type.Optional(Type.Array(CompositionRef("ruleset"), { description: "Rulesets merged before this one." })),
    rules: Type.Array(Primitive("rule"), { description: "Rule entries. Same key = replace; type \"disable\" = remove." }),
    tagGroups: Type.Optional(Ids("tag_group", "Tag groups (derived tags) this ruleset relies on.")),
    cellAppearances: Type.Optional(Ids("cell_appearance", "How cells look in games using this ruleset (terrain, crumbled cells…).")),
  },
);

export const conditionDefSchema = definitionSchema("condition", "Condition", "A reusable, parameterised condition (returns a boolean).", {
  parameters: Type.Optional(Type.Array(Type.Object({ name: Type.String(), type: Type.String({ default: "any" }), required: Type.Optional(Type.Boolean()), default: Type.Optional(Type.Unsafe<unknown>({})), description: Type.Optional(Type.String()) }, { additionalProperties: false }))),
  condition: Type.Unsafe<unknown>({ description: "The condition. Parameters are available as $name (checked with the parameters in scope).", "x-condition-body": true }),
});

export const triggerSchema = definitionSchema("trigger", "Trigger", "Runs actions when an event happens (or at a checkpoint) and its conditions hold.", {
  event: Type.Optional(Type.String({ description: 'Event type, e.g. "piece.captured", "turn.started", "move.after", or a custom event.' })),
  checkpoint: Type.Optional(Type.Union(["gameStart", "gameEnd", "turnStart", "turnEnd", "roundStart", "roundEnd", "afterAction", "beforeAction"].map((x) => Type.Literal(x)))),
  timing: Type.Optional(Type.Union([Type.Literal("before"), Type.Literal("after")])),
  conditions: Type.Optional(Cond("Conditions (a list means all).")),
  actions: Actions("Actions to run."),
  priority: Type.Optional(Type.Integer({ default: 0, description: "Higher runs first." })),
  players: Type.Optional(Type.Array(Type.String(), { description: "Only for events whose acting player is listed (scope)." })),
  activationLimit: Type.Optional(Type.Integer({ minimum: 1 })),
  cooldownPlies: Type.Optional(Type.Integer({ minimum: 1 })),
  every: Type.Optional(Type.Integer({ minimum: 1, description: "Fire on every N-th matching event." })),
  enabled: Type.Optional(Type.Boolean({ default: true })),
  recursive: Type.Optional(Type.Boolean({ default: false })),
  once: Type.Optional(Type.Boolean({ default: false })),
  includeSimulated: Type.Optional(Type.Boolean({ default: false, description: "Also react during legality simulations and searches." })),
});

export const actionDefSchema = definitionSchema("action", "Action", "A reusable, parameterised action sequence (run with { \"type\": \"call\" }).", {
  parameters: Type.Optional(Type.Array(Type.Object({ name: Type.String(), default: Type.Optional(Type.Unsafe<unknown>({})), description: Type.Optional(Type.String()) }, { additionalProperties: false }))),
  actions: Actions("Actions."),
});

const Phase = Type.Object(
  {
    id: Type.String(),
    permits: Type.Optional(Type.Array(Type.Union([Type.Literal("move"), Type.Literal("drop"), Type.Literal("ability"), Type.Literal("pass")]))),
    actionsPerTurn: Type.Optional(Expr("integer", { "x-context": "condition" })),
    simultaneous: Type.Optional(Type.Boolean()),
    conflict: Type.Optional(Type.Union([Type.Literal("firstWins"), Type.Literal("cancelConflicting"), Type.Literal("random")])),
    entryActions: Type.Optional(Actions("Run when the phase starts.")),
    exitActions: Type.Optional(Actions("Run when the phase ends.")),
    automatic: Type.Optional(Actions("Automatic phase: run on entry, then transition.")),
    transitions: Type.Optional(Type.Array(Type.Object({ to: Type.String(), when: Type.Optional(Cond("Condition.")), at: Type.Optional(Type.Union(["afterAction", "turnStart", "turnEnd", "roundEnd", "auto"].map((x) => Type.Literal(x)))) }, { additionalProperties: false }))),
  },
  { additionalProperties: false },
);

export const controlSchema = definitionSchema("control", "Control", "How the game progresses: turn order, first player, actions per turn, phases and transitions.", {
  initialPlayer: Type.Optional(Expr("player|string", { "x-context": "initialization", description: "First player (may be random)." })),
  turnOrder: Type.Optional(Expr("list<player>|list<string>", { "x-context": "initialization", description: "Turn order (default: starting-board order; may be shuffled)." })),
  orderMode: Type.Optional(Type.Union([Type.Literal("fixed"), Type.Literal("reverse"), Type.Literal("randomEachRound")])),
  actionsPerTurn: Type.Optional(Expr("integer", { "x-context": "condition", description: "Actions per turn (evaluated at each turn start)." })),
  skipEliminated: Type.Optional(Type.Boolean({ default: true })),
  sharedTeamTurns: Type.Optional(Type.Boolean({ default: false })),
  initialPhase: Type.Optional(Type.String()),
  phases: Type.Optional(Type.Array(Phase)),
});

export const clockSchema = definitionSchema("clock", "Clock", "A time control.", {
  type: Type.Union(["none", "countdown", "fischer", "delay", "bronstein", "hourglass"].map((x) => Type.Literal(x))),
  initialSeconds: Type.Optional(Type.Number({ minimum: 0 })),
  initialSecondsByPlayer: Type.Optional(Type.Record(Type.String(), Type.Number({ minimum: 0 }), { description: "Asymmetric starting times." })),
  incrementSeconds: Type.Optional(Type.Number({ minimum: 0 })),
  delaySeconds: Type.Optional(Type.Number({ minimum: 0 })),
  incrementOn: Type.Optional(Type.Union([Type.Literal("turnCompleted"), Type.Literal("never")])),
  startOn: Type.Optional(Type.Union([Type.Literal("gameStart"), Type.Literal("firstAction")], { default: "gameStart", description: "When clocks begin to run: at game start, or only once the first action has been committed." })),
  firstActionChargeSeconds: Type.Optional(Type.Number({ minimum: 0, default: 0, description: "With startOn firstAction: time charged to the player who made the first action." })),
  moveLimitSeconds: Type.Optional(Type.Number({ minimum: 0, description: "Per-move time limit." })),
  stages: Type.Optional(Type.Array(Type.Object({ afterMoves: Type.Integer({ minimum: 1 }), addSeconds: Type.Optional(Type.Number()), incrementSeconds: Type.Optional(Type.Number()) }, { additionalProperties: false }))),
  shared: Type.Optional(Type.Union([Type.Literal("player"), Type.Literal("team")], { default: "player" })),
  pauseDuring: Type.Optional(Type.Object({ choices: Type.Optional(Type.Boolean()), animations: Type.Optional(Type.Boolean()), engine: Type.Optional(Type.Boolean()), disconnection: Type.Optional(Type.Boolean()) }, { additionalProperties: false })),
  displayPrecision: Type.Optional(Type.Union([Type.Literal("auto"), Type.Literal("seconds"), Type.Literal("tenths"), Type.Literal("hundredths")])),
});

/**
 * What a visual looks like (spec §42 Phase 7A fixes: visual feedback from content packs). Shared by
 * visual definitions, the showVisual action (as overrides) and effect/ability visuals. Visuals only
 * show committed outcomes: they never change the game, never run in simulations or engine searches,
 * and are filtered by hidden information.
 */
export const VISUAL_SPEC_PROPS = {
  style: Type.Optional(
    Type.Union(
      [
        Type.Literal("burst", { title: "Burst of particles", description: "Particles flying out from each target (explosions, sparkles)." }),
        Type.Literal("highlight", { title: "Highlight", description: "Glowing cells or pieces (with an animation: pulse, appear, fade)." }),
        Type.Literal("projectile", { title: "Projectile", description: "Something flying from `from` to `to` (shots, throws)." }),
        Type.Literal("image", { title: "Image", description: "A picture (asset, SVG or animated GIF) shown on each target." }),
        Type.Literal("text", { title: "Floating text", description: "Short text rising from each target (\"+3\", \"Frozen!\")." }),
        Type.Literal("popup", { title: "Pop-up", description: "A card over the board with a title, text and picture; the targets are highlighted too." }),
        Type.Literal("flip", { title: "Coin flip", description: "A coin (or any two-or-more-faced token) spinning and landing on `result`." }),
        Type.Literal("ripple", { title: "Ripple", description: "Expanding rings from each target." }),
      ],
      { default: "highlight", description: "Kind of visual." },
    ),
  ),
  title: Type.Optional(Type.String({ description: "Title (pop-ups and coin flips)." })),
  text: Type.Optional(Type.String({ description: "Text (pop-ups and floating text). The showVisual action can compute it (e.g. with format)." })),
  color: Type.Optional(Type.String({ "x-color": true, description: "Main colour (any CSS colour)." })),
  colors: Type.Optional(Type.Array(Type.String({ "x-color": true }), { description: "Several colours (particles pick among them)." })),
  asset: Type.Optional(DefinitionRef("asset", { description: "Picture: an image, an SVG or an animated GIF (images, projectiles, pop-ups, particles)." })),
  size: Type.Optional(Type.Number({ minimum: 0.05, maximum: 8, default: 1, description: "Size in cells." })),
  durationMs: Type.Optional(Type.Integer({ minimum: 50, maximum: 60000, default: 900, description: "How long it shows. Pop-ups and coin flips stay at least long enough to read their text (players can lengthen that in the settings); particles, projectiles and other effects use exactly this." })),
  untilDismissed: Type.Optional(Type.Boolean({ default: false, description: "Pop-ups and coin flips stay until the player closes them (other visuals ignore it). Play is never blocked." })),
  delayMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 10000, default: 0, description: "Wait before it starts (e.g. after the move animation)." })),
  count: Type.Optional(Type.Integer({ minimum: 1, maximum: 120, default: 18, description: "Number of particles (burst)." })),
  spread: Type.Optional(Type.Number({ minimum: 0.1, maximum: 6, default: 1.2, description: "How far particles fly, in cells (burst, ripple)." })),
  shape: Type.Optional(Type.Union(["circle", "square", "star", "spark"].map((x) => Type.Literal(x)), { default: "circle", description: "Particle shape (burst)." })),
  animation: Type.Optional(Type.Union(["pulse", "appear", "fade", "spin", "bounce", "none"].map((x) => Type.Literal(x)), { description: "How a highlight or an image moves." })),
  arc: Type.Optional(Type.Number({ minimum: 0, maximum: 4, default: 0.3, description: "Height of a projectile's arc, in cells (0 = straight)." })),
  position: Type.Optional(Type.Union(["center", "top", "bottom"].map((x) => Type.Literal(x)), { default: "center", description: "Where a pop-up or coin flip appears over the board." })),
  faces: Type.Optional(
    Type.Array(
      Type.Object(
        {
          value: Type.Unknown({ description: "The result this face stands for (e.g. a player id); matched against `result`.", examples: ["white"] }),
          label: Type.Optional(Type.String({ description: "Text on the face." })),
          color: Type.Optional(Type.String({ "x-color": true, description: "Face colour." })),
          textColor: Type.Optional(Type.String({ "x-color": true, description: "Text colour." })),
          asset: Type.Optional(DefinitionRef("asset", { description: "Picture on the face." })),
        },
        { additionalProperties: false },
      ),
      { description: "Faces of a coin flip (two or more)." },
    ),
  ),
  sound: Type.Optional(Type.String({ description: "Sound to play with it (a sound-set key such as capture, notify, check, or an asset)." })),
};

export const effectSchema = definitionSchema("effect", "Effect", "A temporary or permanent status modifier.", {
  target: Type.Union(["piece", "cell", "player", "team", "game", "any"].map((x) => Type.Literal(x))),
  duration: Type.Optional(Type.Object({ unit: Type.Union(["permanent", "turns", "ownerTurns", "rounds", "plies", "activations", "ms", "counter"].map((x) => Type.Literal(x))), amount: Type.Optional(Expr("integer", { "x-context": "condition" })) }, { additionalProperties: false })),
  stacking: Type.Optional(Type.Union(["refresh", "stack", "ignore", "replace"].map((x) => Type.Literal(x)))),
  visual: Type.Optional(Type.Union([DefinitionRef("visual"), Type.Object(VISUAL_SPEC_PROPS, { additionalProperties: false })], { description: "Shown on the target when the effect is applied (a visual definition or one written here)." })),
  cellAppearance: Type.Optional(DefinitionRef("cell_appearance", { description: "How a cell looks while this effect is on it." })),
  maxStacks: Type.Optional(Type.Integer({ minimum: 1 })),
  priority: Type.Optional(Type.Integer()),
  conditions: Type.Optional(Cond("Active only while true.")),
  removeWhen: Type.Optional(Cond("Removed when true (checked after actions and at turn ends).")),
  expireOn: Type.Optional(Type.Array(Type.String(), { description: "Event types that remove the effect from their target." })),
  onApply: Type.Optional(Actions("Run when applied.")),
  onExpire: Type.Optional(Actions("Run when it ends.")),
  modifiers: Type.Optional(Type.Array(Primitive("modifier"), { description: "What the effect changes while active (each type has its own options).", default: [] })),
  icon: Type.Optional(IconRef("on buttons and badges")),
  visibility: Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("owner"), Type.Literal("none")])),
});

export const abilitySchema = definitionSchema("ability", "Ability", "A special action available to players or pieces.", {
  interaction: Type.Optional(
    Type.Object(
      {
        input: Type.Union([Type.Literal("button"), Type.Literal("secondary"), Type.Literal("self"), Type.Literal("primary")], { default: "button", description: "button: the ability bar (default); self: right-click / long-press the piece that has it (abilities without targets); secondary: select the piece, then right-click / long-press the target; primary: select the piece, then click the target." }),
        label: Type.Optional(Type.String({ description: "Short name in hints and choices." })),
        hint: Type.Optional(Type.String({ description: "Hint shown while the piece is selected." })),
        icon: Type.Optional(Type.String({ description: "Emoji or symbol for hints and markers." })),
      },
      { additionalProperties: false, description: "Using the ability on the board itself (for abilities of pieces), besides the ability bar." },
    ),
  ),
  visual: Type.Optional(Type.Union([DefinitionRef("visual"), Type.Object(VISUAL_SPEC_PROPS, { additionalProperties: false })], { description: "Shown on the piece (or the first target) when the ability is used." })),
  icon: Type.Optional(IconRef("on buttons and badges")),
  activation: Type.Optional(Cond("Available only when true (bindings $player, $source).")),
  targets: Type.Optional(Type.Array(Type.Object({ name: Type.String(), kind: Type.Union(["piece", "cell", "player", "direction", "option"].map((x) => Type.Literal(x))), from: Expr("list<any>", { "x-context": "condition" }), filter: Type.Optional(Cond("Bindings: $candidate and earlier targets.")) }, { additionalProperties: false }))),
  cost: Type.Optional(Type.Array(Type.Object({ scope: Type.Union([Type.Literal("player"), Type.Literal("piece")]), key: Type.String(), amount: Expr("number", { "x-context": "condition" }) }, { additionalProperties: false }))),
  cooldownTurns: Type.Optional(Type.Integer({ minimum: 1 })),
  maxUses: Type.Optional(Type.Integer({ minimum: 1 })),
  phases: Type.Optional(Type.Array(Type.String())),
  consumesTurn: Type.Optional(Type.Boolean({ default: true, description: "false: usable alongside normal movement." })),
  actions: Actions("Actions run on activation (targets bound by name)."),
});

export const notationSchema = definitionSchema("notation", "Notation", "Move notation and FEN mapping.", {
  pieceSymbols: Type.Optional(Type.Record(Type.String(), Type.String())),
  omitSymbolTags: Type.Optional(Type.Array(Type.String())),
  captureMark: Type.Optional(Type.String()),
  promotionPrefix: Type.Optional(Type.String()),
  checkMark: Type.Optional(Type.String()),
  mateMark: Type.Optional(Type.String()),
  dropMark: Type.Optional(Type.String()),
  fen: Type.Optional(
    Type.Object(
      {
        pieces: Type.Record(Type.String({ pattern: "^[A-Za-z]$" }), DefinitionRef("piece"), { description: "Letter → piece type; uppercase = first player, lowercase = second player." }),
        players: Type.Tuple([Type.String(), Type.String()]),
        sideToMove: Type.Record(Type.String(), Type.String(), { description: 'FEN side letter → player, e.g. { "w": "white" }.' }),
        castlingPartnerTag: Type.Optional(Type.String()),
        royalTag: Type.Optional(Type.String()),
        enPassantVariable: Type.Optional(Type.String()),
        halfmoveVariable: Type.Optional(Type.String()),
      },
      { additionalProperties: false },
    ),
  ),
});

const Color = (d: string) => Type.Optional(Type.String({ description: d }));
export const themeSchema = definitionSchema("theme", "Theme", "Board and interface colours (spec §29); the play screen lists every valid theme.", {
  board: Type.Object(
    {
      light: Type.String({ description: "Light square colour." }),
      dark: Type.String({ description: "Dark square colour." }),
      coordinates: Color("Coordinate label colour (defaults to the opposite square colour)."),
      lastMove: Color("Highlight for the last move's cells."),
      selected: Color("Selected piece cell."),
      check: Color("Royal piece in check."),
      legalDot: Color("Legal destination marker."),
      capture: Color("Capture ring."),
      premove: Color("Premove highlight."),
      arrow: Color("Default arrow colour."),
      markers: Type.Optional(Type.Array(Type.String(), { description: "Right-click highlight colours (plain, shift, ctrl, alt)." })),
      hole: Color("Colour of nonexistent cells (default: transparent)."),
      texture: Type.Optional(DefinitionRef("asset", { description: "Image drawn over the board squares." })),
      textureOpacity: Type.Optional(Type.Number({ minimum: 0, maximum: 1, default: 0.35 })),
      terrain: Type.Optional(Type.Record(Type.String(), DefinitionRef("asset"), { description: "Cell terrain name → image drawn on such cells." })),
      blocked: Color("Colour of blocked cells."),
    },
    { additionalProperties: false },
  ),
  ui: Type.Optional(
    Type.Object(
      { backgroundImage: Type.Optional(DefinitionRef("asset", { description: "Window background image." })), font: Type.Optional(Type.String({ description: "CSS font-family for the interface." })), background: Color("Window background."), panel: Color("Panels."), panelAlt: Color("Secondary panels."), text: Color("Main text."), muted: Color("Secondary text."), accent: Color("Primary buttons."), danger: Color("Destructive actions.") },
      { additionalProperties: false },
    ),
  ),
  sounds: Type.Optional(Type.Record(Type.String(), DefinitionRef("asset"), { description: "Sound cue (move, capture, check, castle, promote, start, end, lowTime, illegal, ability, notify, premove) → sound asset id." })),
  music: Type.Optional(DefinitionRef("asset", { description: "Sound looped as background music (music volume setting)." })),
  pieceStyle: Type.Optional(Type.Object({ light: Color("Fill of first-player pieces."), dark: Color("Fill of second-player pieces."), outline: Color("Outline colour.") }, { additionalProperties: false })),
});

export const tagGroupSchema = definitionSchema(
  "tag_group",
  "Tag group",
  "A reusable tag selector that names a derived tag: every piece type whose tags satisfy `match` also carries `tag` in games that include the group (through a ruleset's or gamemode's tagGroups). Example: castling_partner = any of [rook].",
  {
    tag: Type.String({ pattern: "^[a-z0-9_:-]+$", description: "The derived tag, e.g. \"castling_partner\" or \"mypack:flyer\"." }),
    match: Type.Unsafe<unknown>({ ...TAG_MATCH_SCHEMA }),
  },
);

export const openingBookSchema = definitionSchema(
  "opening_book",
  "Opening book",
  "Weighted opening lines in the gamemode's notation (SAN). Bots follow a line while the game matches it, choosing among continuations by weight with the game's seeded randomness.",
  {
    gamemodes: Type.Array(DefinitionRef("gamemode"), { minItems: 1, description: "Gamemodes the lines are valid for." }),
    lines: Type.Array(
      Type.Object(
        {
          moves: Type.String({ minLength: 1, description: 'Space-separated SAN moves from the start, e.g. "e4 e5 Nf3 Nc6 Bb5".' }),
          weight: Type.Optional(Type.Number({ minimum: 0, default: 1, description: "Relative frequency." })),
          name: Type.Optional(Type.String({ description: 'Opening and variation, e.g. "Ruy Lopez, Closed" (the explorer names branches by the common part).' })),
          eco: Type.Optional(Type.String({ description: "Classification code, e.g. \"C84\"." })),
          ideas: Type.Optional(Type.String({ description: "Typical plans of this line (shown in the opening explorer)." })),
        },
        { additionalProperties: false },
      ),
      { minItems: 1 },
    ),
  },
);

const ReviewCategory = Type.Union(["result", "tactic", "material", "strategy", "endgame", "opening", "rules"].map((c) => Type.Literal(c)), { default: "rules" });

export const reviewConceptSchema = definitionSchema(
  "review_concept",
  "Review concept",
  "An explanation the game review gives for moves of a gamemode — for custom mechanics, abilities and pieces the built-in concepts do not know. A gamemode lists its concepts under review.concepts (a gamemode extension can add them too).",
  {
    category: Type.Optional(ReviewCategory),
    when: Type.Object(
      {
        actionTags: Type.Optional(Type.Array(Type.String(), { description: "Every tag must be on the action (e.g. \"promotion\", \"castling\", a custom action tag)." })),
        abilities: Type.Optional(Type.Array(DefinitionRef("ability"), { description: "The move uses one of these abilities." })),
        pieceTypes: Type.Optional(Type.Array(DefinitionRef("piece"), { description: "The moving piece is one of these types." })),
        pieceTags: Type.Optional(Type.Array(Type.String(), { description: "The moving piece has every one of these tags." })),
        captures: Type.Optional(Type.Boolean({ description: "true: only captures; false: only non-captures." })),
        check: Type.Optional(Type.Boolean({ description: "true: only checking moves." })),
      },
      { additionalProperties: false, description: "When the explanation applies (all given criteria must hold; at least one is required)." },
    ),
    text: Type.String({ minLength: 1, description: "One sentence. {piece}, {san}, {from}, {to} and {ability} are replaced." }),
    weight: Type.Optional(Type.Integer({ minimum: 0, maximum: 100, default: 40, description: "Importance against the other findings (the summary shows the highest)." })),
  },
);

export const gamemodeExtensionSchema = definitionSchema(
  "gamemode_extension",
  "Gamemode extension",
  "Extends existing gamemodes from another pack without changing them: adds compatible options (clocks, starting boards, bots, opening books, review concepts), or rules the player can switch on when starting a game. Games keep the extended rules they started with.",
  {
    extends: Type.Array(DefinitionRef("gamemode"), { minItems: 1, description: "Gamemodes this extends (the pack must declare a dependency on their packs)." }),
    mode: Type.Union(
      [
        Type.Literal("addition", { title: "Adds options", description: "Always available while the pack is enabled: new choices only (e.g. a clock in the time-control list). The rules do not change unless the player picks the new option." }),
        Type.Literal("option", { title: "Optional extension", description: "Offered as a switch when starting the gamemode; its rulesets, triggers, effects and abilities apply only when switched on." }),
        Type.Literal("override", { title: "Changes the rules", description: "Like an optional extension, but its rule entries replace the gamemode's own (later rule entries with the same key win). Marked as a rule change at setup." }),
      ],
      { default: "addition" },
    ),
    enabledByDefault: Type.Optional(Type.Boolean({ default: false, description: "Optional extensions / rule changes: switched on by default at setup." })),
    adds: Type.Optional(
      Type.Object(
        {
          clocks: Type.Optional(Ids("clock", "Time controls added to the gamemode's list.")),
          startingBoards: Type.Optional(Ids("starting_board", "Starting boards added to the gamemode's list (same players).")),
          botProfiles: Type.Optional(Ids("bot_profile", "Bots suggested for the gamemode.")),
          openingBooks: Type.Optional(Ids("opening_book", "Opening books for bots and the review.")),
          reviewConcepts: Type.Optional(Ids("review_concept", "Review explanations for the gamemode's moves.")),
          rulesets: Type.Optional(Ids("ruleset", "Rulesets appended after the gamemode's own (option / override only).")),
          triggers: Type.Optional(Ids("trigger", "Triggers added (option / override only).")),
          effects: Type.Optional(Ids("effect", "Effects added (option / override only).")),
          abilities: Type.Optional(Ids("ability", "Abilities added (option / override only).")),
          cellAppearances: Type.Optional(Ids("cell_appearance", "Cell appearances added.")),
          parameters: Type.Optional(Type.Array(Parameter, { description: "Settings added to the setup screen (option / override only)." })),
        },
        { additionalProperties: false, description: "What the extension adds to each gamemode it extends." },
      ),
    ),
    defaultClock: Type.Optional(DefinitionRef("clock", { description: "Becomes the gamemode's default time control while this extension applies (optional)." })),
    requires: Type.Optional(Ids("gamemode_extension", "Other extensions this one needs (switched on together).")),
    conflicts: Type.Optional(Ids("gamemode_extension", "Extensions that cannot be used together with this one.")),
  },
);

export const assetSchema = definitionSchema("asset", "Asset", "An image or sound used by pieces, effects and themes. Inline SVG/data or a file inside the pack.", {
  type: Type.Union([Type.Literal("svg"), Type.Literal("image"), Type.Literal("sound")]),
  data: Type.Optional(Type.String({ description: "Inline SVG markup (type svg) or a data: URL." })),
  file: Type.Optional(Type.String({ description: "Pack-relative file path (desktop app)." })),
  viewBox: Type.Optional(Type.String({ description: "viewBox for inline SVG fragments, default \"0 0 100 100\"." })),
  recolor: Type.Optional(Type.Boolean({ default: true, description: "Replace currentColor with the owner's colour." })),
});

export const glyphSchema = definitionSchema(
  "glyph",
  "Piece shape",
  "A recolourable piece drawing, like the built-in king or pawn: one drawing for light colours and one for dark colours, with colour slots {B} (body, the player's fill), {L} (outline) and {D} (inner detail lines). Pieces use it through appearance.glyph and take each player's piece colours and light/dark choice. Create one from a white and a black picture (or one picture) in the editor.",
  {
    viewBox: Type.Optional(Type.String({ default: "0 0 45 45", description: "Coordinate box of the drawings (the built-in shapes use \"0 0 45 45\")." })),
    light: Type.String({ minLength: 1, "x-glyph-markup": true, description: "SVG markup used for light piece colours (e.g. White), with {B}, {L} and {D} where the colours go." }),
    dark: Type.Optional(Type.String({ minLength: 1, "x-glyph-markup": true, description: "SVG markup for dark piece colours (e.g. Black); absent: the light drawing with its outline lines drawn in the detail colour." })),
    palette: Type.Optional(
      Type.Object(
        {
          white: Type.Optional(Type.Object({ fill: Type.Optional(Color("Body.")), outline: Type.Optional(Color("Outline.")), detail: Type.Optional(Color("Inner lines.")) }, { additionalProperties: false, description: "Colours replacing the default white (a near-white piece colour from the theme)." })),
          black: Type.Optional(Type.Object({ fill: Type.Optional(Color("Body.")), outline: Type.Optional(Color("Outline.")), detail: Type.Optional(Color("Inner lines.")) }, { additionalProperties: false, description: "Colours replacing the default black (a near-black piece colour from the theme)." })),
          outline: Type.Optional(Color("Outline for other colours (players' own colours).")),
        },
        { additionalProperties: false, description: "The drawing's own colours for the default white and black (a piece set's look). Colours set by a player, a piece or an effect always win." },
      ),
    ),
    source: Type.Optional(
      Type.Object(
        {
          light: Type.Optional(Type.String({ "x-ref": { kind: "asset" }, description: "Picture the light drawing was made from." })),
          dark: Type.Optional(Type.String({ "x-ref": { kind: "asset" }, description: "Picture the dark drawing was made from." })),
          detail: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Detail level used when tracing (0 = smoothest, 1 = most detail)." })),
          threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Brightness splitting body from lines (0–1; absent = automatic)." })),
        },
        { additionalProperties: false, description: "The pictures the drawings were traced from, to trace them again." },
      ),
    ),
  },
);

export const visualSchema = definitionSchema(
  "visual",
  "Visual",
  "A reusable visual (particles, highlight, projectile, image, floating text, pop-up, coin flip, ripple). Shown with the showVisual action (from triggers, actions, movement rules' onExecute, abilities) or by effects (`visual`). Visuals show what happened; they never change the game.",
  VISUAL_SPEC_PROPS,
);

// ───────────────────────────── cell appearances ─────────────────────────────

const CELL_PATTERNS = ["none", "cracks", "rubble", "water", "reeds", "mud", "dots", "stripes", "hatch", "grid", "ice", "lava", "glow"] as const;
/** How a cell looks (shared by cell appearance definitions). */
export const CELL_LOOK_PROPS = {
  layer: Type.Optional(Type.Union([Type.Literal("base", { title: "Replace the square", description: "Drawn instead of the light/dark square colour." }), Type.Literal("overlay", { title: "Over the square", description: "Drawn over the square (and its terrain image), under the pieces." })], { default: "overlay", description: "Whether it replaces the square or is drawn over it." })),
  color: Type.Optional(Type.String({ "x-color": true, description: "Fill colour (any CSS colour)." })),
  opacity: Type.Optional(Type.Number({ minimum: 0, maximum: 1, default: 0.85, description: "Opacity of the fill and pattern (multiplied by the intensity)." })),
  pattern: Type.Optional(Type.Union(CELL_PATTERNS.map((x) => Type.Literal(x)), { default: "none", description: "A drawn texture: cracks, rubble (fewer stones as the intensity falls), water, reeds, mud, dots, stripes, hatch, grid, ice, lava, glow." })),
  patternColor: Type.Optional(Type.String({ "x-color": true, description: "Colour of the pattern (default: a darker shade of the fill)." })),
  asset: Type.Optional(DefinitionRef("asset", { description: "An image, SVG or animated GIF drawn on the cell." })),
  assetOpacity: Type.Optional(Type.Number({ minimum: 0, maximum: 1, default: 1 })),
  border: Type.Optional(Type.Object({ color: Type.String({ "x-color": true }), width: Type.Optional(Type.Number({ minimum: 0, maximum: 0.5, default: 0.06, description: "In cells." })), dashed: Type.Optional(Type.Boolean()) }, { additionalProperties: false, description: "An outline inside the cell." })),
  icon: Type.Optional(Type.String({ maxLength: 4, description: "A small symbol or emoji in the cell's corner (e.g. ⛔)." })),
  animation: Type.Optional(Type.Union(["none", "pulse", "shimmer", "flow"].map((x) => Type.Literal(x)), { default: "none", description: "A gentle looping animation (none when players reduce motion)." })),
};

export const cellAppearanceSchema = definitionSchema(
  "cell_appearance",
  "Cell appearance",
  "How cells look while they match: terrain (swamps, ice), cell tags, effects on the cell, temporarily inaccessible cells (crumbled), or any condition. List it in a gamemode's, ruleset's or board's cellAppearances, or as an effect's cellAppearance. It follows the game state (replays, previews and online games show the same), fades in and out, and can weaken with an intensity (e.g. a crumbled cell restoring). It never changes the rules.",
  {
    match: Type.Optional(
      Type.Object(
        {
          terrain: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())], { description: "Cells with this terrain (or one of these)." })),
          tags: Type.Optional(Type.Unsafe<unknown>({ ...TAG_MATCH_SCHEMA, description: "Cells whose tags match." })),
          effects: Type.Optional(Type.Array(DefinitionRef("effect"), { description: "Cells with one of these effects active." })),
          inaccessible: Type.Optional(Type.Boolean({ description: "Cells that are temporarily inaccessible (setCellInaccessible), or (false) the others." })),
          blocked: Type.Optional(Type.Boolean({ description: "Blocked cells (or, false, unblocked ones)." })),
          cells: Type.Optional(Type.Array(Type.String(), { description: "These cells (by id)." })),
        },
        { additionalProperties: false, description: "Which cells it applies to (all given filters must hold). Without match and when, it applies to no cell unless an effect on the cell names it." },
      ),
    ),
    when: Type.Optional(Cond("Applies only while true (bindings: $cell, $state, $params, $viewer = the player looking or null).", "cellAppearance")),
    intensity: Type.Optional(Expr("number", { "x-context": "cellAppearance", default: 1, description: "0–1, recomputed after every action: lower is fainter (and, for rubble, fewer stones), e.g. \"$cell.inaccessibleFraction\" for a crumbled cell restoring.", examples: ["$cell.inaccessibleFraction"] })),
    label: Type.Optional(Expr("string", { "x-context": "cellAppearance", description: "Shown when pointing at the cell and read by screen readers (may be computed, e.g. with format).", examples: ["Swamp: a piece that stops here is stuck for a turn"] })),
    ...CELL_LOOK_PROPS,
    transition: Type.Optional(Type.Object({ appearMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 10000, default: 500 })), disappearMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 10000, default: 900, description: "Fade-out when the cell stops matching (e.g. restored)." })), changeMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 10000, default: 600, description: "Smoothing when the intensity changes." })) }, { additionalProperties: false, description: "How it fades in, out and between intensities (instant when players turn animations off)." })),
    priority: Type.Optional(Type.Integer({ default: 0, description: "Higher is drawn on top (and wins for base layers)." })),
  },
);

const Limits = Type.Object(
  {
    depth: Type.Optional(Type.Integer({ minimum: 1, maximum: 64, description: "Search depth in plies." })),
    timeMs: Type.Optional(Type.Integer({ minimum: 10, maximum: 600000, description: "Time per move in milliseconds." })),
    nodes: Type.Optional(Type.Integer({ minimum: 1, description: "Node budget." })),
  },
  { additionalProperties: false },
);


export const engineSchema = definitionSchema("engine", "Engine provider", "An analysis/search provider (spec §26): the built-in generic engine or an external UCI engine such as Stockfish or Fairy-Stockfish, with the rules it is authoritative for.", {
  provider: Type.Union([Type.Literal("generic"), Type.Literal("uci")], { description: "generic: the application's own search over its legal actions; uci: an external engine speaking UCI." }),
  icon: Type.Optional(IconRef("shown with the engine")),
  uci: Type.Optional(
    Type.Object(
      {
        binary: Type.String({ description: 'Engine build to load: "stockfish-lite" or "fairy-stockfish".' }),
        chess960Option: Type.Optional(Type.Boolean({ description: "Send UCI_Chess960 for gamemodes listed in chess960Gamemodes." })),
        chess960Gamemodes: Type.Optional(Type.Array(Type.String())),
        variants: Type.Optional(Type.Union([Type.Literal("fairy")], { description: "fairy: translate compatible gamemodes into a Fairy-Stockfish variant configuration (variants.ini)." })),
        eloOptions: Type.Optional(Type.Object({ limit: Type.String(), elo: Type.String(), min: Type.Integer(), max: Type.Integer() }, { additionalProperties: false, description: "Engine-supported Elo limiting (e.g. UCI_LimitStrength/UCI_Elo 1320–3190)." })),
        options: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean()]), { description: "Extra UCI options set once (e.g. Threads, Hash)." })),
      },
      { additionalProperties: false },
    ),
  ),
  strength: Type.Optional(
    Type.Object(
      {
        offered: Type.Optional(Type.Object({ min: Type.Integer({ minimum: 0 }), max: Type.Integer({ maximum: 4000 }) }, { additionalProperties: false, description: "Elo values offered to players. Outside the engine's native range (eloOptions) strength is estimated by the policy below and labelled as such." })),
        below: Type.Optional(
          Type.Object(
            {
              strategy: Type.Optional(Type.Union([Type.Literal("weightedEval"), Type.Literal("best")])),
              temperature: Type.Optional(Type.Tuple([Type.Number(), Type.Number()], { description: "weightedEval temperature (pawns) at the native minimum and at offered.min." })),
              maxMistakeRate: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Random-move probability at offered.min (0 at the native minimum)." })),
              exponent: Type.Optional(Type.Number({ minimum: 0.1, default: 2, description: "Curve shape: weakening grows as (distance below the native minimum / offered range)^exponent." })),
            },
            { additionalProperties: false },
          ),
        ),
        above: Type.Optional(Type.Object({ timeMs: Type.Optional(Type.Tuple([Type.Integer(), Type.Integer()], { description: "Full-strength move time at the native maximum and at offered.max." })) }, { additionalProperties: false })),
        model: Type.Optional(
          Type.Array(
            Type.Object(
              {
                elo: Type.Integer({ minimum: 0, maximum: 4000 }),
                depth: Type.Optional(Type.Integer({ minimum: 1, description: "Search depth (plies)." })),
                timeMs: Type.Optional(Type.Integer({ minimum: 10, description: "Time per move." })),
                quiescence: Type.Optional(Type.Integer({ minimum: 0, description: "Capture search at the horizon (0: hanging pieces are not seen)." })),
                mistakeRate: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Chance of a deliberate mistake per move." })),
                mistakeTemperature: Type.Optional(Type.Number({ minimum: 0.05, description: "How costly mistakes are (pawns): higher picks worse moves more often." })),
              },
              { additionalProperties: false },
            ),
            { minItems: 1, description: "Engines without native Elo limiting: settings at anchor Elo values, interpolated in between. Players choose an approximate Elo between the first and last anchor; the last is full strength." },
          ),
        ),
        calibrated: Type.Optional(Type.Object({ min: Type.Integer(), max: Type.Integer() }, { additionalProperties: false, description: "Elo values backed by benchmark measurements (labelled calibrated; others are labelled estimated)." })),
        approximateDownTo: Type.Optional(Type.Integer({ minimum: 0, description: "Legacy: same as offered.min." })),
        maxMistakeRate: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Legacy: same as below.maxMistakeRate." })),
      },
      { additionalProperties: false, description: "How requested Elo maps onto the engine (spec §27 R27.40–R27.41)." },
    ),
  ),
  capabilities: Type.Object(
    {
      evaluate: Type.Boolean({ default: true }),
      multiPV: Type.Integer({ minimum: 1, default: 1, description: "Most ranked moves returned per search." }),
      limits: Type.Array(Type.Union([Type.Literal("depth"), Type.Literal("timeMs"), Type.Literal("nodes")])),
      nonMovementActions: Type.Boolean({ default: false, description: "Can choose drops, abilities, passes." }),
    },
    { additionalProperties: false },
  ),
  compatibility: Type.Object(
    {
      anyGamemode: Type.Optional(Type.Boolean({ description: "Works for every gamemode (generic engines)." })),
      gamemodes: Type.Optional(Type.Array(DefinitionRef("gamemode"), { description: "Gamemodes whose rules the engine implements exactly." })),
      boards: Type.Optional(Type.Array(DefinitionRef("board"), { description: "Boards it understands." })),
      pieceTypes: Type.Optional(Type.Array(DefinitionRef("piece"), { description: "The only piece types it understands." })),
      requiresFen: Type.Optional(Type.Boolean({ description: "Positions must be expressible as FEN." })),
      rulesets: Type.Optional(Type.Array(DefinitionRef("ruleset"), { description: "The gamemode must use exactly these rulesets (the rules the engine implements)." })),
      translator: Type.Optional(Type.Union([Type.Literal("fairy")], { description: "Compatibility is decided by translating the gamemode (fairy: Fairy-Stockfish variants.ini); untranslatable rules are reported." })),
    },
    { additionalProperties: false },
  ),
  defaultLimits: Type.Optional(Limits),
  heuristics: Type.Optional(Heuristics),
});

const StrategyNames = ["best", "nthBest", "random", "randomTopN", "randomWorstN", "weightedRank", "weightedEval", "weighted", "targetEval", "matchQuality", "captureHighest", "preference", "condition"];

export const botProfileSchema = definitionSchema("bot_profile", "Bot profile", "How a bot uses an engine (spec §27): strength (approximate Elo), limits, move selection, dynamic strength and personality.", {
  engine: DefinitionRef("engine"),
  icon: Type.Optional(IconRef("shown in the player list and player bar")),
  avatar: Type.Optional(DefinitionRef("asset")),
  category: Type.Optional(Type.Union([Type.Literal("engine"), Type.Literal("challenge"), Type.Literal("casual")], { description: "Grouping in the setup screen." })),
  adjustable: Type.Optional(Type.Boolean({ default: true, description: "The play setup may change the strength." })),
  targetElo: Type.Optional(Type.Integer({ description: "Initial target Elo. An approximate, requested strength, never a measured rating." })),
  maxStrength: Type.Optional(Type.Boolean({ description: "Start at full strength." })),
  limits: Type.Optional(Limits),
  selection: Type.Optional(
    Type.Object(
      {
        strategy: Type.Union(StrategyNames.map((x) => Type.Literal(x)), { default: "best", description: "best · nthBest (n) · random · randomTopN (n) · randomWorstN (n) · weightedRank (temperature) · weightedEval (temperature, pawns) · targetEval (target cp; 0 = equalizer) · matchQuality (imitate the opponent's last move quality) · captureHighest · preference (expression) · condition (filter)." }),
        n: Type.Optional(Type.Integer({ minimum: 1, description: "nthBest: which rank (2 = second best); randomTopN/randomWorstN: how many." })),
        temperature: Type.Optional(Type.Number({ minimum: 0.01 })),
        target: Type.Optional(Type.Number({ description: "targetEval: centipawns from the bot's view (0 = equal)." })),
        preference: Type.Optional(Expr("number", { "x-context": "condition", description: "preference: score per candidate ($action, $piece, $destination, $player); added × preferenceWeight." })),
        preferenceWeight: Type.Optional(Type.Number({ description: "Centipawns per preference unit (default 100)." })),
        condition: Type.Optional(Type.Unsafe<unknown>({ "x-condition": true, "x-context": "condition", description: "condition: only actions satisfying it ($action, $piece, $destination, $player); otherwise the best action." })),
        mistake: Type.Optional(Type.Union([Type.Literal("random"), Type.Literal("worst"), Type.Literal("secondBest")], { description: "What a deliberate mistake (randomness) plays." })),
      },
      { additionalProperties: false },
    ),
  ),
  randomness: Type.Optional(Type.Number({ minimum: 0, maximum: 1, description: "Chance of a deliberate mistake on any move." })),
  evaluation: Type.Optional(Heuristics),
  dynamic: Type.Optional(
    Type.Object(
      {
        targetElo: Type.Optional(Expr("any", { "x-context": "bot", description: "Elo (or \"max\") recomputed before every move. Bindings: $player (the bot), $opponent, $evaluation (cp, bot's view), $state." })),
        randomness: Type.Optional(Expr("number", { "x-context": "bot" })),
        depth: Type.Optional(Expr("number", { "x-context": "bot" })),
        timeMs: Type.Optional(Expr("number", { "x-context": "bot" })),
        nodes: Type.Optional(Expr("number", { "x-context": "bot" })),
      },
      { additionalProperties: false, description: "Dynamic strength (R27.17/R27.38). Rules can also change the player's engine variables with setEngineSettings." },
    ),
  ),
  candidateGroups: Type.Optional(Type.Array(Type.Object({ pieces: Selector, limits: Type.Optional(Limits) }, { additionalProperties: false }), { description: "Piece-specific search settings: actions of matching pieces are searched with these limits." })),
  openings: Type.Optional(
    Type.Union([
      Type.Literal(false),
      Type.Object(
        {
          books: Type.Optional(Type.Array(DefinitionRef("opening_book"), { description: "Books to use (default: every book listing the gamemode)." })),
          useBooks: Type.Optional(Type.Boolean({ default: true })),
          plies: Type.Optional(Type.Integer({ minimum: 0, maximum: 40, default: 8, description: "Variety window: during the first plies, without a book move, choose randomly among moves within `tolerance` of the best." })),
          tolerance: Type.Optional(Type.Integer({ minimum: 0, maximum: 300, default: 25, description: "Centipawns." })),
        },
        { additionalProperties: false },
      ),
    ], { description: "Opening variety (default on). false: always play the engine's own first choice." }),
  ),
  personality: Type.Optional(Type.Object({ thinkDelayMs: Type.Optional(Type.Integer({ minimum: 0, description: "Minimum time before the bot moves." })) }, { additionalProperties: false })),
  compatibleGamemodes: Type.Optional(Type.Array(DefinitionRef("gamemode"))),
  information: Type.Optional(Type.Union([Type.Literal("full"), Type.Literal("player")], { default: "full", description: "Whether the bot sees the full game state or only its player's view (hidden information, phase 6)." })),
});
