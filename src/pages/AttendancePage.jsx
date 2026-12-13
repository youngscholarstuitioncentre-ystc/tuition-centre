import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  CalendarDays,
  CloudUpload,
  Download,
  LayoutGrid,
  LoaderCircle,
  MessageCircle,
  Search,
  Smartphone,
  X,
} from 'lucide-react'
import ConfirmModal from '../components/ConfirmModal.jsx'
import Skeleton from '../components/Skeleton.jsx'
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_BY_CODE,
  calculateAttendanceCounts,
  getNextAttendanceStatus,
} from '../constants/attendanceStatuses.js'
import { ATTENDANCE_SESSIONS } from '../constants/attendanceSessions.js'
import { getDailyQuote } from '../constants/dailyQuotes.js'
import { STANDARDS } from '../constants/standards.js'
import { useToast } from '../context/ToastContext.jsx'
import { useAuth } from '../context/useAuth.js'
import { supabase } from '../lib/supabase.js'
import { fetchAllRows, getErrorMessage } from '../lib/supabaseHelpers.js'
import {
  formatMonthLabel,
  isDriveSyncConfigured,
  normalizeAttendanceSession,
  syncBothSessionsAttendanceToDrive,
} from '../utils/driveSync.js'
import {
  createCsvContent,
  downloadCsvContent,
  sanitizeFilenamePart,
} from '../utils/exportCsv.js'

const WEEKDAY_INITIALS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WHATSAPP_STORAGE_KEY = 'ystc_whatsapp_number'

function getStandardRank(standard) {
  const index = STANDARDS.indexOf(standard)
  return index === -1 ? STANDARDS.length : index
}

function compareStudentsByStandardAndName(firstStudent, secondStudent) {
  const standardDiff =
    getStandardRank(firstStudent.standard) - getStandardRank(secondStudent.standard)
  if (standardDiff !== 0) return standardDiff

  const nameDiff = String(firstStudent.name ?? '').localeCompare(
    String(secondStudent.name ?? ''),
    undefined,
    { sensitivity: 'base' },
  )
  if (nameDiff !== 0) return nameDiff

  return String(firstStudent.id ?? '').localeCompare(String(secondStudent.id ?? ''))
}
const BULK_ACTION_LABELS = {
  P: 'Mark All Present',
  S: 'Mark All Sunday',
  H: 'Mark All Holiday',
  clear: 'Clear Day',
}

function getToday() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function getCurrentMonth() {
  return getToday().slice(0, 7)
}

function getDaysInMonth(monthYear) {
  const [year, month] = monthYear.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}

function getMonthDate(monthYear, day) {
  return `${monthYear}-${String(day).padStart(2, '0')}`
}

function formatReportDate(date) {
  if (!date) return ''
  const [year, month, day] = date.split('-')
  return `${day}-${month}-${year}`
}

function createAttendanceKey(studentId, date, session) {
  return `${studentId}:${date}:${session}`
}

function formatAttendanceSaveError(error, fallbackMessage) {
  const message = getErrorMessage(error, fallbackMessage)
  const code = error && typeof error === 'object' ? error.code : ''
  if (
    code === '42P10' ||
    code === '23505' ||
    /unique|on conflict|attendance_student_id_attendance_date_key/i.test(message)
  ) {
    return `Database constraint error (${code || 'unique'}): ${message}. Ensure public.attendance drops any unique(student_id, attendance_date) constraint and has UNIQUE (student_id, attendance_date, session).`
  }
  return message
}

async function fetchActiveStudentsFromSupabase() {
  return fetchAllRows((from, to) =>
    supabase
      .from('students')
      .select('id, name, standard, is_active')
      .eq('is_active', true)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to),
  )
}

async function fetchMonthlyAttendanceFromSupabase(monthStart, monthEnd) {
  return fetchAllRows((from, to) =>
    supabase
      .from('attendance')
      .select('id, student_id, attendance_date, session, status')
      .gte('attendance_date', monthStart)
      .lte('attendance_date', monthEnd)
      .order('attendance_date', { ascending: true })
      .order('student_id', { ascending: true })
      .order('session', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to),
  )
}

function summarizeAttendanceForStudents(students, attendance, date, session) {
  const groups = { P: [], A: [], L: [], S: [], H: [], unmarked: [] }

  for (const student of students) {
    const status = attendance[createAttendanceKey(student.id, date, session)]
    if (Object.hasOwn(groups, status)) groups[status].push(student)
    else groups.unmarked.push(student)
  }

  const counts = calculateAttendanceCounts(
    students.map((student) => attendance[createAttendanceKey(student.id, date, session)]),
  )

  return {
    present: groups.P,
    absent: groups.A,
    latecomers: groups.L,
    sundays: groups.S,
    holidays: groups.H,
    unmarked: groups.unmarked,
    counts,
  }
}

function toggleStandardSelection(selectedStandards, standard) {
  if (standard === 'All') return []
  if (selectedStandards.includes(standard)) {
    return selectedStandards.filter((selectedStandard) => selectedStandard !== standard)
  }
  return [...selectedStandards, standard]
}

function formatAttendanceReport({ students, attendance, date, session, standards }) {
  const classes = standards.map((standard) => {
    const classStudents = students.filter((student) => student.standard === standard)
    return {
      standard,
      students: classStudents,
      summary: summarizeAttendanceForStudents(classStudents, attendance, date, session),
    }
  })
  const statuses = [
    ['Present', 'present'],
    ['Absent', 'absent'],
    ['Late', 'latecomers'],
    ['Sunday', 'sundays'],
    ['Holiday', 'holidays'],
    ['Unmarked', 'unmarked'],
  ]
  const total = (key) =>
    classes.reduce((count, item) => count + item.summary[key].length, 0)
  const reportLines = [
    '*Young Scholars Tuition Center*',
    '*Daily Attendance Report*',
    `Date: ${formatReportDate(date)}`,
    `Session: ${session}`,
    `Classes: ${standards.length ? standards.join(', ') : 'None'}`,
  ]

  for (const { standard, students: classStudents, summary } of classes) {
    reportLines.push(
      '',
      `*📘 ${standard} Standard*`,
      `Total Students: ${classStudents.length}`,
      `Present: ${summary.present.length} | Absent: ${summary.absent.length} | Late: ${summary.latecomers.length} | Sunday: ${summary.sundays.length} | Holiday: ${summary.holidays.length} | Unmarked: ${summary.unmarked.length}`,
    )
    for (const [label, key] of statuses) {
      const names = summary[key].map((student) => student.name).join(', ') || '—'
      reportLines.push(`${label}: ${names}`)
    }
  }

  reportLines.push(
    '',
    '*Overall Summary*',
    `Total Students: ${classes.reduce((count, item) => count + item.students.length, 0)}`,
    `Present: ${total('present')} | Absent: ${total('absent')} | Late: ${total('latecomers')} | Sunday: ${total('sundays')} | Holiday: ${total('holidays')} | Unmarked: ${total('unmarked')}`,
  )

  return reportLines.join('\n')
}

function readWhatsappNumber() {
  try {
    return window.localStorage.getItem(WHATSAPP_STORAGE_KEY) ?? ''
  } catch (error) {
    console.error('Unable to read the saved WhatsApp number:', error)
    return ''
  }
}

function QuoteOfTheDay() {
  const [quoteDate, setQuoteDate] = useState(() => new Date())

  useEffect(() => {
    let timerId
    const scheduleMidnightUpdate = () => {
      const now = new Date()
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
      )

      timerId = window.setTimeout(() => {
        setQuoteDate(new Date())
        scheduleMidnightUpdate()
      }, Math.max(1, nextMidnight.getTime() - now.getTime()))
    }

    scheduleMidnightUpdate()
    return () => window.clearTimeout(timerId)
  }, [])

  return (
    <aside
      aria-label="Quote of the day"
      className="notebook-card notebook-quote-card w-full rounded-2xl border-2 border-slate-800 bg-[#FDF8EC] px-5 py-3 shadow-[3px_3px_0_0_#1e293b] sm:max-w-sm"
    >
      <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold tracking-[0.16em] text-amber-800">
        QUOTE OF THE DAY
      </span>
      <blockquote className="mt-2 text-sm font-bold leading-6 text-slate-800">
        “{getDailyQuote(quoteDate)}”
      </blockquote>
    </aside>
  )
}

function AttendancePage() {
  const { user, canEdit } = useAuth()
  const { toast } = useToast()
  const [monthYear, setMonthYear] = useState(getCurrentMonth)
  const [selectedDate, setSelectedDate] = useState(getToday)
  const [selectedSession, setSelectedSession] = useState('Morning')
  const [selectedStandards, setSelectedStandards] = useState([])
  const [searchText, setSearchText] = useState('')
  const [whatsappNumber, setWhatsappNumber] = useState(readWhatsappNumber)
  const [viewMode, setViewMode] = useState(() =>
    window.matchMedia('(min-width: 768px)').matches ? 'monthly' : 'daily',
  )
  const [quickBrush, setQuickBrush] = useState('cycle')
  const [bulkAction, setBulkAction] = useState('P')
  const [students, setStudents] = useState([])
  const [attendance, setAttendance] = useState({})
  const [loading, setLoading] = useState(true)
  const [isSavingToDrive, setIsSavingToDrive] = useState(false)
  const [bulkSaving, setBulkSaving] = useState(false)
  const [pendingCells, setPendingCells] = useState(() => new Set())
  const [errorMessage, setErrorMessage] = useState('')
  const [isBulkConfirmOpen, setIsBulkConfirmOpen] = useState(false)
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false)
  const [whatsappStandards, setWhatsappStandards] = useState([])
  const [whatsappSession, setWhatsappSession] = useState(selectedSession)
  const pendingCellsRef = useRef(new Set())
  const bulkSavingRef = useRef(false)
  const attendanceScrollRef = useRef(null)
  const todayColumnRef = useRef(null)
  const followsCurrentPeriodRef = useRef(true)
  const lastObservedDateRef = useRef(getToday())

  const daysInMonth = useMemo(() => getDaysInMonth(monthYear), [monthYear])
  const monthStart = `${monthYear}-01`
  const monthEnd = getMonthDate(monthYear, daysInMonth)
  const monthLabel = formatMonthLabel(monthYear)
  const today = getToday()

  useEffect(() => {
    const syncCurrentDate = () => {
      const currentDate = getToday()
      if (currentDate === lastObservedDateRef.current) return
      if (
        followsCurrentPeriodRef.current &&
        (pendingCellsRef.current.size > 0 || bulkSavingRef.current)
      ) {
        return
      }

      lastObservedDateRef.current = currentDate
      if (!followsCurrentPeriodRef.current) return

      setMonthYear(currentDate.slice(0, 7))
      setSelectedDate(currentDate)
    }

    const intervalId = window.setInterval(syncCurrentDate, 60_000)
    window.addEventListener('focus', syncCurrentDate)
    document.addEventListener('visibilitychange', syncCurrentDate)

    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', syncCurrentDate)
      document.removeEventListener('visibilitychange', syncCurrentDate)
    }
  }, [])

  useEffect(() => {
    let isCurrent = true
    const timerId = window.setTimeout(async () => {
      setLoading(true)
      setErrorMessage('')

      if (!supabase) {
        setStudents([])
        setAttendance({})
        setErrorMessage('Supabase is not configured. Check your .env file.')
        setLoading(false)
        return
      }

      try {
        const [loadedStudents, attendanceRows] = await Promise.all([
          fetchActiveStudentsFromSupabase(),
          fetchMonthlyAttendanceFromSupabase(monthStart, monthEnd),
        ])

        if (!isCurrent) return

        const nextAttendance = {}
        for (const record of attendanceRows) {
          const dateKey = String(record.attendance_date ?? '').slice(0, 10)
          const sessionKey = normalizeAttendanceSession(record.session)
          if (!dateKey || !sessionKey) continue
          nextAttendance[
            createAttendanceKey(record.student_id, dateKey, sessionKey)
          ] = record.status
        }

        setStudents(loadedStudents)
        setAttendance(nextAttendance)
      } catch (error) {
        if (!isCurrent) return
        setStudents([])
        setAttendance({})
        setErrorMessage(
          getErrorMessage(error, 'Unable to load monthly attendance.'),
        )
      } finally {
        if (isCurrent) setLoading(false)
      }
    }, 0)

    return () => {
      isCurrent = false
      window.clearTimeout(timerId)
    }
  }, [monthStart, monthEnd])

  const filteredStudents = useMemo(() => {
    const normalizedSearch = searchText.trim().toLocaleLowerCase()
    return students
      .filter((student) => {
        const matchesStandard =
          selectedStandards.length === 0 || selectedStandards.includes(student.standard)
        const matchesName =
          !normalizedSearch || student.name.toLocaleLowerCase().includes(normalizedSearch)
        return matchesStandard && matchesName
      })
      .sort(compareStudentsByStandardAndName)
  }, [students, selectedStandards, searchText])

  const reportStudents = useMemo(
    () =>
      students.filter(
        (student) =>
          selectedStandards.length === 0 || selectedStandards.includes(student.standard),
      ),
    [students, selectedStandards],
  )

  const quickMarkSummary = useMemo(() => {
    let marked = 0
    for (const student of filteredStudents) {
      if (attendance[createAttendanceKey(student.id, selectedDate, selectedSession)]) marked += 1
    }
    return { marked, total: filteredStudents.length }
  }, [attendance, filteredStudents, selectedDate, selectedSession])

  const todaySummariesBySession = useMemo(
    () =>
      Object.fromEntries(
        ATTENDANCE_SESSIONS.map((session) => [
          session,
          summarizeAttendanceForStudents(reportStudents, attendance, today, session),
        ]),
      ),
    [attendance, reportStudents, today],
  )

  const dailyAttendanceSummaries = useMemo(
    () =>
      Array.from({ length: daysInMonth }, (_, dayIndex) => {
        const date = getMonthDate(monthYear, dayIndex + 1)
        const counts = calculateAttendanceCounts(
          filteredStudents.map((student) =>
            attendance[createAttendanceKey(student.id, date, selectedSession)],
          ),
        )
        const onlyNonWorkingDayMarks =
          counts.totalS + counts.totalH > 0 &&
          counts.totalP + counts.totalA + counts.totalL === 0
        const dayIndicator =
          onlyNonWorkingDayMarks
            ? counts.totalS && counts.totalH
              ? 'S/H'
              : counts.totalS
                ? 'S'
                : 'H'
            : ''
        return {
          ...counts,
          attended: counts.totalP + counts.totalL,
          dayIndicator,
        }
      }),
    [attendance, daysInMonth, filteredStudents, monthYear, selectedSession],
  )

  const monthCountsByStudentAndSession = useMemo(() => {
    const counts = {}
    for (const student of filteredStudents) {
      const sessionCounts = Object.fromEntries(
        ATTENDANCE_SESSIONS.map((session) => {
          const statuses = Array.from({ length: daysInMonth }, (_, index) =>
            attendance[
              createAttendanceKey(
                student.id,
                getMonthDate(monthYear, index + 1),
                session,
              )
            ],
          )
          return [session, calculateAttendanceCounts(statuses)]
        }),
      )
      const combinedStatuses = ATTENDANCE_SESSIONS.flatMap((session) =>
        Array.from({ length: daysInMonth }, (_, index) =>
          attendance[
            createAttendanceKey(
              student.id,
              getMonthDate(monthYear, index + 1),
              session,
            )
          ],
        ),
      )
      counts[student.id] = {
        ...sessionCounts,
        combined: calculateAttendanceCounts(combinedStatuses),
      }
    }
    return counts
  }, [attendance, daysInMonth, filteredStudents, monthYear])

  const monthCountsByStudent = useMemo(
    () =>
      Object.fromEntries(
        filteredStudents.map((student) => [
          student.id,
          monthCountsByStudentAndSession[student.id]?.[selectedSession] ??
            calculateAttendanceCounts(),
        ]),
      ),
    [filteredStudents, monthCountsByStudentAndSession, selectedSession],
  )

  const whatsappReportStandards = useMemo(
    () => {
      const activeStandards = new Set(students.map((student) => student.standard))
      return STANDARDS.filter(
        (standard) =>
          activeStandards.has(standard) &&
          (whatsappStandards.length === 0 || whatsappStandards.includes(standard)),
      )
    },
    [students, whatsappStandards],
  )
  const whatsappMessage = useMemo(
    () =>
      formatAttendanceReport({
        students,
        attendance,
        date: selectedDate,
        session: whatsappSession,
        standards: whatsappReportStandards,
      }),
    [students, attendance, selectedDate, whatsappSession, whatsappReportStandards],
  )

  const handleMonthChange = (nextMonth) => {
    if (!nextMonth) return
    followsCurrentPeriodRef.current = nextMonth === getCurrentMonth()
    setMonthYear(nextMonth)
    const [, month] = nextMonth.split('-').map(Number)
    const [year] = nextMonth.split('-').map(Number)
    const day = Math.min(new Date().getDate(), new Date(year, month, 0).getDate())
    setSelectedDate(getMonthDate(nextMonth, day))
  }

  const updateWhatsappNumber = (value) => {
    const digits = value.replace(/\D/g, '')
    setWhatsappNumber(digits)
    setErrorMessage('')
    try {
      window.localStorage.setItem(WHATSAPP_STORAGE_KEY, digits)
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to save the WhatsApp number in this browser.'
      setErrorMessage(message)
      toast.error(message)
    }
  }

  const showExactError = (error, fallbackMessage) => {
    const message = getErrorMessage(error, fallbackMessage)
    setErrorMessage(message)
    toast.error(message)
  }

  const updatePendingCellSet = () => {
    setPendingCells(new Set(pendingCellsRef.current))
  }

  const saveCellStatus = async (studentId, date, nextStatus, session = selectedSession) => {
    if (!canEdit || bulkSavingRef.current) return
    if (!supabase) {
      const message = 'Supabase is not configured. Check your .env file.'
      setErrorMessage(message)
      toast.error(message)
      return
    }
    if (!user?.id) {
      const message = 'Your session has expired. Please sign in again.'
      setErrorMessage(message)
      toast.error(message)
      return
    }

    const key = createAttendanceKey(studentId, date, session)
    if (pendingCellsRef.current.has(key)) return

    const previousStatus = attendance[key] ?? ''
    if (previousStatus === nextStatus) return

    pendingCellsRef.current.add(key)
    updatePendingCellSet()
    setErrorMessage('')
    setAttendance((currentAttendance) => {
      const nextAttendance = { ...currentAttendance }
      if (nextStatus) nextAttendance[key] = nextStatus
      else delete nextAttendance[key]
      return nextAttendance
    })

    try {
      if (nextStatus) {
        const { data, error } = await supabase
          .from('attendance')
          .upsert(
            {
              student_id: studentId,
              attendance_date: date,
              session,
              status: nextStatus,
              marked_by: user.id,
            },
            { onConflict: 'student_id,attendance_date,session' },
          )
          .select('student_id, attendance_date, session, status')
          .single()
        if (error) throw error
        if (!data) throw new Error('Attendance mark was not confirmed by the database.')

        const savedKey = createAttendanceKey(
          data.student_id,
          String(data.attendance_date).slice(0, 10),
          normalizeAttendanceSession(data.session) || session,
        )
        setAttendance((currentAttendance) => ({
          ...currentAttendance,
          [savedKey]: data.status,
        }))
      } else {
        const { error } = await supabase
          .from('attendance')
          .delete()
          .eq('student_id', studentId)
          .eq('attendance_date', date)
          .ilike('session', session)
        if (error) throw error
      }
    } catch (error) {
      console.error('[Attendance Save Error]', error)
      setAttendance((currentAttendance) => {
        const revertedAttendance = { ...currentAttendance }
        if (previousStatus) revertedAttendance[key] = previousStatus
        else delete revertedAttendance[key]
        return revertedAttendance
      })
      const formattedMessage = formatAttendanceSaveError(
        error,
        'Unable to save this attendance mark.',
      )
      setErrorMessage(formattedMessage)
      toast.error(formattedMessage)
    } finally {
      pendingCellsRef.current.delete(key)
      updatePendingCellSet()
    }
  }

  const handleMonthlyCellClick = (studentId, date) => {
    const currentStatus =
      attendance[createAttendanceKey(studentId, date, selectedSession)] ?? ''
    const nextStatus =
      quickBrush === 'cycle'
        ? getNextAttendanceStatus(currentStatus)
        : quickBrush === 'clear'
          ? ''
          : currentStatus === quickBrush
            ? ''
            : quickBrush
    return saveCellStatus(studentId, date, nextStatus)
  }

  const selectCellStatus = (studentId, date, status) => {
    const currentStatus =
      attendance[createAttendanceKey(studentId, date, selectedSession)] ?? ''
    return saveCellStatus(studentId, date, currentStatus === status ? '' : status)
  }

  const shiftSelectedDate = (offset) => {
    const [year, month, day] = selectedDate.split('-').map(Number)
    const nextDate = new Date(year, month - 1, day + offset)
    if (nextDate.getFullYear() !== year || nextDate.getMonth() !== month - 1) return
    const date = getMonthDate(monthYear, nextDate.getDate())
    setSelectedDate(date)
    followsCurrentPeriodRef.current =
      monthYear === getCurrentMonth() && date === getToday()
  }

  const selectToday = () => {
    const currentMonth = getCurrentMonth()
    followsCurrentPeriodRef.current = true
    if (monthYear !== currentMonth) handleMonthChange(currentMonth)
    else setSelectedDate(getToday())
  }

  const jumpToToday = () => {
    const container = attendanceScrollRef.current
    const todayColumn = todayColumnRef.current
    if (!container || !todayColumn) return
    const left =
      todayColumn.offsetLeft - container.clientWidth / 2 + todayColumn.clientWidth / 2
    container.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }

  useEffect(() => {
    if (viewMode !== 'monthly' || loading) return undefined

    const frameId = window.requestAnimationFrame(() => {
      const container = attendanceScrollRef.current
      const todayColumn = todayColumnRef.current
      if (!container) return

      if (todayColumn) {
        const left =
          todayColumn.offsetLeft - container.clientWidth / 2 + todayColumn.clientWidth / 2
        container.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
      } else {
        container.scrollTo({ left: 0 })
      }
    })

    return () => window.cancelAnimationFrame(frameId)
  }, [loading, monthYear, today, viewMode])

  const openBulkActionConfirm = () => {
    if (!canEdit || !supabase || bulkSavingRef.current) return
    if (!user?.id) {
      const message = 'Your session has expired. Please sign in again.'
      setErrorMessage(message)
      toast.error(message)
      return
    }
    if (filteredStudents.length === 0) return
    if (pendingCellsRef.current.size > 0) {
      const message = 'Wait for the current attendance save to finish, then try again.'
      setErrorMessage(message)
      toast.info(message)
      return
    }

    setErrorMessage('')
    setIsBulkConfirmOpen(true)
  }

  const confirmBulkAction = async () => {
    if (!canEdit || !supabase || bulkSavingRef.current) return
    if (!user?.id || filteredStudents.length === 0) {
      setIsBulkConfirmOpen(false)
      return
    }

    const dateLabel = formatReportDate(selectedDate)
    const actionLabel = BULK_ACTION_LABELS[bulkAction]
    const nextStatus = bulkAction === 'clear' ? '' : bulkAction
    const session = selectedSession
    bulkSavingRef.current = true
    setErrorMessage('')
    const previousStatuses = {}
    const rows = filteredStudents.map((student) => {
      const key = createAttendanceKey(student.id, selectedDate, session)
      previousStatuses[key] = attendance[key] ?? ''
      pendingCellsRef.current.add(key)
      return {
        student_id: student.id,
        attendance_date: selectedDate,
        session,
        status: nextStatus,
        marked_by: user.id,
      }
    })
    updatePendingCellSet()
    setBulkSaving(true)
    setAttendance((currentAttendance) => {
      const nextAttendance = { ...currentAttendance }
      for (const row of rows) {
        const key = createAttendanceKey(row.student_id, row.attendance_date, row.session)
        if (nextStatus) nextAttendance[key] = nextStatus
        else delete nextAttendance[key]
      }
      return nextAttendance
    })

    try {
      if (nextStatus) {
        const { data, error } = await supabase
          .from('attendance')
          .upsert(rows, { onConflict: 'student_id,attendance_date,session' })
          .select('student_id, attendance_date, session, status')
        if (error) throw error
        if (!Array.isArray(data) || data.length !== rows.length) {
          throw new Error('Some attendance records were not confirmed by the database.')
        }

        setAttendance((currentAttendance) => {
          const confirmedAttendance = { ...currentAttendance }
          for (const record of data) {
            const key = createAttendanceKey(
              record.student_id,
              String(record.attendance_date).slice(0, 10),
              normalizeAttendanceSession(record.session) || session,
            )
            confirmedAttendance[key] = record.status
          }
          return confirmedAttendance
        })
      } else {
        const { error } = await supabase
          .from('attendance')
          .delete()
          .in('student_id', rows.map((row) => row.student_id))
          .eq('attendance_date', selectedDate)
          .ilike('session', session)
        if (error) throw error
      }
      toast.success(
        `${actionLabel} for ${filteredStudents.length} students in the ${session} session on ${dateLabel}.`,
      )
    } catch (error) {
      console.error('[Attendance Bulk Save Error]', error)
      setAttendance((currentAttendance) => {
        const revertedAttendance = { ...currentAttendance }
        for (const [key, status] of Object.entries(previousStatuses)) {
          if (status) revertedAttendance[key] = status
          else delete revertedAttendance[key]
        }
        return revertedAttendance
      })
      const formattedMessage = formatAttendanceSaveError(
        error,
        `Unable to ${actionLabel.toLocaleLowerCase()}.`,
      )
      setErrorMessage(formattedMessage)
      toast.error(formattedMessage)
    } finally {
      for (const row of rows) {
        pendingCellsRef.current.delete(
          createAttendanceKey(row.student_id, row.attendance_date, row.session),
        )
      }
      bulkSavingRef.current = false
      updatePendingCellSet()
      setBulkSaving(false)
      setIsBulkConfirmOpen(false)
    }
  }

  const openWhatsApp = (message) => {
    const number = whatsappNumber.replace(/\D/g, '')
    const destination = number ? `https://wa.me/${number}` : 'https://wa.me/'
    const url = `${destination}?text=${encodeURIComponent(message)}`
    window.open(url, '_blank', 'noopener,noreferrer')
    setIsWhatsAppModalOpen(false)
  }

  const openWhatsAppReport = () => {
    setWhatsappStandards([...selectedStandards])
    setWhatsappSession(selectedSession)
    setIsWhatsAppModalOpen(true)
  }

  const buildAttendanceCsv = () => {
    if (loading || filteredStudents.length === 0) return

    const [year, month] = monthYear.split('-').map(Number)
    const dayHeaders = Array.from({ length: daysInMonth }, (_, index) => {
      const day = index + 1
      const weekday = new Date(year, month - 1, day).toLocaleDateString('en-US', {
        weekday: 'short',
      })
      return ATTENDANCE_SESSIONS.map(
        (session) => `${String(day).padStart(2, '0')} ${session} (${weekday})`,
      )
    })
    const getStudentSessionCounts = (studentId, session) =>
      monthCountsByStudentAndSession[studentId]?.[session] ?? calculateAttendanceCounts()
    const getStudentCombinedCounts = (studentId) =>
      monthCountsByStudentAndSession[studentId]?.combined ?? calculateAttendanceCounts()
    const countColumns = (counts) => [
      counts.totalP,
      counts.totalA,
      counts.totalL,
      counts.totalS,
      counts.totalH,
      `${counts.attendancePercentage.toFixed(1)}%`,
    ]
    const rows = filteredStudents.map((student, index) => {
      const dailyStatuses = Array.from({ length: daysInMonth }, (_, dayIndex) => {
        const date = getMonthDate(monthYear, dayIndex + 1)
        return ATTENDANCE_SESSIONS.map(
          (session) =>
            attendance[createAttendanceKey(student.id, date, session)] ?? '-',
        )
      }).flat()
      const sessionSummaryColumns = ATTENDANCE_SESSIONS.flatMap((session) =>
        countColumns(getStudentSessionCounts(student.id, session)),
      )

      return [
        index + 1,
        student.name,
        student.standard,
        ...dailyStatuses,
        ...sessionSummaryColumns,
        ...countColumns(getStudentCombinedCounts(student.id)),
      ]
    })
    const totalCountsBySession = Object.fromEntries(
      ATTENDANCE_SESSIONS.map((session) => [
        session,
        calculateAttendanceCounts(
          filteredStudents.flatMap((student) =>
            Array.from({ length: daysInMonth }, (_, dayIndex) =>
              attendance[
                createAttendanceKey(
                  student.id,
                  getMonthDate(monthYear, dayIndex + 1),
                  session,
                )
              ],
            ),
          ),
        ),
      ]),
    )
    const combinedTotalCounts = calculateAttendanceCounts(
      ATTENDANCE_SESSIONS.flatMap((session) =>
        filteredStudents.flatMap((student) =>
          Array.from({ length: daysInMonth }, (_, dayIndex) =>
            attendance[
              createAttendanceKey(
                student.id,
                getMonthDate(monthYear, dayIndex + 1),
                session,
              )
            ],
          ),
        ),
      ),
    )
    const dailyAttendedTotals = Array.from({ length: daysInMonth }, (_, dayIndex) =>
      ATTENDANCE_SESSIONS.map((session) => {
        const date = getMonthDate(monthYear, dayIndex + 1)
        const counts = calculateAttendanceCounts(
          filteredStudents.map(
            (student) => attendance[createAttendanceKey(student.id, date, session)],
          ),
        )
        return counts.totalP + counts.totalL
      }),
    ).flat()
    const totalSummaryColumns = [
      ...ATTENDANCE_SESSIONS.flatMap((session) => [
        totalCountsBySession[session].totalP,
        totalCountsBySession[session].totalA,
        totalCountsBySession[session].totalL,
        totalCountsBySession[session].totalS,
        totalCountsBySession[session].totalH,
        '',
      ]),
      combinedTotalCounts.totalP,
      combinedTotalCounts.totalA,
      combinedTotalCounts.totalL,
      combinedTotalCounts.totalS,
      combinedTotalCounts.totalH,
      '',
    ]
    const standardLabel = selectedStandards.length
      ? [...selectedStandards]
          .sort((first, second) => getStandardRank(first) - getStandardRank(second))
          .join('_')
      : 'All_Standards'

    const filename =
      `Young_Scholars_Attendance_${monthYear}_Both_Sessions_${sanitizeFilenamePart(standardLabel)}.csv`
    const headers = [
      'S.No',
      'Student Name',
      'Standard',
      ...dayHeaders.flat(),
      ...ATTENDANCE_SESSIONS.flatMap((session) => [
        `${session} Total Present`,
        `${session} Total Absent`,
        `${session} Total Latecomer`,
        `${session} Total Sunday`,
        `${session} Total Holiday`,
        `${session} Attendance %`,
      ]),
      'Combined Total Present',
      'Combined Total Absent',
      'Combined Total Latecomer',
      'Combined Total Sunday',
      'Combined Total Holiday',
      'Combined Attendance %',
    ]
    const footerRows = [
      [
        '',
        'Daily Attended Total (P + L; Morning, Evening)',
        '',
        ...dailyAttendedTotals,
        ...totalSummaryColumns,
      ],
    ]
    const csvContent = createCsvContent({
      headers,
      rows,
      footerRows,
    })

    return { filename, csvContent, monthYear, standardLabel }
  }

  const exportAttendance = () => {
    const report = buildAttendanceCsv()
    if (!report) return

    downloadCsvContent(report)
    toast.success(
      `Attendance report for both sessions downloaded for ${monthLabel} (${report.standardLabel})`,
    )
  }

  const saveAttendanceToDrive = async () => {
    if (isSavingToDrive) return

    setIsSavingToDrive(true)
    try {
      if (!isDriveSyncConfigured()) {
        toast.info('Google Drive sync is not configured.')
        return
      }
      if (!supabase) {
        throw new Error('Supabase is not configured. Check your .env file.')
      }

      const targetMonthYear = monthYear
      const targetMonthLabel = formatMonthLabel(targetMonthYear)
      const targetDaysInMonth = getDaysInMonth(targetMonthYear)
      const targetMonthStart = `${targetMonthYear}-01`
      const targetMonthEnd = getMonthDate(targetMonthYear, targetDaysInMonth)

      const [allActiveStudents, allAttendanceRecords] = await Promise.all([
        fetchActiveStudentsFromSupabase(),
        fetchMonthlyAttendanceFromSupabase(targetMonthStart, targetMonthEnd),
      ])

      const result = await syncBothSessionsAttendanceToDrive({
        year: Number(targetMonthYear.slice(0, 4)),
        monthLabel: targetMonthLabel,
        daysInMonth: targetDaysInMonth,
        students: allActiveStudents,
        attendanceRecords: allAttendanceRecords,
      })
      if (result.skipped) {
        toast.info('Google Drive sync is not configured.')
        return
      }

      const morningCount = result.morningCount ?? 0
      const eveningCount = result.eveningCount ?? 0
      toast.success(
        `${targetMonthLabel} Attendance synced to Drive (Morning: ${morningCount}, Evening: ${eveningCount})`,
        typeof result.fileUrl === 'string' ? result.fileUrl : undefined,
      )
    } catch (error) {
      toast.error(
        getErrorMessage(error, 'Unable to sync attendance to Google Drive.'),
      )
    } finally {
      setIsSavingToDrive(false)
    }
  }

  const copyReport = async (message = whatsappMessage) => {
    try {
      await navigator.clipboard.writeText(message)
      toast.success('Attendance report copied to clipboard')
    } catch (error) {
      showExactError(error, 'Unable to copy the report. Check your browser clipboard permissions.')
    }
  }

  useEffect(() => {
    if (!isWhatsAppModalOpen) return undefined

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsWhatsAppModalOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isWhatsAppModalOpen])

  return (
    <div className="w-full min-w-0 max-w-full space-y-5 pb-4">
      {!canEdit && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span className="font-semibold">View Only Mode:</span> Contact Admin to enable editing.
        </div>
      )}

      <header className="notebook-card w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-800 bg-white p-4 shadow-[3px_3px_0_0_#1e293b] sm:p-5">
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Monthly Attendance
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Track daily attendance for {monthLabel}.
            </p>
          </div>
          <QuoteOfTheDay />
        </div>
        <div className="flex min-w-0 flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          <div
            role="group"
            aria-label="Attendance view"
            className="flex min-w-0 rounded-xl bg-slate-100 p-1"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'monthly'}
              onClick={() => setViewMode('monthly')}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition sm:flex-none ${
                viewMode === 'monthly'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid aria-hidden="true" size={16} />
              Monthly Sheet
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'daily'}
              onClick={() => setViewMode('daily')}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition sm:flex-none ${
                viewMode === 'daily'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays aria-hidden="true" size={16} />
              Daily Quick-Mark
            </button>
          </div>
          <button
            type="button"
            onClick={openWhatsAppReport}
            aria-label="Open WhatsApp report for Morning and Evening sessions"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            <MessageCircle aria-hidden="true" size={17} />
            WhatsApp Report
            <span
              title={ATTENDANCE_SESSIONS.map((session) => {
                const summary = todaySummariesBySession[session]
                const counts = summary.counts
                return `${session}: ${counts.totalP} Present, ${counts.totalL} Latecomer, ${counts.totalA} Absent, ${counts.totalS} Sunday, ${counts.totalH} Holiday, ${summary.unmarked.length} Unmarked`
              }).join(' · ')}
              className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold sm:text-[11px]"
            >
              Today · M {todaySummariesBySession.Morning.counts.totalP + todaySummariesBySession.Morning.counts.totalL}
              {' / '}E {todaySummariesBySession.Evening.counts.totalP + todaySummariesBySession.Evening.counts.totalL}
            </span>
          </button>
          <button
            type="button"
            onClick={exportAttendance}
            disabled={loading || filteredStudents.length === 0}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <Download aria-hidden="true" size={16} />
            Export Excel / CSV
          </button>
          <button
            type="button"
            onClick={saveAttendanceToDrive}
            disabled={loading || students.length === 0 || isSavingToDrive}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-800 shadow-sm transition hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            {isSavingToDrive ? (
              <LoaderCircle aria-hidden="true" size={16} className="animate-spin" />
            ) : (
              <CloudUpload aria-hidden="true" size={16} />
            )}
            {isSavingToDrive ? 'Syncing…' : 'Save to Google Drive'}
          </button>
        </div>
      </header>

      <section
        aria-label="Attendance filters and controls"
        className="notebook-card w-full min-w-0 max-w-full space-y-4 rounded-2xl border-2 border-slate-800 bg-white p-4 shadow-[3px_3px_0_0_#1e293b] sm:p-5"
      >
        <div className="grid w-full min-w-0 max-w-full gap-4 lg:grid-cols-[190px_minmax(0,1fr)_minmax(220px,280px)] lg:items-end">
          <label className="block w-full min-w-0 max-w-full">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Month &amp; year
            </span>
            <input
              type="month"
              required
              value={monthYear}
              onChange={(event) => handleMonthChange(event.target.value)}
              className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
            />
          </label>
          <div className="w-full min-w-0 max-w-full">
            <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Standard
              </span>
              <span className="min-w-0 break-words text-xs text-slate-500">
                {selectedStandards.length
                  ? `Selected: ${[...selectedStandards]
                      .sort(
                        (first, second) =>
                          getStandardRank(first) - getStandardRank(second),
                      )
                      .join(', ')}`
                  : 'All Classes'}
              </span>
              {selectedStandards.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedStandards([])}
                  className="rounded px-1 text-xs font-semibold text-indigo-600 underline underline-offset-2 hover:text-indigo-800 focus-visible:outline-2 focus-visible:outline-indigo-600"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex w-full min-w-0 max-w-full flex-wrap gap-1.5 pb-1 sm:gap-2">
              {['All', ...STANDARDS].map((standard) => (
                <button
                  key={standard}
                  type="button"
                  aria-pressed={
                    standard === 'All'
                      ? selectedStandards.length === 0
                      : selectedStandards.includes(standard)
                  }
                  onClick={() =>
                    setSelectedStandards((current) =>
                      toggleStandardSelection(current, standard),
                    )
                  }
                  className={`notebook-filter-pill flex size-10 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                    (standard === 'All' && selectedStandards.length === 0) ||
                    selectedStandards.includes(standard)
                      ? 'is-selected'
                      : ''
                  }`}
                >
                  {standard}
                </button>
              ))}
            </div>
          </div>
          <label className="block w-full min-w-0 max-w-full">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Student name
            </span>
            <span className="relative block w-full min-w-0 max-w-full">
              <Search
                aria-hidden="true"
                size={17}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search students"
                className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-10 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  aria-label="Clear student search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X aria-hidden="true" size={15} />
                </button>
              )}
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:gap-4">
          <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Attendance session
          </span>
          <div
            role="group"
            aria-label="Attendance session"
            className="flex w-full rounded-xl bg-slate-100 p-1 sm:w-auto"
          >
            {ATTENDANCE_SESSIONS.map((session) => (
              <button
                key={session}
                type="button"
                aria-pressed={selectedSession === session}
                onClick={() => setSelectedSession(session)}
                className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition sm:flex-none ${
                  selectedSession === session
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {session}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500">
            Daily marking, monthly sheet, and bulk actions use this session. Reports and exports include both.
          </span>
        </div>

        <div className="flex w-full min-w-0 max-w-full flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
          <label className="block w-full min-w-0 max-w-full sm:max-w-xs">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Report date
            </span>
            <input
              type="date"
              min={monthStart}
              max={monthEnd}
              value={selectedDate}
              onChange={(event) => {
                const nextDate = event.target.value
                setSelectedDate(nextDate)
                followsCurrentPeriodRef.current =
                  monthYear === getCurrentMonth() && nextDate === getToday()
              }}
              className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
            />
          </label>
          <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            {viewMode === 'daily' && (
              <div className="flex min-w-0 items-center justify-between gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  disabled={selectedDate <= monthStart}
                  onClick={() => shiftSelectedDate(-1)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft aria-hidden="true" size={15} />
                  Previous Day
                </button>
                <button
                  type="button"
                  onClick={selectToday}
                  className="rounded-lg px-2.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-white"
                >
                  Today
                </button>
                <button
                  type="button"
                  disabled={selectedDate >= monthEnd}
                  onClick={() => shiftSelectedDate(1)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next Day
                  <ChevronRight aria-hidden="true" size={15} />
                </button>
              </div>
            )}
            {canEdit && (
              <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
                <label className="sr-only" htmlFor="attendance-bulk-action">
                  Bulk attendance action
                </label>
                <select
                  id="attendance-bulk-action"
                  value={bulkAction}
                  onChange={(event) => setBulkAction(event.target.value)}
                  disabled={bulkSaving}
                  className="w-full min-w-0 max-w-full flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 disabled:opacity-60"
                >
                  <option value="P">Mark All Present</option>
                  <option value="S">Mark All Sunday</option>
                  <option value="H">Mark All Holiday</option>
                  <option value="clear">Clear Day</option>
                </select>
                <button
                  type="button"
                  onClick={() => void openBulkActionConfirm()}
                  disabled={bulkSaving || filteredStudents.length === 0}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {bulkSaving && (
                    <LoaderCircle aria-hidden="true" size={16} className="animate-spin" />
                  )}
                  Apply
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
          <p className="min-w-0 flex-1 break-words">{errorMessage}</p>
          <button
            type="button"
            onClick={() => setErrorMessage('')}
            aria-label="Dismiss error"
            className="shrink-0 rounded p-0.5 text-rose-700 hover:bg-rose-100"
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
      )}

      <div
        role="group"
        aria-label="Attendance status legend"
        className="notebook-card flex flex-wrap items-center gap-2 rounded-2xl border-2 border-slate-800 bg-white px-4 py-3 shadow-[3px_3px_0_0_#1e293b]"
      >
        <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Status legend
        </span>
        {ATTENDANCE_STATUSES.map((status) => (
          <span
            key={status.code}
            className={`inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-1 text-xs font-semibold ${status.softClassName}`}
          >
            <span className="font-bold">{status.code}</span>
            <span>{status.label}</span>
          </span>
        ))}
        <BookOpen aria-hidden="true" size={18} className="ml-auto shrink-0 text-slate-400" />
      </div>

      {viewMode === 'daily' ? (
        <section className="notebook-card w-full min-w-0 max-w-full overflow-hidden rounded-2xl border-2 border-slate-800 bg-white shadow-[3px_3px_0_0_#1e293b]">
          <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-slate-900">Daily Quick-Mark</h3>
                <p className="mt-1 text-xs text-slate-500">
                  {selectedSession} session · {formatReportDate(selectedDate)} · {filteredStudents.length} student{filteredStudents.length === 1 ? '' : 's'}
                </p>
              </div>
              <p className="text-sm font-semibold text-slate-700">
                Marked <span className="text-indigo-700">{quickMarkSummary.marked}</span> of {quickMarkSummary.total} students
              </p>
            </div>
            <div
              role="progressbar"
              aria-label="Attendance marked"
              aria-valuenow={quickMarkSummary.marked}
              aria-valuemin={0}
              aria-valuemax={quickMarkSummary.total}
              className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"
            >
              <div
                className="h-full rounded-full bg-indigo-500 transition-all"
                style={{
                  width: `${quickMarkSummary.total ? (quickMarkSummary.marked / quickMarkSummary.total) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
          {loading ? (
            <Skeleton variant="cards" rows={5} className="p-4 sm:grid-cols-2 lg:grid-cols-2" />
          ) : !errorMessage && filteredStudents.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <h4 className="font-semibold text-slate-900">No students found</h4>
              <p className="mt-1 text-sm text-slate-500">
                {searchText || selectedStandards.length > 0
                  ? 'Try changing your search or standard filter.'
                  : 'Add active students in Students & Fees to start taking attendance.'}
              </p>
            </div>
          ) : !errorMessage ? (
            <div className="divide-y divide-slate-100">
              {filteredStudents.map((student) => {
                const key = createAttendanceKey(student.id, selectedDate, selectedSession)
                const status = attendance[key] ?? ''
                const isPending = pendingCells.has(key)
                return (
                  <article
                    key={student.id}
                    className="flex flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-sm font-bold text-indigo-700">
                        {student.name.trim().charAt(0).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <h4 className="truncate font-semibold text-slate-900">{student.name}</h4>
                        <span className="mt-1 inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                          {student.standard}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 sm:w-60">
                      {ATTENDANCE_STATUSES.map((statusOption) => {
                        const selected = status === statusOption.code
                        return (
                          <button
                            key={statusOption.code}
                            type="button"
                            disabled={!canEdit || isPending || bulkSaving}
                            aria-pressed={selected}
                            aria-label={`${statusOption.label} (${statusOption.code}): ${student.name}`}
                            title={`${statusOption.label} (${statusOption.code})`}
                            onClick={() =>
                              void selectCellStatus(student.id, selectedDate, statusOption.code)
                            }
                            className={`inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default disabled:opacity-60 ${
                              selected
                                ? statusOption.activeClassName
                                : statusOption.softClassName
                            }`}
                          >
                            {isPending && selected ? (
                              <LoaderCircle aria-hidden="true" size={16} className="animate-spin" />
                            ) : (
                              statusOption.code
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </article>
                )
              })}
            </div>
          ) : null}
        </section>
      ) : (
        <section className="notebook-card w-full min-w-0 max-w-full overflow-hidden rounded-2xl border-2 border-slate-800 bg-white shadow-[3px_3px_0_0_#1e293b]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <h3 className="font-semibold text-slate-900">Monthly attendance sheet</h3>
              <p className="mt-1 text-xs text-slate-500">
                {selectedSession} session · {monthLabel} · {filteredStudents.length} student{filteredStudents.length === 1 ? '' : 's'}
              </p>
              <p className="mt-1 text-[11px] leading-4 text-slate-500 sm:hidden">
                Swipe horizontally to view dates. Tap a cell to apply the selected Quick Brush.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div
                role="group"
                aria-label="Monthly attendance quick brush"
                className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1"
              >
                <span className="px-2 text-[11px] font-semibold text-slate-500">
                  Quick Brush
                </span>
                <button
                  type="button"
                  aria-pressed={quickBrush === 'cycle'}
                  onClick={() => setQuickBrush('cycle')}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    quickBrush === 'cycle'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:bg-white/70'
                  }`}
                >
                  Click to Cycle
                </button>
                {ATTENDANCE_STATUSES.map((statusOption) => (
                  <button
                    key={statusOption.code}
                    type="button"
                    title={`Use ${statusOption.label} brush`}
                    aria-label={`Use ${statusOption.label} brush`}
                    aria-pressed={quickBrush === statusOption.code}
                    onClick={() => setQuickBrush(statusOption.code)}
                    className={`min-w-8 rounded-lg px-2 py-1.5 text-xs font-bold transition ${
                      quickBrush === statusOption.code
                        ? statusOption.activeClassName
                        : statusOption.softClassName
                    }`}
                  >
                    {statusOption.code}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={quickBrush === 'clear'}
                  onClick={() => setQuickBrush('clear')}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    quickBrush === 'clear'
                      ? 'bg-slate-700 text-white shadow-sm'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Clear
                </button>
              </div>
              {monthYear === getCurrentMonth() && (
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50"
                >
                  Jump to Today
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <Skeleton
              variant="table"
              rows={7}
              columns={Math.min(daysInMonth * ATTENDANCE_SESSIONS.length, 20) + 5}
            />
          ) : !errorMessage && filteredStudents.length === 0 ? (
            <div className="flex min-h-56 flex-col items-center justify-center px-5 text-center">
              <h4 className="font-semibold text-slate-900">No students found</h4>
              <p className="mt-1 max-w-sm text-sm leading-6 text-slate-500">
                {searchText || selectedStandards.length > 0
                  ? 'Try changing your search or standard filter.'
                  : 'Add active students in Students & Fees to start taking attendance.'}
              </p>
            </div>
          ) : !errorMessage ? (
            <div ref={attendanceScrollRef} className="w-full min-w-0 max-w-full max-h-[70vh] overflow-x-auto overflow-y-auto overscroll-x-contain">
              <table className="w-max min-w-full border-separate border-spacing-0 text-center text-xs">
                <thead className="sticky top-0 z-30">
                  <tr>
                    <th
                      scope="col"
                      className="sticky left-0 z-40 min-w-32 border-b border-r border-slate-200 bg-slate-50 px-3 py-3 text-left font-semibold uppercase tracking-wide text-slate-500 shadow-[4px_0_8px_-6px_rgba(15,23,42,0.3)] sm:min-w-52 sm:px-4"
                    >
                      Student
                    </th>
                    {Array.from({ length: daysInMonth }, (_, index) => {
                      const date = getMonthDate(monthYear, index + 1)
                      const weekday = new Date(
                        Number(monthYear.slice(0, 4)),
                        Number(monthYear.slice(5, 7)) - 1,
                        index + 1,
                      ).getDay()
                      const isToday = date === today
                      const isWeekend = weekday === 0 || weekday === 6
                      return (
                        <th
                          key={date}
                          ref={isToday ? todayColumnRef : null}
                          scope="col"
                          className={`w-12 min-w-12 border-b border-slate-200 px-1 py-2 ${
                            isToday
                              ? 'border-x-2 border-indigo-400 bg-indigo-50 text-indigo-700'
                              : isWeekend
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-slate-50 text-slate-500'
                          }`}
                        >
                          <span className="block text-sm font-bold text-slate-800">{index + 1}</span>
                          <span className="mt-0.5 block text-[10px] font-medium">
                            {WEEKDAY_INITIALS[weekday]}
                          </span>
                        </th>
                      )
                    })}
                    <th
                      scope="col"
                      title="Total Present"
                      className="w-12 min-w-12 border-b border-l border-slate-200 bg-slate-50 px-1 py-3 font-semibold text-emerald-700 md:sticky md:right-44 md:z-40 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]"
                    >
                      P
                    </th>
                    <th
                      scope="col"
                      title="Total Absent"
                      className="w-12 min-w-12 border-b border-l border-slate-200 bg-slate-50 px-1 py-3 font-semibold text-rose-700 md:sticky md:right-32 md:z-40 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]"
                    >
                      A
                    </th>
                    <th
                      scope="col"
                      title="Total Latecomer"
                      className="w-12 min-w-12 border-b border-l border-slate-200 bg-slate-50 px-1 py-3 font-semibold text-amber-700 md:sticky md:right-20 md:z-40 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]"
                    >
                      L
                    </th>
                    <th
                      scope="col"
                      className="w-20 min-w-20 border-b border-l border-slate-200 bg-slate-50 px-1 py-3 font-semibold text-slate-700 md:sticky md:right-0 md:z-40 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]"
                    >
                      Att. %
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((student) => {
                    const counts =
                      monthCountsByStudent[student.id] ?? calculateAttendanceCounts()
                    return (
                      <tr key={student.id} className="group">
                        <th
                          scope="row"
                          className="sticky left-0 z-20 min-w-32 border-b border-r border-slate-100 bg-white px-3 py-2.5 text-left shadow-[4px_0_8px_-6px_rgba(15,23,42,0.25)] group-hover:bg-slate-50 sm:min-w-52 sm:px-4"
                        >
                          <span className="block max-w-28 truncate font-semibold text-slate-800 sm:max-w-48">
                            {student.name}
                          </span>
                          <span className="mt-1 inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {student.standard}
                          </span>
                        </th>
                        {Array.from({ length: daysInMonth }, (_, index) => {
                          const date = getMonthDate(monthYear, index + 1)
                          const key = createAttendanceKey(student.id, date, selectedSession)
                          const status = attendance[key] ?? ''
                          const weekday = new Date(
                            Number(monthYear.slice(0, 4)),
                            Number(monthYear.slice(5, 7)) - 1,
                            index + 1,
                          ).getDay()
                          const isToday = date === today
                          const isWeekend = weekday === 0 || weekday === 6
                          const isPending = pendingCells.has(key)
                          const statusOption = ATTENDANCE_STATUS_BY_CODE[status]
                          const statusStyle =
                            statusOption?.cellClassName ??
                            'border-dashed border-slate-200 bg-white text-slate-300 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-500'
                          return (
                            <td
                              key={date}
                              className={`border-b border-slate-100 px-0 py-1.5 sm:px-1 ${
                                isToday
                                  ? 'border-x border-indigo-100 bg-indigo-50/50'
                                  : isWeekend
                                    ? 'bg-slate-50/70'
                                    : ''
                              }`}
                            >
                              <button
                                type="button"
                                disabled={!canEdit || isPending || bulkSaving}
                                onClick={() => void handleMonthlyCellClick(student.id, date)}
                                title={`${statusOption?.label ?? 'Unmarked'}${quickBrush === 'cycle' ? ' · Click to cycle' : ` · Brush: ${quickBrush === 'clear' ? 'Clear' : ATTENDANCE_STATUS_BY_CODE[quickBrush]?.label}`}`}
                                aria-label={`${student.name}, ${date}: ${statusOption?.label ?? 'unmarked'}`}
                                className={`mx-auto flex size-11 items-center justify-center rounded-lg border text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-600 disabled:cursor-default sm:size-8 ${statusStyle} ${
                                  isPending ? 'animate-pulse' : ''
                                } ${!canEdit && !status ? 'opacity-60' : ''}`}
                              >
                                {status}
                              </button>
                            </td>
                          )
                        })}
                        <td className="border-b border-l border-slate-100 bg-white px-1 py-2 group-hover:bg-slate-50 md:sticky md:right-44 md:z-10 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.22)]">
                          <span className="inline-flex min-w-7 justify-center rounded-full bg-emerald-100 px-1.5 py-1 font-bold text-emerald-700">
                            {counts.totalP}
                          </span>
                        </td>
                        <td className="border-b border-l border-slate-100 bg-white px-1 py-2 group-hover:bg-slate-50 md:sticky md:right-32 md:z-10 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.22)]">
                          <span className="inline-flex min-w-7 justify-center rounded-full bg-rose-100 px-1.5 py-1 font-bold text-rose-700">
                            {counts.totalA}
                          </span>
                        </td>
                        <td className="border-b border-l border-slate-100 bg-white px-1 py-2 group-hover:bg-slate-50 md:sticky md:right-20 md:z-10 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.22)]">
                          <span className="inline-flex min-w-7 justify-center rounded-full bg-amber-100 px-1.5 py-1 font-bold text-amber-700">
                            {counts.totalL}
                          </span>
                        </td>
                        <td
                          title={`Sunday: ${counts.totalS} · Holiday: ${counts.totalH}`}
                          aria-label={`Attendance ${counts.attendancePercentage.toFixed(1)}%; Sunday ${counts.totalS}; Holiday ${counts.totalH}`}
                          className="border-b border-l border-slate-100 bg-white px-1 py-2 group-hover:bg-slate-50 md:sticky md:right-0 md:z-10 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.22)]"
                        >
                          <span className="inline-flex min-w-14 justify-center rounded-full bg-slate-100 px-1.5 py-1 font-bold text-slate-700">
                            {counts.attendancePercentage.toFixed(1)}%
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th
                      scope="row"
                      className="sticky bottom-0 left-0 z-20 w-32 min-w-32 max-w-32 border-t border-r border-slate-200 bg-slate-50 px-3 py-3 text-left font-semibold text-slate-700 shadow-[4px_0_8px_-6px_rgba(15,23,42,0.3)] sm:w-52 sm:min-w-52 sm:max-w-none sm:px-4"
                    >
                      <span className="block truncate">Daily attended (P + L)</span>
                    </th>
                    {dailyAttendanceSummaries.map((daySummary, index) => {
                      const date = getMonthDate(monthYear, index + 1)
                      const weekday = new Date(
                        Number(monthYear.slice(0, 4)),
                        Number(monthYear.slice(5, 7)) - 1,
                        index + 1,
                      ).getDay()
                      const isToday = date === today
                      const isWeekend = weekday === 0 || weekday === 6
                      return (
                        <td
                          key={date}
                          className={`sticky bottom-0 z-10 border-t border-slate-200 px-1 py-3 font-bold ${
                            isToday
                              ? 'border-x border-indigo-200 bg-indigo-50'
                              : isWeekend
                                ? 'bg-slate-100'
                                : 'bg-slate-50'
                          }`}
                        >
                          <span
                            className={
                              daySummary.dayIndicator === 'S'
                                ? 'text-sky-700'
                                : daySummary.dayIndicator === 'H'
                                  ? 'text-violet-700'
                                  : daySummary.dayIndicator
                                    ? 'text-slate-700'
                                    : 'text-emerald-700'
                            }
                          >
                            {daySummary.dayIndicator || daySummary.attended}
                          </span>
                        </td>
                      )
                    })}
                    <td className="sticky bottom-0 border-t border-l border-slate-200 bg-slate-50 md:right-44 md:z-20 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]" />
                    <td className="sticky bottom-0 border-t border-l border-slate-200 bg-slate-50 md:right-32 md:z-20 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]" />
                    <td className="sticky bottom-0 border-t border-l border-slate-200 bg-slate-50 md:right-20 md:z-20 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]" />
                    <td className="sticky bottom-0 border-t border-l border-slate-200 bg-slate-50 md:right-0 md:z-20 md:shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.3)]" />
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : null}
        </section>
      )}

      {isWhatsAppModalOpen && (
        <div
          className="modal-backdrop fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-slate-950/45 px-4 py-4 backdrop-blur-[2px] sm:py-6"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsWhatsAppModalOpen(false)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="whatsapp-report-title"
            className="modal-panel w-full min-w-0 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-3xl border border-white/70 bg-white p-4 shadow-2xl shadow-slate-950/20 sm:max-w-3xl sm:p-7"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                  <MessageCircle aria-hidden="true" size={21} />
                </span>
                <div className="min-w-0">
                  <h2 id="whatsapp-report-title" className="text-lg font-bold text-slate-900">
                    WhatsApp Attendance Report
                  </h2>
                  <p className="mt-1 break-words text-sm text-slate-500">
                    Choose classes and session · {formatReportDate(selectedDate)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsWhatsAppModalOpen(false)}
                aria-label="Close WhatsApp report"
                className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X aria-hidden="true" size={19} />
              </button>
            </div>
            <div className="mt-5 space-y-4">
              <div>
                <p className="mb-2 text-sm font-semibold text-slate-700">Classes</p>
                <div className="flex w-full min-w-0 flex-wrap gap-1.5 sm:gap-2">
                  {['All', ...STANDARDS].map((standard) => {
                    const isSelected =
                      standard === 'All'
                        ? whatsappStandards.length === 0
                        : whatsappStandards.includes(standard)
                    return (
                      <button
                        key={standard}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() =>
                          setWhatsappStandards((current) =>
                            toggleStandardSelection(current, standard),
                          )
                        }
                        className={`notebook-filter-pill flex size-9 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                          isSelected ? 'is-selected' : ''
                        }`}
                      >
                        {standard}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div>
                <p className="mb-2 text-sm font-semibold text-slate-700">Session</p>
                <div
                  role="group"
                  aria-label="WhatsApp report session"
                  className="flex w-full rounded-xl bg-slate-100 p-1 sm:w-auto"
                >
                  {ATTENDANCE_SESSIONS.map((session) => (
                    <button
                      key={session}
                      type="button"
                      aria-pressed={whatsappSession === session}
                      onClick={() => setWhatsappSession(session)}
                      className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition sm:flex-none ${
                        whatsappSession === session
                          ? 'bg-white text-indigo-700 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {session}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <label className="mt-5 block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">
                WhatsApp number <span className="font-normal text-slate-500">(optional)</span>
              </span>
              <span className="relative block">
                <Smartphone
                  aria-hidden="true"
                  size={17}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="tel"
                  inputMode="numeric"
                  value={whatsappNumber}
                  onChange={(event) => updateWhatsappNumber(event.target.value)}
                  placeholder="919876543210"
                  className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm text-slate-700 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                />
              </span>
              <span className="mt-1.5 block text-xs text-slate-500">
                Include country code and number. Leave blank to choose a contact or group in WhatsApp.
              </span>
            </label>
            <div className="mt-5 min-w-0 rounded-2xl border border-emerald-100 bg-emerald-50/70 p-3 sm:p-4">
              <h3 className="mb-2 text-sm font-bold text-emerald-900">Live report preview</h3>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl rounded-tl-sm bg-white p-3 font-sans text-xs leading-5 text-slate-700 shadow-sm sm:p-4 sm:text-sm sm:leading-6">
                {whatsappMessage}
              </pre>
            </div>
            <div className="mt-4 grid min-w-0 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => openWhatsApp(whatsappMessage)}
                disabled={whatsappReportStandards.length === 0}
                className="inline-flex min-w-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <MessageCircle aria-hidden="true" size={17} />
                Send Combined on WhatsApp
              </button>
              <button
                type="button"
                onClick={() => void copyReport()}
                className="inline-flex min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <Clipboard aria-hidden="true" size={16} />
                Copy Report
              </button>
            </div>
            {whatsappReportStandards.length >= 2 && (
              <div className="mt-4 min-w-0 rounded-2xl border border-slate-200 p-3">
                <p className="mb-2 text-xs font-semibold text-slate-600">
                  Send Individually by Class
                </p>
                <div className="flex min-w-0 flex-wrap gap-2">
                  {whatsappReportStandards.map((standard) => (
                    <button
                      key={standard}
                      type="button"
                      onClick={() =>
                        openWhatsApp(
                          formatAttendanceReport({
                            students,
                            attendance,
                            date: selectedDate,
                            session: whatsappSession,
                            standards: [standard],
                          }),
                        )
                      }
                      className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                    >
                      <MessageCircle aria-hidden="true" size={14} />
                      WhatsApp {standard}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      <ConfirmModal
        isOpen={isBulkConfirmOpen}
        title={
          bulkAction === 'clear'
            ? 'Clear marks for the filtered students?'
            : `${BULK_ACTION_LABELS[bulkAction]}?`
        }
        message={
          bulkAction === 'clear'
            ? `This will delete ${selectedSession.toLowerCase()} attendance marks for ${filteredStudents.length} filtered student${filteredStudents.length === 1 ? '' : 's'} on ${formatReportDate(selectedDate)}.`
            : `This will mark ${filteredStudents.length} filtered student${filteredStudents.length === 1 ? '' : 's'} as ${ATTENDANCE_STATUS_BY_CODE[bulkAction]?.label?.toLowerCase()} for the ${selectedSession.toLowerCase()} session on ${formatReportDate(selectedDate)}. Any existing marks in that session will be replaced.`
        }
        confirmText={BULK_ACTION_LABELS[bulkAction]}
        cancelText="Cancel"
        variant={bulkAction === 'clear' ? 'danger' : 'primary'}
        loading={bulkSaving}
        onConfirm={() => void confirmBulkAction()}
        onCancel={() => setIsBulkConfirmOpen(false)}
      />
    </div>
  )
}

export default AttendancePage
