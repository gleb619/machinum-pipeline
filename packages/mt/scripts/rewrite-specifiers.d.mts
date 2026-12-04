/** Workspace packages the umbrella copies into `dist/<name>/`. */
export declare const MT_PACKAGES: readonly string[]

/**
 * Rewrite every `@mt/<pkg>[/sub]` module specifier in `text` to a path relative to `filePath`.
 * Text outside the specifier positions is untouched.
 */
export declare function rewriteMtSpecifiers(text: string, filePath: string): string
