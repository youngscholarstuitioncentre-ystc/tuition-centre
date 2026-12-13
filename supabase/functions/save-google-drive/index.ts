const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}

const scriptUrl =
  'https://script.google.com/macros/s/AKfycbwMjvZvVnymmn0IAaJO06HbpMN3DmmbKU9qRgvoSimjkai1kfClbBx-yHfY8yTNLyEAzw/exec'
const maxCsvLength = 2_000_000

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (request.method !== 'POST') {
    return respond(405, { error: 'Only POST requests are supported.' })
  }
  if (!request.headers.get('Authorization')?.startsWith('Bearer ')) {
    return respond(401, { error: 'A signed-in session is required.' })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return respond(400, { error: 'Request body must be valid JSON.' })
  }

  if (!isRecord(body)) {
    return respond(400, { error: 'Request body must be a JSON object.' })
  }

  const { monthYear, filename, csvContent } = body
  if (typeof monthYear !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthYear)) {
    return respond(400, { error: 'A valid report month is required.' })
  }
  if (
    typeof filename !== 'string' ||
    filename.length > 200 ||
    !/^[\w.-]+\.csv$/i.test(filename)
  ) {
    return respond(400, { error: 'A valid CSV filename is required.' })
  }
  if (typeof csvContent !== 'string' || csvContent.length === 0 || csvContent.length > maxCsvLength) {
    return respond(400, { error: 'CSV content is empty or exceeds the 2 MB limit.' })
  }

  const secret = Deno.env.get('GOOGLE_DRIVE_SECRET')
  if (!secret) {
    return respond(500, { error: 'Google Drive saving is not configured on the server.' })
  }

  let scriptResponse: Response
  try {
    scriptResponse = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, monthYear, filename, csvContent }),
    })
  } catch (error) {
    return respond(502, {
      error: `Unable to reach the Google Drive web app: ${
        error instanceof Error ? error.message : 'network request failed'
      }`,
    })
  }

  const responseText = await scriptResponse.text()
  if (!scriptResponse.ok) {
    return respond(502, {
      error: `Google Drive web app returned HTTP ${scriptResponse.status}: ${responseText.slice(0, 400)}`,
    })
  }

  let responseBody: unknown
  try {
    responseBody = JSON.parse(responseText)
  } catch {
    return respond(502, { error: 'Google Drive returned an invalid save confirmation.' })
  }

  if (!isRecord(responseBody) || responseBody.saved !== true) {
    const error =
      isRecord(responseBody) && typeof responseBody.error === 'string'
        ? responseBody.error
        : 'Google Drive did not confirm that the spreadsheet was saved.'
    return respond(502, { error })
  }

  if (typeof responseBody.fileUrl !== 'string') {
    return respond(502, { error: 'Google Drive saved the report without returning its link.' })
  }

  let fileUrl: URL
  try {
    fileUrl = new URL(responseBody.fileUrl)
  } catch {
    return respond(502, { error: 'Google Drive returned an invalid spreadsheet link.' })
  }

  if (
    fileUrl.origin !== 'https://docs.google.com' ||
    !/^\/spreadsheets\/d\/[^/]+/.test(fileUrl.pathname)
  ) {
    return respond(502, { error: 'Google Drive returned an invalid spreadsheet link.' })
  }

  return respond(200, { saved: true, fileUrl: fileUrl.href })
})
