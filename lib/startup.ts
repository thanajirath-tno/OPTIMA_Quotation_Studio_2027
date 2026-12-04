/** Bound startup reads so an outage resolves to a visible retry screen. */
export async function withStartupDeadline<T>(operation: Promise<T>, milliseconds = 10000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Startup reads timed out')), milliseconds); })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
