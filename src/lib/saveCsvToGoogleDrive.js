import { supabase } from './supabase.js'

export async function saveCsvToGoogleDrive({ monthYear, filename, csvContent }) {
  if (!supabase) {
    throw new Error('Supabase is not configured. Check your .env file.')
  }

  const { data, error } = await supabase.functions.invoke('save-google-drive', {
    body: { monthYear, filename, csvContent },
  })

  if (error) {
    let message = error.message
    if (error.context instanceof Response) {
      try {
        const responseBody = await error.context.clone().json()
        if (typeof responseBody?.error === 'string') message = responseBody.error
      } catch {
        // Keep the Functions SDK message when the response is not JSON.
      }
    }
    throw new Error(message)
  }

  if (data?.saved !== true) {
    throw new Error(data?.error || 'Google Drive did not confirm the save.')
  }
  if (typeof data.fileUrl !== 'string') {
    throw new Error('Google Drive saved the report without returning its link.')
  }

  return data
}
