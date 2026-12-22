/** Display names of definition kinds and fields (singular/plural handled explicitly, not by trimming "s"). */
export const KINDS: Record<string, { one: string; many: string; icon: string }> = {
  gamemode: { one: "Gamemode", many: "Gamemodes", icon: "🎮" },
  piece: { one: "Piece", many: "Pieces", icon: "♞" },
  board: { one: "Board", many: "Boards", icon: "▦" },
  starting_board: { one: "Starting board", many: "Starting boards", icon: "⊞" },
  player: { one: "Player", many: "Players", icon: "👤" },
  ruleset: { one: "Rule set", many: "Rule sets", icon: "📜" },
  condition: { one: "Condition", many: "Conditions", icon: "❓" },
  trigger: { one: "Trigger", many: "Triggers", icon: "⚡" },
  action: { one: "Action", many: "Actions", icon: "▶" },
  control: { one: "Control", many: "Controls", icon: "🔁" },
  clock: { one: "Clock", many: "Clocks", icon: "⏱" },
  variable: { one: "Variable", many: "Variables", icon: "𝑥" },
  expression: { one: "Expression", many: "Expressions", icon: "ƒ" },
  effect: { one: "Effect", many: "Effects", icon: "✨" },
  ability: { one: "Ability", many: "Abilities", icon: "🪄" },
  engine: { one: "Engine", many: "Engines", icon: "⚙" },
  bot_profile: { one: "Bot profile", many: "Bot profiles", icon: "🤖" },
  notation: { one: "Notation", many: "Notations", icon: "✎" },
  theme: { one: "Theme", many: "Themes", icon: "🎨" },
  asset: { one: "Asset", many: "Assets", icon: "🖼" },
  glyph: { one: "Piece shape", many: "Piece shapes", icon: "♞" },
  visual: { one: "Visual", many: "Visuals", icon: "✨" },
  cell_appearance: { one: "Cell appearance", many: "Cell appearances", icon: "🟫" },
  tag_group: { one: "Tag group", many: "Tag groups", icon: "🏷" },
  opening_book: { one: "Opening book", many: "Opening books", icon: "📖" },
  gamemode_extension: { one: "Gamemode extension", many: "Gamemode extensions", icon: "🧩" },
  review_concept: { one: "Review concept", many: "Review concepts", icon: "💡" },
};
export const KIND_ORDER = Object.keys(KINDS);

const IRREGULAR: Record<string, string> = { abilities: "ability", entries: "entry", properties: "property", children: "child", aliases: "alias", statuses: "status", matches: "match", indices: "index", vertices: "vertex", boxes: "box", pieces: "piece", rules: "rule", rulesets: "rule set", stages: "stage", phases: "phase" };

/** "abilities" → "ability", "movementRules" → "movement rule", "boxes" → "box". */
export function singular(word: string): string {
  const w = word.trim();
  const lower = w.toLowerCase();
  const last = lower.split(" ").pop()!;
  const fix = (s: string) => w.slice(0, w.length - last.length) + s;
  if (IRREGULAR[last]) return fix(IRREGULAR[last]!);
  if (/[^aeiou]ies$/.test(last)) return fix(`${last.slice(0, -3)}y`);
  if (/(ss|sh|ch|x|z)es$/.test(last)) return fix(last.slice(0, -2));
  if (/[^s]s$/.test(last)) return fix(last.slice(0, -1));
  return w;
}

/** camelCase / snake_case key → "Sentence case" label. */
export const fieldLabel = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
