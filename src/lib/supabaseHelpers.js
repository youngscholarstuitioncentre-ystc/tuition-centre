const SUPABASE_PAGE_SIZE = 1000

/**
 * Fetches all rows from a paginated Supabase query so PostgREST's 1,000-row
 * default page limit never truncates monthly attendance, students, or fees.
 */
export async function fetchAllRows(buildPageQuery) {
  const rows = []

  for (let from = 0; ; from += SUPABASE_PAGE_SIZE) {
    const { data, error } = await buildPageQuery(from, from + SUPABASE_PAGE_SIZE - 1)
    if (error) throw error

    const page = data ?? []
    rows.push(...page)
    if (page.length < SUPABASE_PAGE_SIZE) break
  }

  return rows
}

/**
 * Extracts a human-readable error message from Error instances or Supabase error objects.
 */
export function getErrorMessage(error, fallbackMessage) {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message) {
    return error.message
  }
  return fallbackMessage
}
