import {
  Fragment,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ListPagination, useListPagination } from '../ListPagination'
import { useAuth } from '../../contexts/AuthContext'
import { isAdmin, isStaffLike, canStaffEditOpeningBalance, VIEW_MODES, truncateEmail } from '../../lib/authConfig'
import { syncClientLoginEmail, resetClientPassword } from '../../lib/authApi'
import { opsApi } from '../../lib/opsApi'
import { upsertById, removeById } from '../../lib/listState'
import { clientToForm,
  emptyClientForm,
} from '../../lib/clientRegistration'
import { validateClientForm, normEmail } from '../../lib/clientValidation'
import {
  documentRecipients,
  formatRecipientList,
  maxExtraEmailsForClient,
} from '../../lib/clientEmails'
import {
  clearAccountsSelected,
  invoiceUrlFromClients,
  paymentUrlFromClients,
  peekClientsReturn,
  readAccountsSelected,
  rememberAccountsSelected,
  stashClientsReturn,
  takeClientsReturn,
} from '../../lib/clientsReturnNav'
import {
  statementLineLabel,
  statementLineMethodSuffix,
  statementLineShowsDebit,
  statementLineShowsCredit,
  invoiceBalanceDue,
} from '../../lib/payments'
import { formatBillingPeriodLabel } from '../../lib/invoiceDates'
import {
  openBillingDocumentPrintWindow,
  fillBillingDocumentPrintWindow,
  closeBillingDocumentPrintWindow,
} from '../../lib/billingDocument'
import {
  openPaymentDocumentPrintWindow,
  fillPaymentDocumentPrintWindow,
  closePaymentDocumentPrintWindow,
} from '../../lib/paymentDocument'
import { quotationDisplayStatus } from '../../lib/portalQuote'
import {
  openStatementDocumentPrintWindow,
  closeStatementDocumentPrintWindow,
  fillStatementDocumentPrintWindow,
  prepareStatementDocument,
  } from '../../lib/statementDocument'
import { ClientRegistrationFields } from '../../components/ClientRegistrationFields'
import { YearMonthDaySelect } from '../../components/YearMonthDaySelect'
import { usePersistedDateRange } from '../../hooks/usePersistedDateRange'
import {
  dateRangeIsBackwards,
  endOfNextMonthIso,
  todayIso as rangeTodayIso,
} from '../../lib/dateRange'
import { ActionsMenu } from '../ActionsMenu'
import { AdminIconAction } from '../AdminIconAction'
import { useOpeningBalanceActions } from '../components/OpeningBalanceActions'
import { useBalanceAdjustmentActions } from '../components/BalanceAdjustmentActions'
import { useOpsAlert } from '../OpsAlertContext'
import { useEmailClientDocuments } from '../useEmailClientDocuments'
import { useScrollAndHighlight } from '../hooks/useScrollAndHighlight'
import { AdminPageLayout } from '../AdminPageLayout'
import { adminBtnPrimary,
  adminBtnSecondary,
  adminFieldClass,
  activateRowKey,
  clickableDocClass,
  clickableRowClass,
  formatPula,
  adminTableShellClass,
  adminTableShellSmClass,
  adminTableClass,
  adminColSecondary,
  adminColAction,
  adminCellPad,
  adminPageActionFloatBtn,
} from '../ui'

const dash = (value) => {
  const text = String(value ?? '').trim()
  return text || '—'
}

const genderLabel = (value) =>
  value === 'M' ? 'Male' : value === 'F' ? 'Female' : '—'

function DetailField({ label, children, className = '' }) {
  return (
    <div className={className}>
      <dt className="text-xs uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-line break-words text-sm text-ink-100">{children}</dd>
    </div>
  )
}

function monthStartIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

function balanceClass(balance) {
  const n = Number(balance) || 0
  if (n > 0.001) return 'text-amber-200'
  if (n < -0.001) return 'text-emerald-300'
  return 'text-ink-300'
}

function ClientRowActions({ items, label = 'Client actions' }) {
  return (
    <div
      className="inline-flex items-center justify-end"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <ActionsMenu label={label} items={items} />
    </div>
  )
}

export default function ClientsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const admin = isAdmin(user?.role)
  const staffLike = isStaffLike(user?.role)
  const { showError, showSuccess, showWarning, confirm } = useOpsAlert()
  const { emailClientDocuments, emailDocumentsBusy } = useEmailClientDocuments()

  const initialAccounts = params.get('view') === 'accounts'
  const initialAccountId = initialAccounts
    ? peekClientsReturn() || readAccountsSelected() || null
    : null

  const [view, setView] = useState(initialAccounts ? 'accounts' : 'directory')
  // Directory filter: default to active clients only.
  const [showAllClients, setShowAllClients] = useState(false)
  const [clients, setClients] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(emptyClientForm)
  const [editingId, setEditingId] = useState(null)
  const canEditOpeningOnForm =
    staffLike && canStaffEditOpeningBalance(user, editingId || null, VIEW_MODES.staff)
  const [showForm, setShowForm] = useState(false)
  const [viewId, setViewId] = useState(null)
  const [editEmailBaseline, setEditEmailBaseline] = useState({ profile: '', login: null })
  const [saving, setSaving] = useState(false)
  const { formRef, highlightId, scrollToForm, highlightRow } = useScrollAndHighlight()
  const pendingAccountFocusRef = useRef(initialAccountId)
  const profileRef = useRef(null)

  /**
   * Keep the selected client as the 3rd visible row inside the accounts client
   * list only — never scroll the page (refresh must land at the normal top).
   */
  function scrollAccountsClientToThird(clientId) {
    if (!clientId) return
    const nodes = document.querySelectorAll(`[data-accounts-client="${clientId}"]`)
    let el = null
    for (const node of nodes) {
      if (node.getClientRects().length > 0) {
        el = node
        break
      }
    }
    if (!el) return

    const listRoot = el.closest('[data-accounts-client-list]')
    if (!listRoot) return

    const { overflowY } = window.getComputedStyle(listRoot)
    const scrolls = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay'
    if (!scrolls || listRoot.clientHeight <= 0 || listRoot.scrollHeight <= listRoot.clientHeight + 1) {
      return
    }

    const rowH = el.getBoundingClientRect().height || 40
    const gapAbove = 2 * rowH // two rows above → selected is 3rd
    const header = listRoot.querySelector('[data-accounts-client-list-header]')
    const headerH = header?.offsetHeight || 0
    const cRect = listRoot.getBoundingClientRect()
    const eRect = el.getBoundingClientRect()
    const elTopInContent = eRect.top - cRect.top + listRoot.scrollTop
    const target = Math.max(0, elTopInContent - headerH - gapAbove)
    listRoot.scrollTo({ top: target, behavior: 'auto' })
  }

  const [printingStmt, setPrintingStmt] = useState(false)
  const [stmtModalClient, setStmtModalClient] = useState(null)
  const [stmtFrom, setStmtFrom] = useState(monthStartIso)
  const [stmtTo, setStmtTo] = useState(todayIso)
  const [deletingId, setDeletingId] = useState(null)
  const [invoiceActionBusy, setInvoiceActionBusy] = useState(false)

  const [selectedId, setSelectedId] = useState(initialAccountId)
  const [selectedAccountCredit, setSelectedAccountCredit] = useState(0)
  const [statement, setStatement] = useState(null)
  const [stmtLoading, setStmtLoading] = useState(false)
  const [showAllTx, setShowAllTx] = useState(false)
  const [txDateSort, setTxDateSort] = useState('asc') // asc = oldest first (statement order)
  const [searchQuery, setSearchQuery] = useState('')
  // Keep the input snappy; defer the heavy filter/list re-render while typing.
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const [txFrom, setTxFrom, txTo, setTxTo] = usePersistedDateRange(
    'admin.clients.accounts.all',
    { defaultFrom: '', defaultTo: '' },
  )
  const txRangeBackwards = dateRangeIsBackwards(txFrom, txTo)

  const filteredClients = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase()
    if (!q) return clients
    return clients.filter((c) => {
      const hay = [
        c.name,
        c.company_name,
        c.first_name,
        c.middle_name,
        c.surname,
        c.email,
        c.phone,
        c.cellphone,
        c.id_number,
        ...(c.contact_emails || []).map((row) => row.email),
      ]
        .map((v) => String(v || '').toLowerCase())
        .join(' ')
      return hay.includes(q)
    })
  }, [clients, deferredSearchQuery])

  const clientList = useListPagination(filteredClients, {
    resetKey: `${view}|${deferredSearchQuery}|${showAllClients}`,
    focusId: highlightId || (view === 'accounts' ? selectedId : null),
  })

  const load = useCallback(async () => {
    setLoading(true)
    const activeOnly = !showAllClients
    const { data, error: err } = await opsApi.listClientsWithBalances({ activeOnly })
    setLoading(false)
    if (err) {
      showError(err.message)
      return
    }
    setClients(data || [])
  }, [showError, showAllClients])

  const refreshSelectedStatement = useCallback(async () => {
    if (view !== 'accounts' || !selectedId || txRangeBackwards) return
    const { data, error } = await opsApi.getClientStatement({
      client_id: selectedId,
      from: txFrom || undefined,
      to: txTo || undefined,
    })
    if (error) {
      showError(error.message)
      return
    }
    setStatement(data)
  }, [view, selectedId, txFrom, txTo, txRangeBackwards, showError])

  /** Patch only one client's left-list balance (not the whole roster). */
  const refreshClientBalance = useCallback(
    async (clientId) => {
      if (!clientId) return
      const [balRes, clientRes, appliedRes] = await Promise.all([
        opsApi.getClientBalanceAsOf(clientId, rangeTodayIso()),
        opsApi.getClient(clientId),
        opsApi.getClientOpeningBalanceApplied(clientId),
      ])
      if (balRes.error) {
        showError(balRes.error.message)
        return
      }
      const opening = Number(clientRes.data?.opening_balance) || 0
      const paid = Number(appliedRes.data?.paidTowardOpening) || 0
      const creditApplied = Number(appliedRes.data?.creditAppliedToInvoices) || 0
      const remaining = Math.round((opening - paid + creditApplied) * 100) / 100
      setClients((prev) =>
        prev.map((c) => {
          if (c.id !== clientId) return c
          return {
            ...c,
            ...(clientRes.data
              ? {
                  opening_balance: clientRes.data.opening_balance,
                  opening_balance_date: clientRes.data.opening_balance_date,
                }
              : {}),
            opening_balance_remaining: remaining,
            balance: balRes.data.balance,
          }
        }),
      )
    },
    [showError],
  )

  /** Sync the changed client's balance + ledger + credit — leave other rows alone. */
  const refreshAccountsAfterChange = useCallback(
    async (clientId = selectedId) => {
      const id = clientId || selectedId
      if (!id) return
      const tasks = [refreshClientBalance(id)]
      if (id === selectedId) {
        tasks.push(refreshSelectedStatement())
        tasks.push(
          opsApi.getClientCreditBalance(id).then((creditRes) => {
            if (!creditRes.error) {
              setSelectedAccountCredit(Number(creditRes.data?.balance) || 0)
            }
          }),
        )
      }
      await Promise.all(tasks)
    },
    [refreshClientBalance, refreshSelectedStatement, selectedId],
  )

  const { menuItemsFor: openingBalanceMenuItems, dialogs: openingBalanceDialogs } =
    useOpeningBalanceActions({ onDone: refreshAccountsAfterChange })

  const {
    menuItemsFor: balanceAdjustmentMenuItems,
    dialogs: balanceAdjustmentDialogs,
  } = useBalanceAdjustmentActions({ onDone: refreshAccountsAfterChange })

  useEffect(() => {
    load()
  }, [load])

  // Keep Accounts in the URL (no client id — selection lives in session).
  useEffect(() => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('account') // legacy tidy-up
        if (view === 'accounts') next.set('view', 'accounts')
        else next.delete('view')
        if (next.toString() === prev.toString()) return prev
        return next
      },
      { replace: true },
    )
  }, [view, setParams])

  // Restore Accounts focus when the URL lands on ?view=accounts (e.g. return
  // from Payments / Invoices). Do not depend on selectedId — clearing selection
  // while leaving Accounts would re-fire this with a stale view=accounts param
  // and bounce the user back.
  useEffect(() => {
    if (params.get('view') !== 'accounts') return
    setView('accounts')
    const returnedId = takeClientsReturn()
    if (!returnedId) return
    rememberAccountsSelected(returnedId)
    pendingAccountFocusRef.current = returnedId
    setSelectedId(returnedId)
    setShowForm(false)
    setViewId(null)
    setSearchQuery('')
    // Payment / invoice edits may have changed this client's balance while away.
    void refreshClientBalance(returnedId)
  }, [params, refreshClientBalance])

  // Remember selected client for refresh (not in the URL).
  useEffect(() => {
    if (view !== 'accounts') return
    if (selectedId) rememberAccountsSelected(selectedId)
  }, [view, selectedId])

  // Park selection as the 3rd row only when selection itself changes — never on search.
  useEffect(() => {
    if (view !== 'accounts' || loading || !selectedId) return

    const isPendingReturn = pendingAccountFocusRef.current === selectedId
    if (isPendingReturn) {
      pendingAccountFocusRef.current = null
      // Third-row scroll owns position — don't fight it with center scroll.
      highlightRow(selectedId, { scroll: false })
    }

    let cancelled = false
    const run = () => {
      if (cancelled) return
      scrollAccountsClientToThird(selectedId)
    }
    // Wait for grid/list layout (max-height) before measuring scroll positions.
    const timer = window.setTimeout(() => {
      requestAnimationFrame(() => requestAnimationFrame(run))
    }, 80)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [view, loading, selectedId, highlightRow])

  useEffect(() => {
    if (view !== 'accounts' || !selectedId) {
      setSelectedAccountCredit(0)
      return
    }
    let cancelled = false
    opsApi.getClientCreditBalance(selectedId).then(({ data, error }) => {
      if (cancelled) return
      if (error) {
        setSelectedAccountCredit(0)
        return
      }
      setSelectedAccountCredit(Number(data?.balance) || 0)
    })
    return () => {
      cancelled = true
    }
  }, [view, selectedId])
  useEffect(() => {
    if (!stmtModalClient) return undefined
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function onKey(e) {
      if (e.key === 'Escape') closeStatementRangeModal()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [stmtModalClient, printingStmt])

  useEffect(() => {
    if (view !== 'accounts') {
      setStatement(null)
      setShowAllTx(false)
      return
    }
    if (!selectedId) {
      setStatement(null)
      setShowAllTx(false)
      return
    }
    if (txRangeBackwards) {
      setStatement(null)
      setStmtLoading(false)
      return
    }
    let cancelled = false
    setStmtLoading(true)
    setShowAllTx(false)
    opsApi
      .getClientStatement({
        client_id: selectedId,
        from: txFrom || undefined,
        to: txTo || undefined,
      })
      .then(({ data, error }) => {
        if (cancelled) return
        setStmtLoading(false)
        if (error) {
          showError(error.message)
          setStatement(null)
          return
        }
        setStatement(data)
      })
    return () => {
      cancelled = true
    }
  }, [view, selectedId, txFrom, txTo, txRangeBackwards, showError])

  useEffect(() => {
    if (view !== 'accounts') return
    if (loading) return
    const pendingId = pendingAccountFocusRef.current
    if (pendingId) {
      if (filteredClients.some((c) => c.id === pendingId)) {
        setSelectedId(pendingId)
      }
      return
    }
    // Only auto-pick when nothing is selected yet. Do not jump to the first
    // match while typing — that reloads the ledger and jerks the mobile list.
    if (!selectedId && filteredClients.length) {
      setSelectedId(filteredClients[0].id)
    }
  }, [view, filteredClients, selectedId, loading])

  function startNew() {
    setEditingId(null)
    setViewId(null)
    setEditEmailBaseline({ profile: '', login: null })
    setForm(emptyClientForm())
    setShowForm(true)
    setView('directory')
    scrollToForm()
  }

  function openViewProfile(client) {
    setViewId(client.id)
    setShowForm(false)
    setEditingId(null)
    setView('directory')
  }

  function closeViewProfile() {
    const id = viewId
    setViewId(null)
    if (!id) return
    highlightRow(id, { scroll: false })
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.querySelector(`[data-row-id="${id}"]`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        })
      })
    })
  }

  useEffect(() => {
    if (!viewId || showForm || view !== 'directory') return
    profileRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [viewId, showForm, view])

  function startEdit(client) {
    setEditingId(client.id)
    setViewId(null)
    setEditEmailBaseline({
      profile: normEmail(client.email),
      login: client.portal_login_email ? normEmail(client.portal_login_email) : null,
    })
    setForm(clientToForm(client))
    setShowForm(true)
    setView('directory')
    scrollToForm()
  }

  function closeForm(savedId) {
    setEditingId(null)
    setEditEmailBaseline({ profile: '', login: null })
    setForm(emptyClientForm())
    setShowForm(false)
    if (savedId) highlightRow(savedId)
  }

  async function resetPassword(client) {
    const ok = await confirm({
      title: 'Reset password?',
      message: `${client.name}'s portal password will be set to password123. They must change it on next sign-in. Active sessions will be signed out.`,
      confirmLabel: 'Reset to password123',
    })
    if (!ok) return
    const { data, error } = await resetClientPassword(client.id)
    if (error || data?.success === false) {
      showError(error?.message || data?.message || 'Could not reset password')
      return
    }
    showSuccess(
      `Password reset for ${client.name}. Temporary password: ${data.temporary_password || 'password123'}`,
    )
  }

  function openStatementRangeModal(client) {
    setStmtFrom(monthStartIso())
    setStmtTo(todayIso())
    setStmtModalClient(client)
  }

  function closeStatementRangeModal() {
    if (printingStmt) return
    setStmtModalClient(null)
  }

  async function printClientStatement(clientId, from, to) {
    if (from && to && from > to) {
      showWarning('From date must be on or before To date.')
      return
    }

    const opened = openStatementDocumentPrintWindow()
    if (!opened.ok) {
      showError(opened.message)
      return
    }
    const { win } = opened
    setPrintingStmt(true)
    const [stmtRes, settingsRes] = await Promise.all([
      opsApi.getClientStatement({ client_id: clientId, from, to }),
      opsApi.getSettings(),
    ])
    setPrintingStmt(false)
    if (stmtRes.error || settingsRes.error) {
      closeStatementDocumentPrintWindow(win)
      showError(stmtRes.error?.message || settingsRes.error?.message)
      return
    }
    const printable = {
      ...stmtRes.data,
      lines: (stmtRes.data.lines || []).filter((l) => !l.inactive || l.alwaysShow),
    }
    const { model } = prepareStatementDocument({
      statement: printable,
      settings: settingsRes.data,
    })
    setStmtModalClient(null)
    const result = fillStatementDocumentPrintWindow(win, model)
    if (!result.ok) showError(result.message)
  }

  function clientIconActions(client) {
    return {
      onEdit: () => startEdit(client),
      onInvoice: () => navigate(invoiceUrlFromClients(client.id)),
      onPayment: () => navigate(paymentUrlFromClients(client.id)),
      onPrint: () => openStatementRangeModal(client),
      printing: printingStmt,
    }
  }

  async function toggleClientActive(client) {
    const next = !client.is_active
    const ok = await confirm({
      title: next ? 'Activate this client?' : 'Deactivate this client?',
      message: next
        ? `${client.name} will appear in client pickers and can receive new quotes, invoices, and payments.`
        : `${client.name} will be hidden from client pickers. Existing invoices, quotations, and payments stay on record.`,
      confirmLabel: next ? 'Activate' : 'Deactivate',
      type: next ? 'warning' : 'warning',
    })
    if (!ok) return

    const { data, error } = await opsApi.setClientActive(client.id, next)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(next ? 'Client activated.' : 'Client deactivated.')
    if (!showAllClients && !next) {
      setClients((prev) => removeById(prev, client.id))
      if (selectedId === client.id) {
        setSelectedId(null)
        setStatement(null)
      }
      return
    }
    setClients((prev) => upsertById(prev, { ...client, ...data, is_active: next }))
  }

  async function removeClient(client) {
    const ok = await confirm({
      title: 'Delete this client?',
      message: `Permanently remove ${client.name}? This only works when there are no invoices, quotations, or payments.`,
      confirmLabel: 'Delete client',
      type: 'warning',
    })
    if (!ok) return

    setDeletingId(client.id)
    const { error } = await opsApi.deleteClient(client.id)
    setDeletingId(null)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('Client deleted.')
    if (selectedId === client.id) {
      setSelectedId(null)
      setStatement(null)
    }
    if (viewId === client.id) setViewId(null)
    setClients((prev) => removeById(prev, client.id))
  }

  function clientMenuItems(client) {
    const actions = clientIconActions(client)
    const bfClient =
      client.id === selectedId
        ? { ...client, account_credit: selectedAccountCredit }
        : client
    const items = [
      {
        label: 'View Profile',
        icon: 'eye',
        onClick: () => openViewProfile(client),
      },
      { label: 'Edit client', icon: 'pencil', onClick: actions.onEdit },
      {
        label: 'Reset Password',
        icon: 'key',
        onClick: () => resetPassword(client),
      },
      ...openingBalanceMenuItems(bfClient),
      ...balanceAdjustmentMenuItems(client),
      { label: 'New invoice', icon: 'invoice', onClick: actions.onInvoice },
      { label: 'Record payment', icon: 'payment', onClick: actions.onPayment },
      {
        label: actions.printing ? 'Opening statement…' : 'Print statement',
        icon: 'print',
        onClick: actions.onPrint,
        disabled: actions.printing,
      },
    ]

    if (client.is_active !== false) {
      items.push({
        label: 'Deactivate client',
        icon: 'ban',
        tone: 'danger',
        onClick: () => toggleClientActive(client),
      })
    } else {
      items.push({
        label: 'Activate client',
        icon: 'checkCircle',
        onClick: () => toggleClientActive(client),
      })
    }

    if (admin && !client.has_financial_records) {
      items.push({
        label: deletingId === client.id ? 'Deleting…' : 'Delete client',
        icon: 'trash',
        tone: 'danger',
        disabled: deletingId === client.id,
        onClick: () => removeClient(client),
      })
    }

    return items
  }

  function invoiceEditUrl(invoiceId) {
    return invoiceUrlFromClients(selectedId, { openInvoiceId: invoiceId })
  }

  function paymentEditUrl(paymentId) {
    return paymentUrlFromClients(selectedId, { openPaymentId: paymentId })
  }

  function quotationEditUrl(quotationId) {
    if (selectedId) stashClientsReturn(selectedId)
    return `/admin/quotations?open=${quotationId}`
  }

  function openTransaction(line) {
    if (!line?.id || !selectedId) return
    if (line.type === 'invoice') printAccountInvoice(line.id)
    else if (line.type === 'payment') printAccountPayment(line.id)
    else if (line.type === 'quotation') printAccountQuotation(line.id)
  }

  async function printAccountInvoice(invoiceId) {
    if (!invoiceId || invoiceActionBusy) return
    const opened = openBillingDocumentPrintWindow()
    if (!opened.ok) {
      showError(opened.message)
      return
    }
    const { win } = opened
    setInvoiceActionBusy(true)
    const { data, error } = await opsApi.getBillingDocumentBundle('invoice', invoiceId)
    setInvoiceActionBusy(false)
    if (error) {
      closeBillingDocumentPrintWindow(win)
      showError(error.message)
      return
    }
    const result = fillBillingDocumentPrintWindow(win, data.model, {
      editUrl: invoiceEditUrl(invoiceId),
    })
    if (!result.ok) showError(result.message)
  }

  async function printAccountPayment(paymentId) {
    if (!paymentId || invoiceActionBusy) return
    const opened = openPaymentDocumentPrintWindow()
    if (!opened.ok) {
      showError(opened.message)
      return
    }
    const { win } = opened
    setInvoiceActionBusy(true)
    const { data, error } = await opsApi.getPaymentDocumentBundle(paymentId)
    setInvoiceActionBusy(false)
    if (error) {
      closePaymentDocumentPrintWindow(win)
      showError(error.message)
      return
    }
    const result = fillPaymentDocumentPrintWindow(win, data.model, {
      editUrl: paymentEditUrl(paymentId),
    })
    if (!result.ok) showError(result.message)
  }

  async function printAccountQuotation(quotationId) {
    if (!quotationId || invoiceActionBusy) return
    const opened = openBillingDocumentPrintWindow()
    if (!opened.ok) {
      showError(opened.message)
      return
    }
    const { win } = opened
    setInvoiceActionBusy(true)
    const { data, error } = await opsApi.getBillingDocumentBundle('quote', quotationId)
    setInvoiceActionBusy(false)
    if (error) {
      closeBillingDocumentPrintWindow(win)
      showError(error.message)
      return
    }
    const result = fillBillingDocumentPrintWindow(win, data.model, {
      editUrl: quotationEditUrl(quotationId),
    })
    if (!result.ok) showError(result.message)
  }

  async function emailAccountInvoice(invoiceId) {
    if (!invoiceId || invoiceActionBusy) return
    setInvoiceActionBusy(true)
    const preview = await opsApi.getBillingDocumentBundle('invoice', invoiceId)
    setInvoiceActionBusy(false)
    if (preview.error) {
      showError(preview.error.message)
      return
    }
    const recipients = documentRecipients(preview.data.model.client)
    if (!recipients.length) {
      showError('This client has no email address on file. Update the client record first.')
      return
    }
    const ok = await confirm({
      title: 'Email invoice to client?',
      message: `A copy will be sent to ${formatRecipientList(recipients)}.`,
      confirmLabel: 'Send email',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const { error } = await opsApi.sendBillingDocumentEmail('invoice', invoiceId)
    setInvoiceActionBusy(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(`Email sent to ${formatRecipientList(recipients)}.`)
  }

  async function emailAccountPayment(paymentId) {
    if (!paymentId || invoiceActionBusy) return
    setInvoiceActionBusy(true)
    const preview = await opsApi.getPaymentDocumentBundle(paymentId)
    setInvoiceActionBusy(false)
    if (preview.error) {
      showError(preview.error.message)
      return
    }
    const recipients = documentRecipients(preview.data.model.client)
    if (!recipients.length) {
      showError('The client did not provide an email.')
      return
    }
    const ok = await confirm({
      title: 'Email payment receipt to client?',
      message: `A copy will be sent to ${formatRecipientList(recipients)}.`,
      confirmLabel: 'Send email',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const { error } = await opsApi.sendPaymentDocumentEmail(paymentId)
    setInvoiceActionBusy(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(`Email sent to ${formatRecipientList(recipients)}.`)
  }

  async function deleteAccountPayment(line) {
    if (!line?.id || invoiceActionBusy) return
    const ok = await confirm({
      title: 'Delete this payment?',
      message: `Delete ${formatPula(line.credit || line.amount || 0)} payment? Invoice balances will be recalculated.`,
      confirmLabel: 'Delete payment',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const { error } = await opsApi.deletePayment(line.id)
    setInvoiceActionBusy(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('Payment deleted.')
    await refreshAccountsAfterChange()
  }

  async function issueAccountInvoice(line) {
    if (!line?.id || invoiceActionBusy) return
    const invoice = (await opsApi.getInvoice(line.id)).data
    if (!invoice) return
    const reissuing = invoice.status === 'void'
    const ok = await confirm({
      title: reissuing ? 'Re-issue this invoice?' : 'Issue this invoice?',
      message: reissuing
        ? 'Re-issuing makes this invoice active again and deducts stock for listed items. The invoice number stays the same.'
        : 'Issuing assigns an invoice number and manipulates stock levels for items listed in this invoice. This action cannot be undone. Continue?',
      confirmLabel: reissuing ? 'Re-issue invoice' : 'Issue invoice',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const { data, error } = await opsApi.issueInvoice(line.id)
    setInvoiceActionBusy(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(`Invoice ${data?.number || ''} ${reissuing ? 're-issued' : 'issued'}.`)
    await refreshAccountsAfterChange()
  }

  async function copyAccountInvoice(invoiceId) {
    if (!invoiceId || invoiceActionBusy) return
    const period = monthStartIso()
    const periodLabel = formatBillingPeriodLabel(period)
    const ok = await confirm({
      title: 'Copy monthly fees?',
      message: `Creates a draft dated ${period} for ${periodLabel}, with monthly fee lines from this invoice. Product stays as on the products table; only the month in the description changes. You can edit before issuing.`,
      confirmLabel: 'Copy invoice',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const { data, error } = await opsApi.copyMonthlyFeeInvoice(invoiceId, period)
    setInvoiceActionBusy(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(
      data?.billing_period
        ? `Draft copied for ${periodLabel}.`
        : `Draft copied. This client already has an invoice for ${periodLabel}, so the copy is untagged — set the billing period after you edit.`,
    )
    if (data?.id) navigate(invoiceUrlFromClients(selectedId, { openInvoiceId: data.id }))
  }

  async function applyAccountInvoiceCredit(line) {
    if (!line?.id || invoiceActionBusy) return
    const invoice = (await opsApi.getInvoice(line.id)).data
    if (!invoice) return
    const due = invoiceBalanceDue(invoice)
    if (due <= 0.001 || !['issued', 'partial'].includes(invoice.status)) {
      showError('No applicable account credit for this invoice.')
      return
    }
    const creditRes = await opsApi.getClientCreditBalance(invoice.client_id)
    const credit = creditRes.data?.balance ?? 0
    const amount = Math.min(credit, due)
    if (amount <= 0.001) {
      showError('No applicable account credit for this invoice.')
      return
    }
    const ok = await confirm({
      title: 'Apply account credit?',
      message: `Apply ${formatPula(amount)} from this client's account to invoice ${invoice.number || ''}?`,
      confirmLabel: 'Apply credit',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const applyRes = await opsApi.applyClientCreditToInvoice(line.id)
    setInvoiceActionBusy(false)
    if (applyRes.error) {
      showError(applyRes.error.message)
      return
    }
    showSuccess(`${formatPula(applyRes.data.applied)} applied from account credit.`)
    await refreshAccountsAfterChange()
  }

  async function voidOrDeleteAccountInvoice(line) {
    if (!line?.id || invoiceActionBusy) return
    const status = line.status
    const mayDelete = isAdmin(user?.role) && (status === 'draft' || status === 'void')
    const ok = await confirm({
      title: mayDelete ? 'Delete this invoice?' : 'Void this invoice?',
      message: mayDelete
        ? 'This invoice will be permanently removed.'
        : 'Voiding restores stock where applicable and releases tied payments.',
      confirmLabel: mayDelete ? 'Delete invoice' : 'Void invoice',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const result = mayDelete
      ? await opsApi.deleteInvoice(line.id)
      : await opsApi.voidInvoice(line.id)
    setInvoiceActionBusy(false)
    if (result.error) {
      showError(result.error.message)
      return
    }
    showSuccess(mayDelete ? 'Invoice deleted.' : 'Invoice voided.')
    await refreshAccountsAfterChange()
  }

  function transactionMenuItems(line) {
    if (line.type === 'opening_balance') {
      const client = clients.find((c) => c.id === selectedId)
      if (!client) return []
      return openingBalanceMenuItems({
        ...client,
        account_credit: selectedAccountCredit,
      })
    }
    if (line.type === 'invoice' && line.id) {
      const status = line.status
      const busy = invoiceActionBusy || emailDocumentsBusy
      const canIssue = (status === 'draft' || status === 'void') && !busy
      const canApply =
        ['issued', 'partial'].includes(status) &&
        selectedAccountCredit > 0.001 &&
        !busy
      const applyAmt = Math.min(selectedAccountCredit, Number(line.debit) || 0)
      const canDelete =
        isAdmin(user?.role) && (status === 'draft' || status === 'void') && !busy
      const canVoid = status !== 'void' && !busy
      const dangerIsDelete = status === 'draft' || status === 'void'
      return [
        {
          label: 'Open invoice',
          icon: 'eye',
          onClick: () => openTransaction(line),
        },
        {
          label: 'Print / Save PDF',
          icon: 'print',
          disabled: busy,
          onClick: () => printAccountInvoice(line.id),
        },
        {
          label: 'Email to client',
          icon: 'mail',
          disabled: busy,
          onClick: () => emailAccountInvoice(line.id),
        },
        {
          label: 'Email documents',
          icon: 'mail',
          disabled: busy,
          onClick: () => emailClientDocuments(line.id, selectedId),
        },
        {
          label: status === 'void' ? 'Re-issue invoice' : 'Issue invoice',
          icon: 'checkCircle',
          disabled: !canIssue,
          onClick: () => issueAccountInvoice(line),
        },
        {
          label: 'Copy',
          icon: 'copy',
          disabled: busy,
          onClick: () => copyAccountInvoice(line.id),
        },
        {
          label: canApply && applyAmt > 0.001
            ? `Apply credit (${formatPula(applyAmt)})`
            : 'Apply credit',
          icon: 'payment',
          disabled: !canApply,
          onClick: () => applyAccountInvoiceCredit(line),
        },
        {
          label: dangerIsDelete ? 'Delete invoice' : 'Void invoice',
          icon: dangerIsDelete ? 'trash' : 'ban',
          tone: 'danger',
          disabled: dangerIsDelete ? !canDelete : !canVoid,
          onClick: () => voidOrDeleteAccountInvoice(line),
        },
      ]
    }
    if (line.type === 'payment' && line.id) {
      const busy = invoiceActionBusy
      return [
        {
          label: 'Open payment',
          icon: 'eye',
          disabled: busy,
          onClick: () => navigate(paymentEditUrl(line.id)),
        },
        {
          label: 'Print / Save PDF',
          icon: 'print',
          disabled: busy,
          onClick: () => printAccountPayment(line.id),
        },
        {
          label: 'Email to client',
          icon: 'mail',
          disabled: busy,
          onClick: () => emailAccountPayment(line.id),
        },
        {
          label: 'Delete payment',
          icon: 'trash',
          tone: 'danger',
          disabled: busy,
          onClick: () => deleteAccountPayment(line),
        },
      ]
    }
    if (line.type === 'balance_adjustment' && line.id) {
      const canReverse =
        admin &&
        line.direction === 'credit' &&
        line.status !== 'reversed' &&
        !line.reversesId &&
        !invoiceActionBusy
      if (!admin) return []
      return [
        {
          label: 'Reverse adjustment',
          icon: 'ban',
          tone: 'danger',
          disabled: !canReverse,
          onClick: () => reverseAccountAdjustment(line),
        },
      ]
    }
    if (line.type === 'quotation' && line.id) {
      return [
        {
          label: 'Open quotation',
          onClick: () => openTransaction(line),
        },
      ]
    }
    return []
  }

  async function reverseAccountAdjustment(line) {
    if (!line?.id || invoiceActionBusy) return
    if (!admin) {
      showWarning('Only admins can reverse balance adjustments.')
      return
    }
    const ok = await confirm({
      title: 'Reverse this adjustment?',
      message: `This posts an opposite entry for ${formatPula(line.credit || line.debit || 0)} and releases any invoice allocations from the original write-off.`,
      confirmLabel: 'Reverse adjustment',
    })
    if (!ok) return
    setInvoiceActionBusy(true)
    const { error } = await opsApi.reverseBalanceAdjustment(line.id)
    setInvoiceActionBusy(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('Balance adjustment reversed.')
    await refreshAccountsAfterChange()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const check = validateClientForm(form)
    if (!check.ok) {
      showWarning(check.message)
      return
    }
    if (canEditOpeningOnForm || (!editingId && staffLike)) {
      const opening = Math.round((Number(form.opening_balance) || 0) * 100) / 100
      if (opening !== 0 && !String(form.opening_balance_date || '').trim()) {
        showWarning('Choose an opening balance date when the amount is not zero.')
        return
      }
    }

    const ok = await confirm({
      title: editingId ? 'Save client changes?' : 'Add this client?',
      message: editingId
        ? 'Your updates to this client record will be saved.'
        : 'A new client will be added to the system.',
      confirmLabel: editingId ? 'Save changes' : 'Add client',
    })
    if (!ok) return

    setSaving(true)
    const result = editingId
      ? await opsApi.updateClient(editingId, form)
      : await opsApi.createClient(form)
    setSaving(false)
    if (result.error) {
      showError(result.error.message)
      return
    }

    const saved = result.data
    const savedId = saved?.id || editingId
    const newProfileEmail = normEmail(form.email)
    const emailChanged = Boolean(editingId && newProfileEmail !== editEmailBaseline.profile)
    const canSyncLogin =
      emailChanged &&
      editEmailBaseline.login != null &&
      newProfileEmail &&
      newProfileEmail !== editEmailBaseline.login

    if (canSyncLogin) {
      const syncOk = await confirm({
        title: 'Update portal login email?',
        message: `Profile email is now ${newProfileEmail}. Also change portal login from ${truncateEmail(editEmailBaseline.login)} to match? Active portal sessions will be signed out.`,
        confirmLabel: 'Update login email',
        cancelLabel: 'Profile only',
      })
      if (syncOk) {
        const syncRes = await syncClientLoginEmail(savedId)
        if (syncRes.error || syncRes.data?.success === false) {
          showWarning(
            syncRes.error?.message ||
              syncRes.data?.message ||
              'Client saved, but portal login email could not be updated.',
            'Profile saved',
          )
        } else if (!syncRes.data?.unchanged) {
          showSuccess('Client profile and portal login email updated.')
          setClients((prev) =>
            upsertById(prev, {
              ...saved,
              portal_login_email: syncRes.data.login_email || newProfileEmail,
              balance: prev.find((c) => c.id === savedId)?.balance ?? 0,
              has_financial_records:
                prev.find((c) => c.id === savedId)?.has_financial_records ?? false,
            }),
          )
          closeForm(savedId)
          return
        }
      }
    }

    showSuccess(
      editingId
        ? "The Client's details have been updated."
        : 'A new Client has been added to the system.',
    )
    closeForm(savedId)
    if (!saved?.id) return
    setClients((prev) => {
      const existing = prev.find((c) => c.id === saved.id)
      return upsertById(prev, {
        ...saved,
        portal_login_email: existing?.portal_login_email ?? editEmailBaseline.login ?? null,
        balance: existing?.balance ?? 0,
        has_financial_records: existing?.has_financial_records ?? false,
      })
    })
  }

  const selectedClient = clients.find((c) => c.id === selectedId)
  const viewing = viewId ? clients.find((c) => c.id === viewId) : null

  const visibleLines = useMemo(() => {
    const lines = statement?.lines || []
    const filtered = showAllTx
      ? lines
      : // Draft quotations (and any alwaysShow lines) stay visible; they don't affect balance.
        lines.filter((l) => !l.inactive || l.alwaysShow)
    if (txDateSort === 'desc') return [...filtered].reverse()
    return filtered
  }, [statement, showAllTx, txDateSort])

  const txPage = useListPagination(visibleLines, {
    resetKey: `${selectedId}|${showAllTx}|${txDateSort}|${txFrom}|${txTo}`,
  })

  const hasInactive = useMemo(
    () => (statement?.lines || []).some((l) => l.inactive && !l.alwaysShow),
    [statement],
  )

  function renderAccountsClientButton(c) {
    const active = c.id === selectedId
    const focused = highlightId === c.id
    return (
      <button
        type="button"
        data-row-id={c.id}
        data-accounts-client={c.id}
        onClick={() => setSelectedId(c.id)}
        className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm ${
          active ? 'accounts-tab-active text-white' : 'text-ink-200 hover:bg-white/5'
        }${focused ? ' ring-2 ring-amber-400/60' : ''}`}
      >
        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] font-medium leading-snug">
          {c.name}
        </span>
        <span
          className={`shrink-0 self-center text-xs font-semibold tabular-nums ${balanceClass(c.balance)}`}
        >
          {formatPula(c.balance)}
        </span>
      </button>
    )
  }

  function renderAccountsClientListEmpty() {
    if (loading) return <p className="px-3 py-6 text-sm text-ink-400">Loading…</p>
    if (clients.length === 0) {
      return <p className="px-3 py-6 text-sm text-ink-400">No clients yet.</p>
    }
    if (filteredClients.length === 0) {
      return <p className="px-3 py-6 text-sm text-ink-400">No clients match your search.</p>
    }
    return null
  }

  function renderAccountsDetailPanel({ className = '' } = {}) {
    return (
      <div
        className={`min-h-[16rem] min-w-0 p-4 sm:p-5 lg:min-h-full ${selectedId ? 'accounts-surface' : ''} ${className}`.trim()}
      >
        {!selectedId ? (
          <p className="text-sm text-ink-400">Select a client to view transactions.</p>
        ) : txRangeBackwards ? (
          <p className="text-sm text-ink-400">Fix the date range to load transactions.</p>
        ) : stmtLoading ? (
          <p className="text-sm text-ink-400">Loading transactions…</p>
        ) : !statement ? (
          <p className="text-sm text-ink-400">No statement data.</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-nowrap items-start justify-between gap-3">
              <h2 className="min-w-0 flex-1 break-words text-lg font-semibold leading-snug text-white">
                {selectedClient?.name || statement.client?.name}
              </h2>
              <div className="flex shrink-0 items-center gap-2">
                {hasInactive ? (
                  <button
                    type="button"
                    onClick={() => setShowAllTx((v) => !v)}
                    aria-pressed={showAllTx}
                    className={showAllTx ? adminBtnPrimary : adminBtnSecondary}
                  >
                    Show all
                  </button>
                ) : null}
                {selectedClient ? (
                  <ClientRowActions
                    label={`Actions for ${selectedClient.name}`}
                    items={clientMenuItems(selectedClient)}
                  />
                ) : null}
              </div>
            </div>
            {txFrom || txTo ? (
              <p className="text-xs text-ink-500">
                Period:{' '}
                <span className="text-ink-300">
                  {txFrom || '…'} → {txTo || '…'}
                </span>
              </p>
            ) : null}
            <div className="space-y-2">
            <p className="text-sm text-ink-300">
              Opening balance
              {txFrom ? <span className="text-ink-500"> (as of {txFrom})</span> : null}
              :{' '}
              <span className={`font-semibold ${balanceClass(statement.openingBalance)}`}>
                {formatPula(statement.openingBalance)}
              </span>
            </p>

            <div className={`${adminTableShellSmClass} bg-ink-950/30`}>
              <table className={adminTableClass}>
                <thead className="bg-ink-950/50 text-xs uppercase tracking-wider text-ink-400">
                  <tr>
                    <th className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => setTxDateSort((d) => (d === 'asc' ? 'desc' : 'asc'))}
                        className="inline-flex items-center gap-1 rounded-md text-left uppercase tracking-wider text-ink-400 transition hover:text-ink-200"
                        aria-label={
                          txDateSort === 'asc'
                            ? 'Date sorted oldest first. Click for newest first.'
                            : 'Date sorted newest first. Click for oldest first.'
                        }
                        title={txDateSort === 'asc' ? 'Oldest first' : 'Newest first'}
                      >
                        Date
                        <svg
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className={`h-3.5 w-3.5 shrink-0 transition ${
                            txDateSort === 'desc' ? 'rotate-180' : ''
                          }`}
                          aria-hidden
                        >
                          <path
                            fillRule="evenodd"
                            d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </button>
                    </th>
                    <th className="px-3 py-2">Description</th>
                    <th className={`px-3 py-2 text-right ${adminColSecondary}`}>Debit</th>
                    <th className={`px-3 py-2 text-right ${adminColSecondary}`}>Credit</th>
                    <th className="px-3 py-2 text-right">Balance</th>
                    <th className="w-10 px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {visibleLines.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-ink-400">
                        {txFrom || txTo
                          ? showAllTx
                            ? 'No invoices, quotations, or payments in this date range.'
                            : 'No active transactions in this date range.'
                          : showAllTx
                            ? 'No invoices, quotations, or payments for this client yet.'
                            : 'No active transactions for this client.'}
                      </td>
                    </tr>
                  ) : (
                    txPage.rows.map((line, i) => {
                      const openable =
                        Boolean(line.id) &&
                        line.type !== 'opening_balance' &&
                        line.type !== 'balance_adjustment'
                      const open = () => openTransaction(line)
                      const label = statementLineLabel(line)
                      const methodSuffix = statementLineMethodSuffix(line)
                      return (
                        <tr
                          key={`${line.type}-${line.id || i}`}
                          role={openable ? 'link' : undefined}
                          tabIndex={openable ? 0 : undefined}
                          className={`group ${line.inactive ? 'opacity-50' : ''} ${
                            openable ? clickableRowClass : ''
                          }`}
                          onClick={openable ? open : undefined}
                          onKeyDown={openable ? (e) => activateRowKey(e, open) : undefined}
                        >
                          <td className="px-3 py-2 whitespace-nowrap text-ink-300">
                            {line.sortDate}
                          </td>
                          <td className="min-w-0 break-words px-3 py-2 text-ink-200">
                            {openable ? (
                              <span className={clickableDocClass}>{label}</span>
                            ) : (
                              label
                            )}
                            {methodSuffix}
                            {(line.inactive &&
                              (line.type === 'quotation' || line.status)) ||
                            (line.type === 'balance_adjustment' &&
                              line.status === 'reversed') ? (
                              <span className="ml-1 text-xs text-red-300">
                                (
                                {line.type === 'quotation'
                                  ? quotationDisplayStatus(line)
                                  : line.status}
                                )
                              </span>
                            ) : null}
                            <span className="mt-0.5 block text-xs text-ink-500 sm:hidden">
                              {statementLineShowsDebit(line)
                                ? `Debit ${formatPula(line.debit || 0)}`
                                : statementLineShowsCredit(line)
                                  ? `Credit ${formatPula(line.credit || 0)}`
                                  : null}
                            </span>
                          </td>
                          <td
                            className={`px-3 py-2 text-right tabular-nums text-ink-300 ${adminColSecondary}`}
                          >
                            {statementLineShowsDebit(line)
                              ? formatPula(line.debit || 0)
                              : '—'}
                          </td>
                          <td
                            className={`px-3 py-2 text-right tabular-nums text-ink-300 ${adminColSecondary}`}
                          >
                            {statementLineShowsCredit(line)
                              ? formatPula(line.credit || 0)
                              : '—'}
                          </td>
                          <td
                            className={`px-3 py-2 text-right tabular-nums font-medium ${
                              line.inactive ? 'text-ink-500' : balanceClass(line.balance)
                            }`}
                          >
                            {line.inactive ? '—' : formatPula(line.balance ?? 0)}
                          </td>
                          <td
                            className="px-1 py-1 text-right"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <ActionsMenu
                              items={transactionMenuItems(line)}
                              align="right"
                              label="Transaction actions"
                            />
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-ink-300">
              Closing balance:{' '}
              <span className={`font-semibold ${balanceClass(statement.closingBalance)}`}>
                {formatPula(statement.closingBalance)}
              </span>
            </p>
            </div>
            <ListPagination list={txPage} />
          </div>
        )}
      </div>
    )
  }

  return (
    <AdminPageLayout
      heading={
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-bold text-white">Clients</h1>
            <button
              type="button"
              onClick={() => setShowAllClients((v) => !v)}
              aria-pressed={showAllClients}
              aria-label={showAllClients ? 'Showing all clients' : 'Showing active clients only'}
              className="relative inline-flex h-6 w-[4.5rem] shrink-0 items-center rounded-md border border-white/15 bg-ink-900/80 p-0.5 transition hover:bg-white/10"
            >
              <span
                aria-hidden="true"
                className={`absolute inset-y-0.5 left-0.5 w-[calc(50%-0.125rem)] rounded border border-brand-500/35 bg-brand-500/20 transition-transform duration-200 ${
                  showAllClients ? 'translate-x-[calc(100%+0.125rem)]' : 'translate-x-0'
                }`}
              />
              <span
                className={`relative z-10 flex-1 text-center text-[10px] font-semibold leading-none transition ${
                  !showAllClients ? 'text-brand-200' : 'text-ink-500'
                }`}
              >
                Active
              </span>
              <span
                className={`relative z-10 flex-1 text-center text-[10px] font-semibold leading-none transition ${
                  showAllClients ? 'text-brand-200' : 'text-ink-500'
                }`}
              >
                All
              </span>
            </button>
          </div>
          <p className="mt-1 text-sm text-ink-300">
            {view === 'directory'
              ? 'Capture core client details. Manage client information and contact details for easy tracking and communication.'
              : 'Select a client to see their balance, quotations, and invoice / payment history.'}
          </p>
        </>
      }
      actions={
        <>
          <div
            className={`inline-flex rounded-xl border border-white/10 bg-ink-900 p-0.5 shadow-inner shadow-black/40 ${adminPageActionFloatBtn}`}
          >
            <button
              type="button"
              onClick={() => {
                setView('directory')
                setShowForm(false)
                setSelectedId(null)
                setStatement(null)
                clearAccountsSelected()
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === 'directory'
                  ? 'bg-brand-500 text-ink-950'
                  : 'text-ink-300 hover:text-white'
              }`}
            >
              Directory
            </button>
            <button
              type="button"
              onClick={() => {
                setView('accounts')
                setShowForm(false)
                setViewId(null)
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === 'accounts'
                  ? 'bg-brand-500 text-ink-950'
                  : 'text-ink-300 hover:text-white'
              }`}
            >
              Accounts
            </button>
          </div>
          {!showForm && !viewing ? (
            <button
              type="button"
              onClick={startNew}
              className={`${adminBtnPrimary} ${adminPageActionFloatBtn}`}
            >
              New client
            </button>
          ) : null}
        </>
      }
    >
      {viewing && !showForm && view === 'directory' ? (
        <section
          ref={profileRef}
          className="scroll-mt-24 rounded-2xl border border-white/10 bg-ink-900/90 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-white">{viewing.name}</h2>
              <p className="mt-1 text-xs text-ink-400">
                Client profile ·{' '}
                <span className={viewing.is_active === false ? 'text-red-300' : 'text-brand-300'}>
                  {viewing.is_active === false ? 'Inactive' : 'Active'}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-1">
              <AdminIconAction
                label="Edit"
                icon="pencil"
                onClick={() => startEdit(viewing)}
              />
              <AdminIconAction
                label="Close"
                icon="x"
                tone="muted"
                onClick={closeViewProfile}
              />
            </div>
          </div>

          {viewing.is_company ? (
            <div className="mt-5 rounded-xl border border-white/10 bg-ink-950/50 p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-white">Contact person</h3>
              <p className="mt-2 text-base font-medium text-white">
                {dash(
                  [viewing.first_name, viewing.middle_name, viewing.surname]
                    .map((part) => String(part || '').trim())
                    .filter(Boolean)
                    .join(' '),
                )}
              </p>
              <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <DetailField label="First name">{dash(viewing.first_name)}</DetailField>
                <DetailField label="Middle name">{dash(viewing.middle_name)}</DetailField>
                <DetailField label="Last name">{dash(viewing.surname)}</DetailField>
                <DetailField label="Gender">{genderLabel(viewing.gender)}</DetailField>
                <DetailField label="ID number">{dash(viewing.id_number)}</DetailField>
              </dl>
            </div>
          ) : null}

          <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <DetailField label="Company">{viewing.is_company ? 'Yes' : 'No'}</DetailField>
            {viewing.is_company ? (
              <DetailField label="Company name" className="sm:col-span-2">
                {dash(viewing.company_name)}
              </DetailField>
            ) : (
              <>
                <DetailField label="First name">{dash(viewing.first_name)}</DetailField>
                <DetailField label="Middle name">{dash(viewing.middle_name)}</DetailField>
                <DetailField label="Last name">{dash(viewing.surname)}</DetailField>
                <DetailField label="Gender">{genderLabel(viewing.gender)}</DetailField>
                <DetailField label="ID number">{dash(viewing.id_number)}</DetailField>
              </>
            )}
            <DetailField label="Country">{dash(viewing.country)}</DetailField>
            <DetailField label="Login email">{dash(viewing.email)}</DetailField>
            <DetailField label="Cellphone">{dash(viewing.cellphone || viewing.phone)}</DetailField>
            <DetailField label="Landline">{dash(viewing.landline)}</DetailField>
            <DetailField label="Other emails" className="sm:col-span-2 lg:col-span-3">
              {(viewing.contact_emails || []).length ? (
                <ul className="space-y-1">
                  {viewing.contact_emails.map((row) => (
                    <li key={row.id || row.email}>
                      {row.email}
                      <span className="text-ink-500">
                        {' '}
                        ·{' '}
                        {row.receives_communication === false
                          ? 'Does not receive invoices and statements'
                          : 'Receives invoices and statements'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                '—'
              )}
            </DetailField>
            <DetailField label="Postal address" className="sm:col-span-2 lg:col-span-3">
              {dash(viewing.postal_address)}
            </DetailField>
            <DetailField label="Physical address" className="sm:col-span-2 lg:col-span-3">
              {dash(viewing.physical_address || viewing.address)}
            </DetailField>
            <DetailField label="Notes" className="sm:col-span-2 lg:col-span-3">
              {dash(viewing.notes)}
            </DetailField>
          </dl>
        </section>
      ) : null}

      {showForm && view === 'directory' ? (
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="space-y-3 rounded-2xl border border-white/10 bg-ink-900/90 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              {editingId ? 'Edit client' : 'New client'}
            </h2>
            <button type="button" onClick={closeForm} className={adminBtnSecondary}>
              Close
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-200">
            <input
              type="checkbox"
              checked={Boolean(form.is_company)}
              onChange={(e) => {
                const checked = e.target.checked
                setForm((f) => ({
                  ...f,
                  is_company: checked,
                  contact_emails: checked
                    ? f.contact_emails || []
                    : (f.contact_emails || []).slice(0, 1),
                }))
              }}
              className="h-4 w-4 rounded border-white/20 bg-ink-950 text-brand-500"
            />
            This client is a company
          </label>
          {form.is_company ? (
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-wider text-ink-400">
                Company name *
              </span>
              <input
                required
                className={adminFieldClass}
                value={form.company_name || ''}
                onChange={(e) => setForm((f) => ({ ...f, company_name: e.target.value }))}
              />
            </label>
          ) : null}
          <ClientRegistrationFields
            form={form}
            setForm={setForm}
            fieldClass={adminFieldClass}
            requireId={!form.is_company}
            emailLabel="Login email"
          />
          <div className="space-y-3 rounded-xl border border-white/10 bg-ink-950/40 p-3 sm:p-4">
            <div>
              <p className="text-sm font-semibold text-white">Other emails</p>
              <p className="mt-1 text-xs text-ink-400">
                {form.is_company
                  ? 'These addresses do not sign in. The same address can be used on more than one company. Tick an address to include it on invoices and statements. The login email always receives them.'
                  : 'Optional second email. It does not sign in. Documents go to the login email and this address when ticked.'}
              </p>
            </div>
            {(form.contact_emails || []).map((row, index) => (
              <div key={index} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="email"
                  className={adminFieldClass}
                  value={row.email}
                  placeholder={form.is_company ? 'name@company.com' : 'second@email.com'}
                  onChange={(e) =>
                    setForm((f) => {
                      const next = [...(f.contact_emails || [])]
                      next[index] = { ...next[index], email: e.target.value }
                      return { ...f, contact_emails: next }
                    })
                  }
                />
                <label className="flex shrink-0 items-center gap-2 text-sm text-ink-300">
                  <input
                    type="checkbox"
                    checked={row.receives_communication !== false}
                    onChange={(e) =>
                      setForm((f) => {
                        const next = [...(f.contact_emails || [])]
                        next[index] = {
                          ...next[index],
                          receives_communication: e.target.checked,
                        }
                        return { ...f, contact_emails: next }
                      })
                    }
                    className="h-4 w-4 rounded border-white/20 bg-ink-950 text-brand-500"
                  />
                  Receives invoices and statements
                </label>
                <button
                  type="button"
                  className={adminBtnSecondary}
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      contact_emails: (f.contact_emails || []).filter((_, i) => i !== index),
                    }))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            {(form.contact_emails || []).length < maxExtraEmailsForClient(form) ? (
              <button
                type="button"
                className={adminBtnSecondary}
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    contact_emails: [
                      ...(f.contact_emails || []),
                      { email: '', receives_communication: true },
                    ],
                  }))
                }
              >
                Add email
              </button>
            ) : null}
          </div>
          {canEditOpeningOnForm || (!editingId && staffLike) ? (
            <div className="space-y-3 rounded-xl border border-white/10 bg-ink-950/40 p-3 sm:p-4">
              <div>
                <p className="text-sm font-semibold text-white">Opening balance</p>
                <p className="mt-1 text-xs text-ink-400">
                  Carry-in amount as of a date. This original amount does not change when payments
                  are applied; remaining is calculated from those payments. Positive means the
                  client owes iTreq (same as an invoice).
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs uppercase tracking-wider text-ink-400">
                    Amount (P)
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    className={adminFieldClass}
                    value={form.opening_balance}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, opening_balance: e.target.value }))
                    }
                    placeholder="0.00"
                  />
                </label>
                <div className="block text-sm text-ink-300">
                  <span className="mb-1 block text-xs uppercase tracking-wider text-ink-400">
                    As of date
                  </span>
                  <YearMonthDaySelect
                    value={form.opening_balance_date || ''}
                    onChange={(next) =>
                      setForm((f) => ({ ...f, opening_balance_date: next }))
                    }
                  />
                </div>
              </div>
            </div>
          ) : Number(form.opening_balance) ? (
            <p className="rounded-xl border border-white/10 bg-ink-950/40 px-3 py-2 text-sm text-ink-300">
              Opening balance:{' '}
              <span className="font-semibold text-white">
                {formatPula(form.opening_balance)}
              </span>
              {form.opening_balance_date ? (
                <span className="text-ink-500"> · as of {form.opening_balance_date}</span>
              ) : null}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className={adminBtnPrimary}>
              {saving ? 'Saving…' : editingId ? 'Update client' : 'Add client'}
            </button>
            <button type="button" onClick={closeForm} className={adminBtnSecondary}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {view === 'directory' ? (
        <div className="space-y-3">
          <label className="block max-w-md">
            <span className="sr-only">Search clients</span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, phone, email, or ID…"
              className={adminFieldClass}
              autoComplete="off"
            />
          </label>
          <div className={adminTableShellClass}>
          <table className={adminTableClass}>
            <thead className="bg-ink-900/80 text-xs uppercase tracking-wider text-ink-400">
              <tr>
                <th className={`${adminCellPad} min-w-0`}>Name</th>
                <th className={`${adminCellPad} ${adminColSecondary}`}>ID</th>
                <th className={`${adminCellPad} w-[6.5rem] sm:w-auto`}>Phone</th>
                <th className={`${adminCellPad} ${adminColSecondary}`}>Email</th>
                <th className={`${adminCellPad} ${adminColAction}`} />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-ink-400">
                    Loading…
                  </td>
                </tr>
              ) : clients.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-ink-400">
                    No clients yet.
                  </td>
                </tr>
              ) : filteredClients.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-ink-400">
                    No clients match your search.
                  </td>
                </tr>
              ) : (
                clientList.rows.map((c) => {
                  const open = () => openViewProfile(c)
                  return (
                    <tr
                      key={c.id}
                      data-row-id={c.id}
                      role="link"
                      tabIndex={0}
                      className={`group scroll-mt-28 bg-ink-900/20 ${clickableRowClass} ${
                        c.is_active === false ? 'opacity-60' : ''
                      }${highlightId === c.id ? ' ring-2 ring-amber-400/60' : ''}`}
                      onClick={open}
                      onKeyDown={(e) => activateRowKey(e, open)}
                    >
                      <td className={`${adminCellPad} min-w-0`}>
                        <span
                          className={`${clickableDocClass} break-words`}
                        >
                          {c.name}
                        </span>
                        {c.is_company ? (
                          <span className="ml-2 text-xs text-ink-500">Company</span>
                        ) : null}
                        {c.is_active === false ? (
                          <span className="ml-2 text-xs text-red-300">Inactive</span>
                        ) : null}
                      </td>
                      <td className={`${adminCellPad} text-ink-300 ${adminColSecondary}`}>
                        {c.id_number || '—'}
                      </td>
                      <td className={`${adminCellPad} break-words text-ink-300`}>
                        {c.cellphone || c.phone || '—'}
                      </td>
                      <td className={`max-w-[10rem] px-4 py-3 text-ink-300 sm:max-w-[14rem] ${adminColSecondary}`}>
                        {c.email ? (
                          <span className="block truncate" title={c.email}>
                            {c.email}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`${adminCellPad} text-right ${adminColAction}`}>
                        <ClientRowActions
                          label={`Actions for ${c.name}`}
                          items={clientMenuItems(c)}
                        />
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
          <ListPagination list={clientList} />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap">
            <label className="block w-full min-w-0 sm:w-auto sm:min-w-[14rem] sm:max-w-sm sm:flex-1">
              <span className="sr-only">Search clients</span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search clients…"
                className={`${adminFieldClass} py-1.5 text-[13px]`}
                autoComplete="off"
              />
            </label>
            <YearMonthDaySelect
              size="compact"
              label="From"
              value={txFrom}
              onChange={setTxFrom}
              maxYmd={rangeTodayIso()}
              className="w-full shrink-0 sm:w-[18.75rem]"
            />
            <YearMonthDaySelect
              size="compact"
              label="To"
              value={txTo}
              onChange={setTxTo}
              maxYmd={endOfNextMonthIso()}
              className="w-full shrink-0 sm:w-[18.75rem]"
            />
            <button
              type="button"
              disabled={!txFrom && !txTo}
              onClick={() => {
                setTxFrom('')
                setTxTo('')
              }}
              className={`${adminBtnSecondary} shrink-0 px-3 py-1.5 text-[13px]`}
            >
              Clear
            </button>
          </div>
          {txRangeBackwards ? (
            <p className="text-sm text-amber-200">The “From” date is after the “To” date.</p>
          ) : null}
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-ink-900 lg:grid lg:min-h-[70vh] lg:grid-cols-[minmax(0,17rem)_1fr] lg:items-stretch">
          {/* Mobile: detail panel inline below the selected client */}
          <div className="lg:hidden" data-accounts-client-list>
            <div
              data-accounts-client-list-header
              className="sticky top-0 z-10 border-b border-white/10 bg-ink-900 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-ink-400"
            >
              Clients
            </div>
            {renderAccountsClientListEmpty() ?? (
              <>
                <ul className="py-3">
                  {clientList.rows.map((c) => (
                    <Fragment key={c.id}>
                      <li>{renderAccountsClientButton(c)}</li>
                      {c.id === selectedId ? (
                        <li className="border-b border-white/10">{renderAccountsDetailPanel()}</li>
                      ) : null}
                    </Fragment>
                  ))}
                </ul>
                <ListPagination list={clientList} />
              </>
            )}
          </div>

          {/* Desktop: client list scrolls on its own; detail pane can grow with the ledger */}
          <aside
            data-accounts-client-list
            className="admin-scroll accounts-client-scroll hidden min-h-0 max-h-[70vh] overflow-y-auto border-b border-white/10 lg:block lg:border-b-0"
          >
            <div
              data-accounts-client-list-header
              className="sticky top-0 z-10 border-b border-white/10 bg-ink-900 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-ink-400"
            >
              Clients
            </div>
            {renderAccountsClientListEmpty() ?? (
              <>
                <ul className="py-3">
                  {clientList.rows.map((c) => (
                    <li key={c.id}>{renderAccountsClientButton(c)}</li>
                  ))}
                </ul>
                <ListPagination list={clientList} />
              </>
            )}
          </aside>

          <section className="hidden min-w-0 lg:flex lg:min-h-full lg:flex-col">
            {renderAccountsDetailPanel({ className: 'h-auto min-h-full flex-1' })}
          </section>
        </div>
        </div>
      )}

      {openingBalanceDialogs}
      {balanceAdjustmentDialogs}

      {stmtModalClient ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-ink-950/50 backdrop-blur-[2px]"
            aria-label="Close dialog"
            onClick={closeStatementRangeModal}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="statement-range-title"
            className="relative w-full max-w-lg rounded-2xl border border-white/10 bg-ink-900 p-5 shadow-xl"
          >
            <h2 id="statement-range-title" className="text-base font-semibold text-white">
              Print statement
            </h2>
            <p className="mt-1 text-sm text-ink-300">
              Choose the period for{' '}
              <span className="text-ink-100">{stmtModalClient.name}</span>.
            </p>
            <div className="mt-4 grid grid-cols-1 items-end gap-3">
              <YearMonthDaySelect
                size="compact"
                label="From"
                value={stmtFrom}
                onChange={setStmtFrom}
                className="w-full"
              />
              <YearMonthDaySelect
                size="compact"
                label="To"
                value={stmtTo}
                onChange={setStmtTo}
                className="w-full"
              />
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={printingStmt}
                onClick={closeStatementRangeModal}
                className={adminBtnSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={printingStmt || !stmtFrom || !stmtTo}
                onClick={() =>
                  printClientStatement(stmtModalClient.id, stmtFrom, stmtTo)
                }
                className={adminBtnPrimary}
              >
                {printingStmt ? 'Opening…' : 'Open statement'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AdminPageLayout>
  )
}
