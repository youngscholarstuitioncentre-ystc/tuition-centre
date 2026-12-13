const REPORTS_FOLDER_NAME = 'Young Scholars Reports'
const MAX_CSV_LENGTH = 2_000_000
const MAX_RECORDS = 10_000

function doPost(event) {
  const lock = LockService.getScriptLock()
  try {
    if (!lock.tryLock(10000)) {
      return jsonResponse({ ok: false, error: 'Another report is being saved. Please try again.' })
    }

    const request = JSON.parse(event.postData.contents)
    const configuredSecret = PropertiesService.getScriptProperties().getProperty(
      'GOOGLE_DRIVE_SECRET',
    )
    if (!configuredSecret || request.secret !== configuredSecret) {
      return jsonResponse({ ok: false, error: 'Google Drive authorization failed.' })
    }

    if (request.type === 'students') return saveStudents(request)
    if (request.type === 'fees') return saveFees(request)
    if (request.type === 'attendance') return saveAttendance(request)
    return saveCsvReport(request)
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: error instanceof Error ? error.message : 'Unable to save the spreadsheet.',
    })
  } finally {
    if (lock.hasLock()) lock.releaseLock()
  }
}

function saveStudents(request) {
  requireRecords(request.students, 'Student records')
  const headers = [
    'name',
    'standard',
    'father_name',
    'father_mobile',
    'additional_mobile',
    'is_active',
  ]
  return saveRecords(
    'Student Directory - Young Scholars',
    'Students',
    headers,
    request.students,
  )
}

function saveFees(request) {
  requireMonth(request)
  requireRecords(request.records, 'Fee records')
  const headers = [
    'student_name',
    'standard',
    'father_name',
    'father_mobile',
    'monthly_fee',
    'monthLabel',
    'fee_amount',
    'paid_amount',
    'status',
    'paid_date',
    'notes',
  ]
  return saveRecords(
    `Fees Register - ${request.year}`,
    request.monthLabel,
    headers,
    request.records,
  )
}

function saveAttendance(request) {
  requireMonth(request)
  requireRecords(request.records, 'Attendance records')
  if (!['Morning', 'Evening'].includes(request.session)) {
    throw new Error('A valid attendance session is required.')
  }
  if (!Number.isInteger(request.daysInMonth) || request.daysInMonth < 28 || request.daysInMonth > 31) {
    throw new Error('A valid number of days in the month is required.')
  }

  const headers = [
    'student_name',
    'standard',
    ...Array.from({ length: request.daysInMonth }, (_, day) => String(day + 1)),
  ]
  return saveRecords(
    `Attendance Register - ${request.year}`,
    `${request.monthLabel} - ${request.session}`,
    headers,
    request.records,
    true,
  )
}

function requireMonth(request) {
  if (!Number.isInteger(Number(request.year)) || !/^[A-Za-z]+ \d{4}$/.test(request.monthLabel || '')) {
    throw new Error('A valid report month and year are required.')
  }
  if (Number(request.monthLabel.slice(-4)) !== Number(request.year)) {
    throw new Error('The report month does not match its year.')
  }
}

function requireRecords(records, description) {
  if (!Array.isArray(records) || records.length > MAX_RECORDS) {
    throw new Error(`${description} are invalid or exceed the ${MAX_RECORDS} record limit.`)
  }
}

function saveRecords(spreadsheetName, sheetName, headers, records, isAttendance) {
  const folder = getOrCreateReportsFolder()
  const spreadsheet = getOrCreateSpreadsheet(folder, spreadsheetName)
  const sheet = getOrCreateSheet(spreadsheet, sheetName)
  const rows = [
    headers,
    ...records.map((record) =>
      headers.map((header) => {
        const value = isAttendance && !['student_name', 'standard'].includes(header)
          ? record.days?.[header]
          : record[header]
        return safeCellValue(value)
      }),
    ),
  ]

  sheet.clear()
  sheet.getRange(1, 1, rows.length, headers.length).setValues(rows)
  sheet.setFrozenRows(1)
  sheet
    .getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#e0e7ff')
  sheet.getDataRange().setVerticalAlignment('middle')
  sheet.autoResizeColumns(1, headers.length)
  SpreadsheetApp.flush()

  return jsonResponse({
    ok: true,
    saved: true,
    count: records.length,
    fileUrl: spreadsheet.getUrl(),
    spreadsheetName,
    sheetName,
    folderName: REPORTS_FOLDER_NAME,
  })
}

function saveCsvReport(request) {
  if (typeof request.monthYear !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(request.monthYear)) {
    throw new Error('A valid report month is required.')
  }
  if (
    typeof request.filename !== 'string' ||
    request.filename.length > 200 ||
    !/^[\w.-]+\.csv$/i.test(request.filename)
  ) {
    throw new Error('A valid CSV filename is required.')
  }
  if (
    typeof request.csvContent !== 'string' ||
    request.csvContent.length === 0 ||
    request.csvContent.length > MAX_CSV_LENGTH
  ) {
    throw new Error('CSV content is empty or exceeds the 2 MB limit.')
  }

  const rows = Utilities.parseCsv(request.csvContent)
  if (rows.length === 0 || rows[0].length === 0) {
    throw new Error('The report contains no spreadsheet data.')
  }

  const folder = getOrCreateReportsFolder()
  const spreadsheetName = request.filename.replace(/\.csv$/i, '')
  const spreadsheet = getOrCreateSpreadsheet(folder, spreadsheetName)
  const sheet = spreadsheet.getSheets()[0] || spreadsheet.insertSheet('Fees')
  const columnCount = Math.max(...rows.map((row) => row.length))
  const values = rows.map((row) =>
    Array.from({ length: columnCount }, (_, columnIndex) =>
      safeCellValue(row[columnIndex]),
    ),
  )

  sheet.clear()
  sheet.getRange(1, 1, values.length, values[0].length).setValues(values)
  sheet.setFrozenRows(1)
  sheet
    .getRange(1, 1, 1, values[0].length)
    .setFontWeight('bold')
    .setBackground('#e0e7ff')
  sheet.getDataRange().setVerticalAlignment('middle')
  sheet.autoResizeColumns(1, values[0].length)

  const summaryRowIndex = values.findIndex((row) => row[0] === 'Summary')
  if (summaryRowIndex >= 0) {
    sheet
      .getRange(summaryRowIndex + 1, 1, 1, values[summaryRowIndex].length)
      .setFontWeight('bold')
      .setBackground('#dcfce7')
  }

  SpreadsheetApp.flush()
  return jsonResponse({
    ok: true,
    saved: true,
    fileUrl: spreadsheet.getUrl(),
    spreadsheetName,
    folderName: REPORTS_FOLDER_NAME,
  })
}

function safeCellValue(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /^[=+\-@]/.test(text) ? `'${text}` : text
}

function getOrCreateReportsFolder() {
  const folders = DriveApp.getFoldersByName(REPORTS_FOLDER_NAME)
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(REPORTS_FOLDER_NAME)
}

function getOrCreateSpreadsheet(folder, spreadsheetName) {
  const files = folder.getFilesByName(spreadsheetName)
  while (files.hasNext()) {
    const file = files.next()
    if (file.getMimeType() === MimeType.GOOGLE_SHEETS) {
      return SpreadsheetApp.openById(file.getId())
    }
  }

  const spreadsheet = SpreadsheetApp.create(spreadsheetName)
  DriveApp.getFileById(spreadsheet.getId()).moveTo(folder)
  return spreadsheet
}

function getOrCreateSheet(spreadsheet, sheetName) {
  const existingSheet = spreadsheet.getSheetByName(sheetName)
  if (existingSheet) return existingSheet

  const sheets = spreadsheet.getSheets()
  if (sheets.length === 1 && sheets[0].getLastRow() === 0) {
    sheets[0].setName(sheetName)
    return sheets[0]
  }
  return spreadsheet.insertSheet(sheetName)
}

function jsonResponse(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
    ContentService.MimeType.JSON,
  )
}
