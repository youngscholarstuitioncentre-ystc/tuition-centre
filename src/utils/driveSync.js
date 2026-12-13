const driveSyncUrl = import.meta.env.VITE_DRIVE_SYNC_URL?.trim() ?? ''
const driveSyncSecret = import.meta.env.VITE_DRIVE_SYNC_SECRET?.trim() ?? ''

export function isDriveSyncConfigured() {
  return Boolean(driveSyncUrl && driveSyncSecret)
}

function toAmount(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

async function postDriveSync(payload) {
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

  if (!response.ok || !data?.ok) {
    throw new Error(
      data?.error ||
        `Google Drive sync failed${response.status ? ` (HTTP ${response.status})` : ''}.`,
    )
  }

  return {
    ok: true,
    fileUrl: data.fileUrl,
    count: data.count,
  }
}

function toDriveStudent(student) {
  return {
    name: student.name ?? '',
    standard: student.standard ?? '',
    father_name: student.father_name ?? '',
    father_mobile: student.father_mobile ?? student.mobile_number ?? '',
    additional_mobile: student.additional_mobile_number ?? '',
    is_active: student.is_active === true,
  }
}

export async function syncStudentsToDrive(students) {
  return postDriveSync({
    type: 'students',
    students: students.map(toDriveStudent),
  })
}

export async function syncFeesToDrive({ year, monthLabel, students, feesRecords }) {
  const feesByStudentId = new Map(
    feesRecords.map((fee) => [fee.student_id, fee]),
  )
  const records = students
    .filter((student) => student.is_active === true)
    .map((student) => {
      const fee = feesByStudentId.get(student.id)
      const monthlyFee = toAmount(student.monthly_fee)

      return {
        student_name: student.name ?? '',
        standard: student.standard ?? '',
        father_name: student.father_name ?? '',
        father_mobile: student.father_mobile ?? student.mobile_number ?? '',
        monthly_fee: monthlyFee,
        monthLabel,
        fee_amount: toAmount(fee?.fee_amount ?? monthlyFee),
        paid_amount: toAmount(fee?.paid_amount ?? fee?.amount_paid),
        status: fee?.status ?? 'Not Paid',
        paid_date: fee?.paid_date ?? '',
        notes: fee?.notes ?? '',
      }
    })

  return postDriveSync({
    type: 'fees',
    year,
    monthLabel,
    records,
  })
}

export async function syncAttendanceToDrive({
  year,
  monthLabel,
  session,
  daysInMonth,
  students,
  attendanceRecords,
}) {
  const attendanceByStudentAndDay = new Map()
  for (const record of attendanceRecords) {
    if (record.session !== session) continue
    const day = Number(String(record.attendance_date).slice(-2))
    if (day < 1 || day > daysInMonth) continue
    attendanceByStudentAndDay.set(`${record.student_id}:${day}`, record.status)
  }

  const records = students
    .filter((student) => student.is_active === true)
    .map((student) => {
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

  return postDriveSync({
    type: 'attendance',
    year,
    monthLabel,
    session,
    daysInMonth,
    records,
  })
}

export async function syncBothSessionsAttendanceToDrive({
  year,
  monthLabel,
  daysInMonth,
  students,
  attendanceRecords,
}) {
  const morning = await syncAttendanceToDrive({
    year,
    monthLabel,
    session: 'Morning',
    daysInMonth,
    students,
    attendanceRecords,
  })
  if (morning.skipped) return morning

  const evening = await syncAttendanceToDrive({
    year,
    monthLabel,
    session: 'Evening',
    daysInMonth,
    students,
    attendanceRecords,
  })

  return { ok: true, morning, evening }
}
