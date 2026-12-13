import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CloudUpload,
  Download,
  IndianRupee,
  LoaderCircle,
  Plus,
  Search,
  UsersRound,
  X,
} from 'lucide-react'
import ConfirmModal from '../components/ConfirmModal.jsx'
import Skeleton from '../components/Skeleton.jsx'
import { STANDARDS } from '../constants/standards.js'
import { useToast } from '../context/ToastContext.jsx'
import { useAuth } from '../context/useAuth.js'
import { supabase } from '../lib/supabase.js'
import { fetchAllRows, getErrorMessage } from '../lib/supabaseHelpers.js'
import {
  formatMonthLabel,
  isDriveSyncConfigured,
  syncStudentsAndFeesToDrive as syncStudentsAndFeesPayload,
} from '../utils/driveSync.js'
import {
  createCsvContent,
  downloadCsvContent,
  sanitizeFilenamePart,
} from '../utils/exportCsv.js'

const STUDENT_STANDARDS = STANDARDS
const STUDENT_SELECT_FIELDS =
  'id, name, standard, father_name, mobile_number, additional_mobile_number, is_active, created_at'

function getCurrentMonth() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function getToday() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getFeeValues(fee) {
  return {
    status: fee?.status ?? 'Not Paid',
    amount_paid: String(fee?.amount_paid ?? 0),
    paid_date: fee?.paid_date ?? '',
  }
}

function validateStudentForm(form) {
  const errors = {}
  if (!form.name.trim()) errors.name = 'Student name is required.'
  if (!STUDENT_STANDARDS.includes(form.standard)) {
    errors.standard = 'Choose a standard from 1st to 12th.'
  }
  if (!form.fatherName.trim()) errors.fatherName = 'Father name is required.'
  if (!/^\d{10}$/.test(form.mobileNumber)) {
    errors.mobileNumber = 'Enter a valid 10-digit mobile number.'
  }
  if (form.additionalMobileNumber && !/^\d{10}$/.test(form.additionalMobileNumber)) {
    errors.additionalMobileNumber = 'Enter a valid 10-digit number or leave this blank.'
  }
  return errors
}

function StudentContactDetails({ student }) {
  return (
    <div className="mt-2 space-y-1 text-xs leading-5 text-slate-500">
      <p>
        <span className="font-medium text-slate-600">Father:</span>{' '}
        {student.father_name || '—'}
      </p>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="font-medium text-slate-600">Mobile:</span>
        {student.mobile_number ? (
          <a
            href={`tel:${student.mobile_number}`}
            className="text-indigo-700 hover:underline"
          >
            {student.mobile_number}
          </a>
        ) : (
          <span>—</span>
        )}
        {student.additional_mobile_number && (
          <>
            <span className="font-medium text-slate-600">Additional:</span>
            <a
              href={`tel:${student.additional_mobile_number}`}
              className="text-indigo-700 hover:underline"
            >
              {student.additional_mobile_number}
            </a>
          </>
        )}
      </div>
    </div>
  )
}

function formatCurrency(amount) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0)
}

function formatDate(date) {
  if (!date) return '—'
  const parsedDate = new Date(`${date}T00:00:00`)
  return Number.isNaN(parsedDate.getTime())
    ? date
    : parsedDate.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
}

function FeeStatusBadge({ status }) {
  const isPaid = status === 'Paid'
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
        isPaid ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
      }`}
    >
      {status}
    </span>
  )
}

function FeeEditor({ values, onChange, disabled }) {
  return (
    <div className="grid w-full min-w-0 max-w-full gap-3 sm:grid-cols-3 md:min-w-[26rem] md:gap-2">
      <div role="group" aria-label="Fee status" className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
        {['Paid', 'Not Paid'].map((status) => {
          const isSelected = values.status === status
          const isPaid = status === 'Paid'
          return (
            <button
              key={status}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              onClick={() => {
                if (!isSelected) onChange('status', status)
              }}
              className={`flex-1 rounded-lg px-2.5 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-60 ${
                isSelected
                  ? isPaid
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              {status}
            </button>
          )
        })}
      </div>

      <label className="relative block w-full min-w-0 max-w-full">
        <span className="sr-only">Amount paid in rupees</span>
        <IndianRupee
          aria-hidden="true"
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
        />
        <input
          type="number"
          min="0"
          step="0.01"
          value={values.amount_paid}
          onChange={(event) => onChange('amount_paid', event.target.value)}
          disabled={disabled}
          className="w-full min-w-0 max-w-full rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50"
        />
      </label>

      <label className="block w-full min-w-0 max-w-full">
        <span className="sr-only">Paid date</span>
        <input
          type="date"
          value={values.paid_date}
          onChange={(event) => onChange('paid_date', event.target.value)}
          disabled={disabled}
          className="w-full min-w-0 max-w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50"
        />
      </label>
    </div>
  )
}

function FeeReadOnly({ values }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <FeeStatusBadge status={values.status} />
      <span className="font-medium text-slate-700">{formatCurrency(values.amount_paid)}</span>
      <span className="text-slate-500">{formatDate(values.paid_date)}</span>
    </div>
  )
}

function SummaryCard({ label, value, tone = 'slate', icon: Icon }) {
  const tones = {
    indigo: 'bg-indigo-50 text-indigo-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    rose: 'bg-rose-50 text-rose-700',
    amber: 'bg-amber-50 text-amber-700',
  }

  return (
    <article className="notebook-card w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-800 bg-white p-3 shadow-[3px_3px_0_0_#1e293b] sm:p-5">
      <div className="flex min-w-0 items-start justify-between gap-2 sm:items-center sm:gap-3">
        <p className="min-w-0 break-words text-xs font-medium text-slate-500 sm:text-sm">{label}</p>
        <span className={`flex size-9 items-center justify-center rounded-xl ${tones[tone]}`}>
          <Icon aria-hidden="true" size={18} />
        </span>
      </div>
      <p className="mt-3 min-w-0 text-xl font-bold tracking-tight text-slate-900 [overflow-wrap:anywhere] sm:text-2xl">{value}</p>
    </article>
  )
}

function StudentsFeesPage() {
  const { user, canEdit, canViewFees } = useAuth()
  const { toast } = useToast()
  const [monthYear, setMonthYear] = useState(getCurrentMonth)
  const [standardFilter, setStandardFilter] = useState('All')
  const [searchText, setSearchText] = useState('')
  const [showRemoved, setShowRemoved] = useState(false)
  const [students, setStudents] = useState([])
  const [fees, setFees] = useState([])
  const [draftFees, setDraftFees] = useState({})
  const draftFeesRef = useRef(draftFees)
  const monthYearRef = useRef(monthYear)
  const followsCurrentPeriodRef = useRef(true)
  const lastObservedDateRef = useRef(getToday())
  const [loading, setLoading] = useState(true)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [errorMessage, setErrorMessage] = useState('')
  const [busyStudentIds, setBusyStudentIds] = useState(() => new Set())
  const [savingStudentIds, setSavingStudentIds] = useState(() => new Set())
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [pendingRemoveStudent, setPendingRemoveStudent] = useState(null)
  const [pendingRestoreStudent, setPendingRestoreStudent] = useState(null)
  const [editingStudent, setEditingStudent] = useState(null)
  const [studentForm, setStudentForm] = useState({
    name: '',
    standard: '1st',
    fatherName: '',
    mobileNumber: '',
    additionalMobileNumber: '',
  })
  const [hasSubmittedStudentForm, setHasSubmittedStudentForm] = useState(false)
  const [isSavingStudent, setIsSavingStudent] = useState(false)
  const [isSyncingStudents, setIsSyncingStudents] = useState(false)
  const addStudentInputRef = useRef(null)
  const studentFormErrors = hasSubmittedStudentForm ? validateStudentForm(studentForm) : {}
  const selectedMonthLabel = formatMonthLabel(monthYear)

  useEffect(() => {
    draftFeesRef.current = draftFees
  }, [draftFees])

  useEffect(() => {
    monthYearRef.current = monthYear
  }, [monthYear])

  useEffect(() => {
    const syncCurrentMonth = () => {
      const currentDate = getToday()
      if (currentDate === lastObservedDateRef.current) return

      const currentMonth = currentDate.slice(0, 7)
      const needsMonthChange = currentMonth !== monthYearRef.current
      if (
        followsCurrentPeriodRef.current &&
        needsMonthChange &&
        Object.keys(draftFeesRef.current).length > 0
      ) {
        return
      }

      lastObservedDateRef.current = currentDate
      if (!followsCurrentPeriodRef.current || !needsMonthChange) return

      monthYearRef.current = currentMonth
      setMonthYear(currentMonth)
    }

    const intervalId = window.setInterval(syncCurrentMonth, 60_000)
    window.addEventListener('focus', syncCurrentMonth)
    document.addEventListener('visibilitychange', syncCurrentMonth)

    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', syncCurrentMonth)
      document.removeEventListener('visibilitychange', syncCurrentMonth)
    }
  }, [])

  useEffect(() => {
    let isCurrent = true
    const timerId = window.setTimeout(async () => {
      setLoading(true)
      setErrorMessage('')

      if (!canViewFees) {
        setStudents([])
        setFees([])
        setDraftFees({})
        setLoading(false)
        return
      }

      if (!supabase) {
        setStudents([])
        setFees([])
        setErrorMessage('Supabase is not configured. Check your .env file.')
        setLoading(false)
        return
      }

      try {
        const [loadedStudents, loadedFees] = await Promise.all([
          fetchAllRows((from, to) => {
            let query = supabase
              .from('students')
              .select(STUDENT_SELECT_FIELDS)
              .order('name', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)

            if (!showRemoved) {
              query = query.eq('is_active', true)
            }
            return query
          }),
          fetchAllRows((from, to) =>
            supabase
              .from('fees')
              .select('id, student_id, month_year, status, amount_paid, paid_date, updated_by')
              .eq('month_year', monthYear)
              .order('student_id', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to),
          ),
        ])

        if (!isCurrent) return

        setStudents(loadedStudents)
        setFees(loadedFees)
        setDraftFees({})
      } catch (error) {
        if (!isCurrent) return
        setStudents([])
        setFees([])
        setDraftFees({})
        setErrorMessage(
          getErrorMessage(error, 'Unable to load students and fees.'),
        )
      } finally {
        if (isCurrent) setLoading(false)
      }
    }, 0)

    return () => {
      isCurrent = false
      window.clearTimeout(timerId)
    }
  }, [monthYear, showRemoved, refreshVersion, canViewFees])

  useEffect(() => {
    if (!isAddModalOpen) return undefined

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isSavingStudent) {
        setIsAddModalOpen(false)
        setEditingStudent(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    addStudentInputRef.current?.focus()
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isAddModalOpen, isSavingStudent])

  const feeByStudent = useMemo(
    () => new Map(fees.map((fee) => [fee.student_id, fee])),
    [fees],
  )

  const filteredStudents = useMemo(() => {
    const normalizedSearch = searchText.trim().toLocaleLowerCase()

    return students.filter((student) => {
      const matchesStandard =
        standardFilter === 'All' || student.standard === standardFilter
      const matchesSearch =
        !normalizedSearch ||
        [
          student.name,
          student.father_name,
          student.mobile_number,
          student.additional_mobile_number,
        ]
          .filter(Boolean)
          .some((value) => value.toLocaleLowerCase().includes(normalizedSearch))
      return matchesStandard && matchesSearch
    })
  }, [students, standardFilter, searchText])

  const summary = useMemo(() => {
    return filteredStudents.reduce(
      (totals, student) => {
        const fee = feeByStudent.get(student.id)
        const status = fee?.status ?? 'Not Paid'
        totals.total += 1
        if (status === 'Paid') totals.paid += 1
        else totals.notPaid += 1
        totals.amount += Number(fee?.amount_paid) || 0
        return totals
      },
      { total: 0, paid: 0, notPaid: 0, amount: 0 },
    )
  }, [filteredStudents, feeByStudent])
  const paidPercentage = summary.total
    ? Math.round((summary.paid / summary.total) * 100)
    : 0

  const getValuesForStudent = (studentId) =>
    draftFees[studentId] ?? getFeeValues(feeByStudent.get(studentId))

  const isDirty = (studentId) => {
    const draft = draftFees[studentId]
    if (!draft) return false

    const original = getFeeValues(feeByStudent.get(studentId))
    return (
      draft.status !== original.status ||
      (Number(draft.amount_paid) || 0) !== (Number(original.amount_paid) || 0) ||
      draft.paid_date !== original.paid_date
    )
  }

  const updateFeeDraft = (studentId, field, value) => {
    const currentValues = getValuesForStudent(studentId)
    let nextValues = { ...currentValues, [field]: value }

    if (field === 'status' && value === 'Paid' && !currentValues.paid_date) {
      nextValues = { ...nextValues, paid_date: getToday() }
    } else if (field === 'status' && value === 'Not Paid') {
      nextValues = { ...nextValues, amount_paid: '0', paid_date: '' }
    }

    setDraftFees((currentDrafts) => ({
      ...currentDrafts,
      [studentId]: nextValues,
    }))
  }

  const setStudentBusy = (studentId, isBusy) => {
    setBusyStudentIds((currentIds) => {
      const nextIds = new Set(currentIds)
      if (isBusy) nextIds.add(studentId)
      else nextIds.delete(studentId)
      return nextIds
    })
  }

  const setStudentSaving = (studentId, isSaving) => {
    setSavingStudentIds((currentIds) => {
      const nextIds = new Set(currentIds)
      if (isSaving) nextIds.add(studentId)
      else nextIds.delete(studentId)
      return nextIds
    })
  }

  const saveFee = async (student) => {
    if (!canEdit || !supabase || busyStudentIds.has(student.id)) return
    if (!user?.id) {
      setErrorMessage('Your session has expired. Please sign in again.')
      return
    }

    const values = getValuesForStudent(student.id)
    const amountPaid = values.amount_paid === '' ? 0 : Number(values.amount_paid)
    if (!Number.isFinite(amountPaid) || amountPaid < 0) {
      setErrorMessage('Amount paid must be a valid number greater than or equal to zero.')
      return
    }

    const targetMonthYear = monthYear
    setStudentBusy(student.id, true)
    setStudentSaving(student.id, true)
    setErrorMessage('')

    try {
      const { data, error } = await supabase
        .from('fees')
        .upsert(
          {
            student_id: student.id,
            month_year: targetMonthYear,
            status: values.status,
            amount_paid: amountPaid,
            paid_date: values.paid_date || null,
            updated_by: user.id,
          },
          { onConflict: 'student_id,month_year' },
        )
        .select('id, student_id, month_year, status, amount_paid, paid_date, updated_by')
        .single()

      if (error) throw error

      setFees((currentFees) => [
        ...currentFees.filter((fee) => fee.student_id !== student.id),
        data,
      ])
      setDraftFees((currentDrafts) => {
        const nextDrafts = { ...currentDrafts }
        delete nextDrafts[student.id]
        return nextDrafts
      })
      toast.success(`${student.name}'s fee record saved.`)
      if (isDriveSyncConfigured()) {
        void Promise.all([
          fetchAllStudents(),
          fetchFeesForMonth(targetMonthYear),
        ])
          .then(([allStudents, monthFees]) =>
            syncStudentsAndFeesPayload({
              year: Number(targetMonthYear.slice(0, 4)),
              monthLabel: formatMonthLabel(targetMonthYear),
              students: allStudents,
              feesRecords: monthFees,
            }),
          )
          .catch((error) => {
            console.error('Background Google Drive fees sync failed:', error)
          })
      }
    } catch (error) {
      const message = getErrorMessage(error, 'Unable to save this fee record.')
      setErrorMessage(message)
      toast.error(message)
    } finally {
      setStudentBusy(student.id, false)
      setStudentSaving(student.id, false)
    }
  }

  const fetchAllStudents = async () => {
    if (!supabase) {
      throw new Error('Supabase is not configured. Check your .env file.')
    }

    return fetchAllRows((from, to) =>
      supabase
        .from('students')
        .select(STUDENT_SELECT_FIELDS)
        .order('standard', { ascending: true })
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    )
  }

  const fetchFeesForMonth = async (targetMonthYear) => {
    if (!supabase) {
      throw new Error('Supabase is not configured. Check your .env file.')
    }

    return fetchAllRows((from, to) =>
      supabase
        .from('fees')
        .select('student_id, month_year, status, amount_paid, paid_date')
        .eq('month_year', targetMonthYear)
        .order('student_id', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    )
  }

  const syncUpdatedStudentsInBackground = async (savedMessage) => {
    try {
      const targetMonthYear = monthYearRef.current
      const [allStudents, monthFees] = await Promise.all([
        fetchAllStudents(),
        fetchFeesForMonth(targetMonthYear),
      ])
      setStudents(
        showRemoved ? allStudents : allStudents.filter((student) => student.is_active),
      )

      const result = await syncStudentsAndFeesPayload({
        year: Number(targetMonthYear.slice(0, 4)),
        monthLabel: formatMonthLabel(targetMonthYear),
        students: allStudents,
        feesRecords: monthFees,
      })
      if (result.skipped) {
        toast.success(savedMessage)
        return
      }

      toast.success('Student saved and synced to Google Drive')
    } catch (error) {
      const message = getErrorMessage(error, 'Unable to sync students to Google Drive.')
      toast.info(`Saved in database, but Google Drive sync failed: ${message}`)
    }
  }

  const openStudentForm = (student = null) => {
    setEditingStudent(student)
    setStudentForm({
      name: student?.name ?? '',
      standard: STUDENT_STANDARDS.includes(student?.standard)
        ? student.standard
        : '1st',
      fatherName: student?.father_name ?? '',
      mobileNumber: student?.mobile_number ?? '',
      additionalMobileNumber: student?.additional_mobile_number ?? '',
    })
    setHasSubmittedStudentForm(false)
    setErrorMessage('')
    setIsAddModalOpen(true)
  }

  const updateStudentForm = (field, value) => {
    setStudentForm((currentForm) => ({ ...currentForm, [field]: value }))
  }

  const saveStudent = async (event) => {
    event.preventDefault()
    if (!canEdit || !supabase) return

    setHasSubmittedStudentForm(true)
    if (Object.keys(validateStudentForm(studentForm)).length > 0) return

    const name = studentForm.name.trim()
    const wasEditing = Boolean(editingStudent)
    const studentData = {
      name,
      standard: studentForm.standard,
      father_name: studentForm.fatherName.trim(),
      mobile_number: studentForm.mobileNumber,
      additional_mobile_number: studentForm.additionalMobileNumber || null,
    }

    setIsSavingStudent(true)
    setErrorMessage('')

    try {
      let studentMutation = supabase.from('students')
      if (editingStudent) {
        studentMutation = studentMutation
          .update(studentData)
          .eq('id', editingStudent.id)
      } else {
        studentMutation = studentMutation.insert({
          ...studentData,
          is_active: true,
        })
      }

      const { data, error } = await studentMutation
        .select('id')
        .maybeSingle()

      if (error) throw error
      if (!data) throw new Error('No student was saved. Refresh the list and try again.')

      setIsAddModalOpen(false)
      setEditingStudent(null)
      setRefreshVersion((version) => version + 1)
      void syncUpdatedStudentsInBackground(
        wasEditing ? `${name} has been updated.` : `${name} has been added.`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to save this student.'
      setErrorMessage(message)
      toast.error(message)
    } finally {
      setIsSavingStudent(false)
    }
  }

  const syncStudentsAndFeesToDrive = async () => {
    if (isSyncingStudents) return

    setIsSyncingStudents(true)
    try {
      if (!isDriveSyncConfigured()) {
        toast.info('Google Drive sync is not configured.')
        return
      }

      if (!supabase) {
        throw new Error('Supabase is not configured. Check your .env file.')
      }

      const hasUnsavedEdits = students.some((student) => isDirty(student.id))
      const targetMonthYear = monthYear
      const targetMonthLabel = formatMonthLabel(targetMonthYear)

      const [allStudents, monthFees] = await Promise.all([
        fetchAllStudents(),
        fetchFeesForMonth(targetMonthYear),
      ])

      const result = await syncStudentsAndFeesPayload({
        year: Number(targetMonthYear.slice(0, 4)),
        monthLabel: targetMonthLabel,
        students: allStudents,
        feesRecords: monthFees,
      })
      if (result.skipped) {
        toast.info('Google Drive sync is not configured.')
        return
      }

      const studentsCount = result.studentsCount ?? 0
      const feesCount = result.feesCount ?? 0
      toast.success(
        `Synced ${studentsCount} students & ${feesCount} ${targetMonthLabel} fee records to Drive`,
        typeof result.fileUrl === 'string' ? result.fileUrl : undefined,
      )
      if (hasUnsavedEdits) {
        toast.info('Unsaved fee edits were not included. Click Save on each edited row before syncing.')
      }
    } catch (error) {
      toast.error(
        getErrorMessage(
          error,
          'Unable to sync Students Directory and fees to Google Drive.',
        ),
      )
    } finally {
      setIsSyncingStudents(false)
    }
  }

  const setStudentActive = (student, isActive) => {
    if (!canEdit || !supabase || busyStudentIds.has(student.id)) return

    if (!isActive) {
      setPendingRemoveStudent(student)
      return
    }

    setPendingRestoreStudent(student)
  }

  const updateStudentActive = async (student, isActive) => {
    if (!canEdit || !supabase || busyStudentIds.has(student.id)) return

    setStudentBusy(student.id, true)
    setErrorMessage('')

    try {
      const { data, error } = await supabase
        .from('students')
        .update({ is_active: isActive })
        .eq('id', student.id)
        .select('id, is_active')
        .maybeSingle()

      if (error) throw error
      if (!data) throw new Error('No student was updated. Refresh the list and try again.')

      if (showRemoved) {
        setStudents((currentStudents) =>
          currentStudents.map((currentStudent) =>
            currentStudent.id === student.id
              ? { ...currentStudent, is_active: isActive }
              : currentStudent,
          ),
        )
      } else {
        setStudents((currentStudents) =>
          currentStudents.filter((currentStudent) => currentStudent.id !== student.id),
        )
      }
      setRefreshVersion((version) => version + 1)
      void syncUpdatedStudentsInBackground(
        isActive
          ? `${student.name} has been restored.`
          : `${student.name} has been removed from active students.`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to update this student.'
      setErrorMessage(message)
      toast.error(message)
    } finally {
      setStudentBusy(student.id, false)
      if (!isActive) setPendingRemoveStudent(null)
      else setPendingRestoreStudent(null)
    }
  }

  const handleMonthChange = (nextMonth) => {
    if (!nextMonth) return
    followsCurrentPeriodRef.current = nextMonth === getCurrentMonth()
    monthYearRef.current = nextMonth
    setMonthYear(nextMonth)
  }

  const buildFeeCsv = () => {
    if (loading || filteredStudents.length === 0) return

    const standardLabel = standardFilter === 'All' ? 'All Standards' : standardFilter
    const includeStudentStatus = showRemoved
    const headers = [
      'S.No',
      'Student Name',
      'Standard',
      'Father Name',
      'Mobile Number',
      'Additional Mobile Number',
      'Month',
      'Fee Status',
      'Amount Paid (INR)',
      'Paid Date',
      ...(includeStudentStatus ? ['Student Status'] : []),
    ]
    const rows = filteredStudents.map((student, index) => {
      const fee = feeByStudent.get(student.id)
      return [
        index + 1,
        student.name,
        student.standard,
        student.father_name || '-',
        student.mobile_number || '-',
        student.additional_mobile_number || '-',
        monthYear,
        fee?.status ?? 'Not Paid',
        Number(fee?.amount_paid) || 0,
        fee?.paid_date || '-',
        ...(includeStudentStatus ? [student.is_active ? 'Active' : 'Removed'] : []),
      ]
    })
    const hasUnsavedEdits = filteredStudents.some((student) => isDirty(student.id))
    const summaryRow = [
      'Summary',
      `Total Students: ${summary.total}`,
      `Paid Count: ${summary.paid}`,
      `Not Paid Count: ${summary.notPaid}`,
      '',
      '',
      '',
      'Total Collected (INR)',
      summary.amount,
      '',
      ...(includeStudentStatus ? [''] : []),
    ]

    const filename =
      `Young_Scholars_Fees_${monthYear}_${sanitizeFilenamePart(standardLabel)}.csv`
    const csvContent = createCsvContent({
      headers,
      rows,
      footerRows: [summaryRow],
    })

    return { filename, csvContent, hasUnsavedEdits, standardLabel }
  }

  const exportFeeRecords = () => {
    const report = buildFeeCsv()
    if (!report) return

    downloadCsvContent(report)

    if (report.hasUnsavedEdits) {
      toast.info('Exported saved fee records. Save pending edits to include them.')
    } else {
      toast.success(
        `Fees report downloaded for ${selectedMonthLabel} (${report.standardLabel})`,
      )
    }
  }

  if (!canViewFees) {
    return (
      <section className="notebook-card w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-800 bg-white p-6 shadow-[3px_3px_0_0_#1e293b] sm:p-8">
        <h3 className="text-lg font-semibold text-slate-900">Access Restricted</h3>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          — Contact Admin to enable Fees access.
        </p>
      </section>
    )
  }

  return (
    <div className="w-full min-w-0 max-w-full space-y-6">
      {!canEdit && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span className="font-semibold">View Only Mode:</span> Contact Admin to enable editing.
        </div>
      )}

      <section
        aria-label="Student filters and controls"
        className="notebook-card w-full min-w-0 max-w-full space-y-4 rounded-2xl border-2 border-slate-800 bg-white p-4 shadow-[3px_3px_0_0_#1e293b] sm:p-5"
      >
        <div className="grid w-full min-w-0 max-w-full gap-4 lg:grid-cols-[190px_minmax(0,1fr)] lg:items-end">
          <label className="block w-full min-w-0 max-w-full">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Month &amp; year
            </span>
            <input
              type="month"
              required
              value={monthYear}
              onChange={(event) => handleMonthChange(event.target.value)}
              className="w-full min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
            />
          </label>

          <div className="w-full min-w-0 max-w-full">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Standard
            </span>
            <div className="flex w-full min-w-0 max-w-full flex-wrap gap-1.5 pb-1 sm:gap-2">
              {['All', ...STANDARDS].map((standard) => (
                <button
                  key={standard}
                  type="button"
                  aria-pressed={standardFilter === standard}
                  onClick={() => setStandardFilter(standard)}
                  className={`notebook-filter-pill flex size-10 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                    standardFilter === standard
                      ? 'is-selected'
                      : ''
                  }`}
                >
                  {standard}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex w-full min-w-0 max-w-full flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
          <label className="block w-full min-w-0 max-w-full">
            <span className="sr-only">Student name, father name, or mobile number</span>
            <span className="relative block w-full min-w-0 max-w-full sm:min-w-64">
              <Search
                aria-hidden="true"
                size={17}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search name, father, or mobile"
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

          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-600 sm:ml-auto">
            <input
              type="checkbox"
              checked={showRemoved}
              onChange={(event) => setShowRemoved(event.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={`relative h-6 w-11 rounded-full transition peer-focus-visible:ring-4 peer-focus-visible:ring-indigo-100 ${
                showRemoved ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${
                  showRemoved ? 'translate-x-5' : ''
                }`}
              />
            </span>
            Show Removed
          </label>

          <button
            type="button"
            onClick={exportFeeRecords}
            disabled={loading || filteredStudents.length === 0}
            className="inline-flex w-full min-w-0 max-w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:text-sm"
          >
            <Download aria-hidden="true" size={16} />
            Export Excel / CSV
          </button>
          <button
            type="button"
            onClick={() => void syncStudentsAndFeesToDrive()}
            disabled={loading || isSyncingStudents}
            className="inline-flex w-full min-w-0 max-w-full items-center justify-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs font-semibold text-sky-700 shadow-sm transition hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:text-sm"
          >
            {isSyncingStudents ? (
              <LoaderCircle aria-hidden="true" size={16} className="animate-spin" />
            ) : (
              <CloudUpload aria-hidden="true" size={16} />
            )}
            {isSyncingStudents ? 'Syncing…' : 'Sync Students & Fees to Drive'}
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={() => openStudentForm()}
              className="inline-flex w-full min-w-0 max-w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 sm:w-auto"
            >
              <Plus aria-hidden="true" size={17} />
              Add Student
            </button>
          )}
        </div>
      </section>

      {errorMessage && !isAddModalOpen && (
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

      <section aria-label={`Monthly summary for ${selectedMonthLabel}`}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-slate-900">Monthly summary</h3>
          <p className="text-xs font-medium text-slate-500">{selectedMonthLabel}</p>
        </div>
        {loading ? (
          <Skeleton variant="cards" rows={4} />
        ) : (
          <>
            <div className="grid w-full min-w-0 max-w-full grid-cols-2 gap-3 lg:grid-cols-4">
              <SummaryCard label="Total Students" value={summary.total} tone="indigo" icon={UsersRound} />
              <SummaryCard label="Paid Students" value={summary.paid} tone="emerald" icon={Check} />
              <SummaryCard label="Not Paid" value={summary.notPaid} tone="rose" icon={AlertCircle} />
              <SummaryCard
                label="Amount Collected"
                value={formatCurrency(summary.amount)}
                tone="amber"
                icon={IndianRupee}
              />
            </div>
            <div className="notebook-card mt-4 rounded-2xl border-2 border-slate-800 bg-white p-4 shadow-[3px_3px_0_0_#1e293b]">
              <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-slate-600">Fee collection progress</span>
                <span className="font-bold text-emerald-700">{paidPercentage}% paid</span>
              </div>
              <div
                role="progressbar"
                aria-label="Students paid"
                aria-valuenow={summary.paid}
                aria-valuemin={0}
                aria-valuemax={summary.total}
                className="h-2 overflow-hidden rounded-full bg-slate-100"
              >
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${paidPercentage}%` }}
                />
              </div>
            </div>
          </>
        )}
      </section>

      <section className="notebook-card w-full min-w-0 max-w-full overflow-hidden rounded-2xl border-2 border-slate-800 bg-white shadow-[3px_3px_0_0_#1e293b]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-4 sm:px-5">
          <div>
            <h3 className="font-semibold text-slate-900">Students &amp; fees</h3>
            <p className="mt-1 text-xs text-slate-500">
              {filteredStudents.length} student{filteredStudents.length === 1 ? '' : 's'} · {selectedMonthLabel}
            </p>
          </div>
          {showRemoved && (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
              Removed students included
            </span>
          )}
        </div>

        {loading ? (
          <Skeleton variant="student-list" rows={5} />
        ) : !errorMessage && filteredStudents.length === 0 ? (
          <div className="flex min-h-56 flex-col items-center justify-center px-5 text-center">
            <div className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <UsersRound aria-hidden="true" size={21} />
            </div>
            <h4 className="font-semibold text-slate-900">No students found</h4>
            <p className="mt-1 max-w-sm text-sm leading-6 text-slate-500">
              {searchText || standardFilter !== 'All'
                ? 'Try changing your search or standard filter.'
                : showRemoved
                  ? 'There are no students to show.'
                  : 'Add a student to start managing monthly fees.'}
            </p>
            {canEdit &&
              students.length === 0 &&
              !showRemoved &&
              standardFilter === 'All' &&
              !searchText.trim() && (
                <button
                  type="button"
                  onClick={() => openStudentForm()}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
                >
                  <Plus aria-hidden="true" size={17} />
                  Add Student
                </button>
              )}
          </div>
        ) : !errorMessage ? (
          <>
            <div className="divide-y divide-slate-100 md:hidden">
              {filteredStudents.map((student) => {
                const values = getValuesForStudent(student.id)
                const dirty = isDirty(student.id)
                const isBusy = busyStudentIds.has(student.id)

                return (
                  <article key={student.id} className={`space-y-4 p-4 ${dirty ? 'bg-amber-50/60' : ''}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="break-words font-semibold text-slate-900">{student.name}</h4>
                        <StudentContactDetails student={student} />
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                            {student.standard}
                          </span>
                          {dirty && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800">
                              <span className="size-1.5 rounded-full bg-amber-500" />
                              Unsaved
                            </span>
                          )}
                          {!student.is_active && (
                            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                              Removed
                            </span>
                          )}
                        </div>
                      </div>
                      {canEdit ? (
                        <div className="flex shrink-0 flex-col gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openStudentForm(student)}
                            className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void setStudentActive(student, !student.is_active)}
                            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {isBusy ? 'Saving…' : student.is_active ? 'Remove' : 'Restore'}
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {canEdit ? (
                      <FeeEditor
                        values={values}
                        onChange={(field, value) => updateFeeDraft(student.id, field, value)}
                        disabled={isBusy}
                      />
                    ) : (
                      <FeeReadOnly values={values} />
                    )}

                    {canEdit && (
                      <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          disabled={!dirty || isBusy}
                          onClick={() => void saveFee(student)}
                          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                        >
                          <span className="inline-flex items-center gap-2">
                            {savingStudentIds.has(student.id) && (
                              <LoaderCircle aria-hidden="true" size={15} className="animate-spin" />
                            )}
                            {savingStudentIds.has(student.id) ? 'Saving…' : 'Save'}
                          </span>
                        </button>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1000px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-semibold">Student</th>
                    <th scope="col" className="px-5 py-3 font-semibold">Fee status, amount &amp; date</th>
                    <th scope="col" className="px-5 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((student) => {
                    const values = getValuesForStudent(student.id)
                    const dirty = isDirty(student.id)
                    const isBusy = busyStudentIds.has(student.id)

                    return (
                      <tr key={student.id} className={dirty ? 'bg-amber-50/60' : ''}>
                        <td className="px-5 py-4">
                          <p className="font-semibold text-slate-900">{student.name}</p>
                          <StudentContactDetails student={student} />
                          <div className="mt-1.5 flex items-center gap-2">
                            <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                              {student.standard}
                            </span>
                            {dirty && (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800">
                                <span className="size-1.5 rounded-full bg-amber-500" />
                                Unsaved
                              </span>
                            )}
                            {!student.is_active && (
                              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                                Removed
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-4">
                          {canEdit ? (
                            <FeeEditor
                              values={values}
                              onChange={(field, value) => updateFeeDraft(student.id, field, value)}
                              disabled={isBusy}
                            />
                          ) : (
                            <FeeReadOnly values={values} />
                          )}
                        </td>
                        <td className="px-5 py-4">
                          <div className="flex items-center justify-end gap-2">
                            {canEdit && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openStudentForm(student)}
                                className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                              >
                                Edit
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                disabled={!dirty || isBusy}
                                onClick={() => void saveFee(student)}
                                className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  {savingStudentIds.has(student.id) && (
                                    <LoaderCircle aria-hidden="true" size={14} className="animate-spin" />
                                  )}
                                  {savingStudentIds.has(student.id) ? 'Saving…' : 'Save'}
                                </span>
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void setStudentActive(student, !student.is_active)}
                                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                {isBusy ? 'Saving…' : student.is_active ? 'Remove' : 'Restore'}
                              </button>
                            )}
                            {!canEdit && (
                              <span className="text-xs text-slate-400">View only</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </section>

      {isAddModalOpen && canEdit && (
        <div
          className="modal-backdrop fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-slate-950/45 px-4 py-4 backdrop-blur-[2px] sm:py-8"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isSavingStudent) {
              setIsAddModalOpen(false)
              setEditingStudent(null)
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-form-title"
            className="modal-panel w-full min-w-0 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-3xl border border-white/70 bg-white p-5 shadow-2xl shadow-slate-950/20 sm:max-w-md sm:p-6"
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="student-form-title" className="text-lg font-bold text-slate-900">
                  {editingStudent ? 'Edit Student' : 'Add Student'}
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  {editingStudent
                    ? 'Update the student’s details.'
                    : 'Add a student to the active student list.'}
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingStudent}
                onClick={() => {
                  setIsAddModalOpen(false)
                  setEditingStudent(null)
                }}
                aria-label="Close student form"
                className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
              >
                <X aria-hidden="true" size={19} />
              </button>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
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

            <form onSubmit={saveStudent} noValidate className="space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">
                  Student Name
                </span>
                <input
                  type="text"
                  required
                  ref={addStudentInputRef}
                  value={studentForm.name}
                  onChange={(event) => updateStudentForm('name', event.target.value)}
                  aria-invalid={Boolean(studentFormErrors.name)}
                  aria-describedby={studentFormErrors.name ? 'student-name-error' : undefined}
                  className={`w-full min-w-0 max-w-full rounded-xl border px-3.5 py-3 text-sm text-slate-900 outline-none focus:ring-4 focus:ring-indigo-100 ${
                    studentFormErrors.name
                      ? 'border-rose-400 focus:border-rose-500'
                      : 'border-slate-300 focus:border-indigo-500'
                  }`}
                  placeholder="Enter full name"
                />
                {studentFormErrors.name && (
                  <span id="student-name-error" className="mt-1 block text-xs text-rose-700">
                    {studentFormErrors.name}
                  </span>
                )}
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">
                  Standard
                </span>
                <select
                  required
                  value={studentForm.standard}
                  onChange={(event) => updateStudentForm('standard', event.target.value)}
                  aria-invalid={Boolean(studentFormErrors.standard)}
                  aria-describedby={studentFormErrors.standard ? 'student-standard-error' : undefined}
                  className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3.5 py-3 text-sm text-slate-900 outline-none focus:ring-4 focus:ring-indigo-100 ${
                    studentFormErrors.standard
                      ? 'border-rose-400 focus:border-rose-500'
                      : 'border-slate-300 focus:border-indigo-500'
                  }`}
                >
                  {STUDENT_STANDARDS.map((standard) => (
                    <option key={standard} value={standard}>
                      {standard}
                    </option>
                  ))}
                </select>
                {studentFormErrors.standard && (
                  <span id="student-standard-error" className="mt-1 block text-xs text-rose-700">
                    {studentFormErrors.standard}
                  </span>
                )}
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">
                  Father Name
                </span>
                <input
                  type="text"
                  required
                  value={studentForm.fatherName}
                  onChange={(event) => updateStudentForm('fatherName', event.target.value)}
                  aria-invalid={Boolean(studentFormErrors.fatherName)}
                  aria-describedby={studentFormErrors.fatherName ? 'father-name-error' : undefined}
                  className={`w-full min-w-0 max-w-full rounded-xl border px-3.5 py-3 text-sm text-slate-900 outline-none focus:ring-4 focus:ring-indigo-100 ${
                    studentFormErrors.fatherName
                      ? 'border-rose-400 focus:border-rose-500'
                      : 'border-slate-300 focus:border-indigo-500'
                  }`}
                  placeholder="Enter father’s name"
                />
                {studentFormErrors.fatherName && (
                  <span id="father-name-error" className="mt-1 block text-xs text-rose-700">
                    {studentFormErrors.fatherName}
                  </span>
                )}
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">
                  Mobile Number
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  required
                  value={studentForm.mobileNumber}
                  onChange={(event) =>
                    updateStudentForm(
                      'mobileNumber',
                      event.target.value.replace(/\D/g, ''),
                    )
                  }
                  aria-invalid={Boolean(studentFormErrors.mobileNumber)}
                  aria-describedby={studentFormErrors.mobileNumber ? 'mobile-number-error' : undefined}
                  className={`w-full min-w-0 max-w-full rounded-xl border px-3.5 py-3 text-sm text-slate-900 outline-none focus:ring-4 focus:ring-indigo-100 ${
                    studentFormErrors.mobileNumber
                      ? 'border-rose-400 focus:border-rose-500'
                      : 'border-slate-300 focus:border-indigo-500'
                  }`}
                  placeholder="10-digit mobile number"
                />
                {studentFormErrors.mobileNumber && (
                  <span id="mobile-number-error" className="mt-1 block text-xs text-rose-700">
                    {studentFormErrors.mobileNumber}
                  </span>
                )}
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">
                  Additional Mobile Number <span className="font-normal text-slate-500">(Optional)</span>
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  value={studentForm.additionalMobileNumber}
                  onChange={(event) =>
                    updateStudentForm(
                      'additionalMobileNumber',
                      event.target.value.replace(/\D/g, ''),
                    )
                  }
                  aria-invalid={Boolean(studentFormErrors.additionalMobileNumber)}
                  aria-describedby={
                    studentFormErrors.additionalMobileNumber
                      ? 'additional-mobile-number-error'
                      : undefined
                  }
                  className={`w-full min-w-0 max-w-full rounded-xl border px-3.5 py-3 text-sm text-slate-900 outline-none focus:ring-4 focus:ring-indigo-100 ${
                    studentFormErrors.additionalMobileNumber
                      ? 'border-rose-400 focus:border-rose-500'
                      : 'border-slate-300 focus:border-indigo-500'
                  }`}
                  placeholder="10-digit mobile number (optional)"
                />
                {studentFormErrors.additionalMobileNumber && (
                  <span
                    id="additional-mobile-number-error"
                    className="mt-1 block text-xs text-rose-700"
                  >
                    {studentFormErrors.additionalMobileNumber}
                  </span>
                )}
              </label>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSavingStudent}
                  onClick={() => {
                    setIsAddModalOpen(false)
                    setEditingStudent(null)
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingStudent}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {isSavingStudent && (
                    <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
                  )}
                  {isSavingStudent
                    ? 'Saving…'
                    : editingStudent
                      ? 'Save Changes'
                      : 'Add Student'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingRemoveStudent)}
        title="Remove this student?"
        message={
          pendingRemoveStudent
            ? `Remove ${pendingRemoveStudent.name} from active students? Past attendance and fee records will be kept.`
            : ''
        }
        confirmText="Remove Student"
        cancelText="Keep Student"
        variant="danger"
        loading={pendingRemoveStudent ? busyStudentIds.has(pendingRemoveStudent.id) : false}
        onConfirm={() => {
          if (pendingRemoveStudent) {
            void updateStudentActive(pendingRemoveStudent, false)
          }
        }}
        onCancel={() => setPendingRemoveStudent(null)}
      />
      <ConfirmModal
        isOpen={Boolean(pendingRestoreStudent)}
        title="Restore this student?"
        message={
          pendingRestoreStudent
            ? `Restore ${pendingRestoreStudent.name} to the active student list? Past attendance and fee records will remain available.`
            : ''
        }
        confirmText="Restore Student"
        cancelText="Cancel"
        variant="primary"
        loading={pendingRestoreStudent ? busyStudentIds.has(pendingRestoreStudent.id) : false}
        onConfirm={() => {
          if (pendingRestoreStudent) {
            void updateStudentActive(pendingRestoreStudent, true)
          }
        }}
        onCancel={() => setPendingRestoreStudent(null)}
      />
    </div>
  )
}

export default StudentsFeesPage
