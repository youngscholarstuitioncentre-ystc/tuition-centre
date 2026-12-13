const driveSyncUrl = import.meta.env.VITE_DRIVE_SYNC_URL?.trim() ?? ''
const driveSyncSecret = import.meta.env.VITE_DRIVE_SYNC_SECRET?.trim() ?? ''

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export function isDriveSyncConfigured() {
  return Boolean(driveSyncUrl && driveSyncSecret)
}

/**
 * Formats a YYYY-MM month string into the full month name and year (e.g. "December 2026").
 */
export function formatMonthLabel(monthYear) {
  const match = String(monthYear ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/)
  if (!match) return ''
  const year = Number(match[1])
  const monthIndex = Number(match[2]) - 1
  return `${MONTH_NAMES[monthIndex]} ${year}`
}

/**
 * Normalizes a Supabase attendance session value case-insensitively to "Morning" or "Evening".
 */
export function normalizeAttendanceSession(session) {
  const normalized = String(session ?? '').trim().toLowerCase()
  if (normalized === 'evening') return 'Evening'
  if (normalized === 'morning' || normalized === '') return 'Morning'
  return ''
}

function toAmount(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

async function postDriveSync(payload, logLabel) {
  if (!isDriveSyncConfigured()) {
    return { skipped: true }
  }

  const response = await fetch(driveSyncUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({ secret: driveSyncSecret, ...payload }),
  })

  let data
  try {
    data = await response.json()
  } catch {
    throw new Error('Google Drive sync returned an invalid JSON response.')
  }

  if (logLabel) {
    console.log(logLabel, {
      payload: { ...payload, secret: '[redacted]' },
      response: data,
    })
  }

  if (!response.ok || !data?.ok) {
    throw new Error(
      data?.error ||
        `Google Drive sync failed${response.status ? ` (HTTP ${response.status})` : ''}.`,
    )
  }

  return {
    ...data,
    ok: true,
  }
}

function toDriveStudent(student) {
  return {
    name: student.name ?? '',
    standard: student.standard ?? '',
    father_name: student.father_name ?? '',
    father_mobile: student.father_mobile ?? student.mobile_number ?? '',
    additional_mobile: student.additional_mobile ?? student.additional_mobile_number ?? '',
    is_active: student.is_active === true,
  }
}

function toDriveFeeRecord(student, fee) {
  return {
    student_name: student.name ?? '',
    standard: student.standard ?? '',
    father_name: student.father_name ?? '',
    mobile: student.mobile_number ?? student.father_mobile ?? '',
    fee_amount: toAmount(fee?.fee_amount ?? student.monthly_fee),
    paid_amount: toAmount(fee?.paid_amount ?? fee?.amount_paid),
    status: fee?.status ?? 'Not Paid',
    paid_date: fee?.paid_date ?? '',
    notes: fee?.notes ?? '',
  }
}

/**
 * Syncs all students and the selected month's fee records to Google Drive in one POST request.
 */
export async function syncStudentsAndFeesToDrive({
  year,
  monthLabel,
  students,
  feesRecords,
}) {
  const feesByStudentId = new Map(
    feesRecords.map((fee) => [fee.student_id, fee]),
  )
  const mappedStudents = students.map(toDriveStudent)
  const records = students
    .filter((student) => student.is_active === true)
    .map((student) => toDriveFeeRecord(student, feesByStudentId.get(student.id)))

  return postDriveSync(
    {
      type: 'students_and_fees',
      students: mappedStudents,
      feesPayload: {
        year,
        monthLabel,
        records,
      },
    },
    '[DriveSync Students & Fees]',
  )
}

function extractAttendanceDay(attendanceDate, daysInMonth) {
  const match = String(attendanceDate ?? '').match(/^\d{4}-\d{2}-(\d{2})/)
  if (!match) return null
  const day = Number(match[1])
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth) return null
  return day
}

function buildAttendanceSessionPayload({
  year,
  monthLabel,
  session,
  daysInMonth,
  activeStudents,
  attendanceRecords,
}) {
  const attendanceByStudentAndDay = new Map()
  const targetSession = session.toLowerCase()

  for (const record of attendanceRecords) {
    if (normalizeAttendanceSession(record.session).toLowerCase() !== targetSession) {
      continue
    }

    const day = extractAttendanceDay(record.attendance_date, daysInMonth)
    if (day === null) continue

    attendanceByStudentAndDay.set(
      `${record.student_id}:${day}`,
      record.status ?? '',
    )
  }

  const records = activeStudents.map((student) => {
    const days = {}
    for (let day = 1; day <= daysInMonth; day += 1) {
      days[String(day)] =
        attendanceByStudentAndDay.get(`${student.id}:${day}`) ?? ''
    }
    return {
      student_name: student.name ?? '',
      standard: student.standard ?? '',
      days,
    }
  })

  return {
    year,
    monthLabel,
    session,
    daysInMonth,
    records,
  }
}

/**
 * Syncs both Morning and Evening monthly attendance sheets to Google Drive in one POST request.
 */
export async function syncBothSessionsAttendanceToDrive({
  year,
  monthLabel,
  daysInMonth,
  students,
  attendanceRecords,
}) {
  const activeStudents = students.filter((student) => student.is_active === true)
  const morning = buildAttendanceSessionPayload({
    year,
    monthLabel,
    session: 'Morning',
    daysInMonth,
    activeStudents,
    attendanceRecords,
  })
  const evening = buildAttendanceSessionPayload({
    year,
    monthLabel,
    session: 'Evening',
    daysInMonth,
    activeStudents,
    attendanceRecords,
  })

  return postDriveSync(
    {
      type: 'attendance_both',
      morning,
      evening,
    },
    '[DriveSync Attendance]',
  )
}
