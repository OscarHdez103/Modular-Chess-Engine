declare module "virtual:builtin-content" {
  /** Built-in pack files, "standard/pieces/king.json" → file text (bundled at build time). */
  const files: Record<string, string>;
  export default files;
}
declare module "virtual:docs" {
  /** Documentation bundled for the in-app viewer: name → markdown. */
  const docs: Record<string, string>;
  export default docs;
}
declare module "*?worker" {
  const WorkerFactory: new () => Worker;
  export default WorkerFactory;
}
declare module "virtual:ai-validator" {
  /** The standalone pack validator (mc-validate.mjs) built from the app's own validation code (loaded on demand). */
  const source: string;
  export default source;
}
