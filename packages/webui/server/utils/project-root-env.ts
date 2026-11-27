/** Run `fn` with MT_PROJECT_ROOT pinned to the served project root; restore the previous value. */
export async function withProjectRootEnv<T>(projectRoot: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.MT_PROJECT_ROOT
  process.env.MT_PROJECT_ROOT = projectRoot
  try {
    return await fn()
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, 'MT_PROJECT_ROOT')
    else process.env.MT_PROJECT_ROOT = previous
  }
}
