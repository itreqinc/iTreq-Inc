import { clientCommunicationEmails } from './clientEmails'
import { COMPANY } from '../data/site'
import { documentLetterheadFromSettings } from './companyDocumentSettings'
import { formatDocMoney } from './money'
import { paymentMethodLabel } from './payments'
import {
  getBillingDocumentLogoUrl,
  getWashedDocumentWatermarkUrl,
  printPreviewToolbarHtml,
} from './billingDocumentHtml'

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Public portal host shown on payment receipts (matches live site). */
const PORTAL_STATEMENT_HOST = 'www.itreqinc.com'
const PORTAL_STATEMENT_URL = `https://${PORTAL_STATEMENT_HOST}/login`

function paymentPortalNotePlainText() {
  return `Note: You can access your detailed statement at ${PORTAL_STATEMENT_HOST}`
}

function formatDocDate(isoDate) {
  if (!isoDate) return '—'
  const parts = String(isoDate).slice(0, 10).split('-')
  if (parts.length !== 3) return isoDate
  return `${parts[0]}/${parts[1]}/${parts[2]}`
}

function clientAddress(client) {
  return (
    client?.physical_address ||
    client?.address ||
    client?.postal_address ||
    ''
  ).trim()
}

/**
 * @param {{ payment: object, client: object, settings: object|null, balanceAfter?: number|null }} input
 */
export function buildPaymentDocumentModel({ payment, client, settings, balanceAfter = null }) {
  const letterhead = documentLetterheadFromSettings(settings)
  const companyName = settings?.company_name?.trim() || COMPANY.name
  const currency = settings?.currency?.trim() || 'BWP'
  const amount = Number(payment.amount) || 0
  const allocations = (payment.allocations || [])
    .filter((a) => Number(a.amount) > 0)
    .map((a) => {
      const inv = Array.isArray(a.invoices) ? a.invoices[0] : a.invoices
      return {
        invoiceNumber: inv?.number || 'Invoice',
        amount: Number(a.amount) || 0,
      }
    })
  const allocatedTotal = Math.round(
    allocations.reduce((sum, a) => sum + a.amount, 0) * 100,
  ) / 100
  const unallocated = Math.round((amount - allocatedTotal) * 100) / 100
  const reference = payment.reference?.trim() || ''
  const shortId = String(payment.id || '').replace(/-/g, '').slice(0, 8).toUpperCase()
  const balanceAfterNum = Number(balanceAfter)
  const roundedBalance =
    Number.isFinite(balanceAfterNum) && Math.abs(balanceAfterNum) > 0.001
      ? Math.round(balanceAfterNum * 100) / 100
      : null
  // Positive balance = client still owes; negative = credit left on account.
  const accountPosition =
    roundedBalance == null
      ? null
      : roundedBalance > 0
        ? {
            kind: 'owing',
            label: 'Amount still owing',
            amount: roundedBalance,
          }
        : {
            kind: 'credit',
            label: 'Credit remaining on your account',
            amount: Math.abs(roundedBalance),
          }

  const phoneDisplay =
    client?.cellphone || client?.phone || client?.landline || ''

  return {
    type: 'payment',
    title: 'Payment Receipt',
    docNumber: reference || shortId || 'Receipt',
    numberLabel: reference ? 'Reference' : 'Receipt #',
    paymentDate: payment.payment_date || '',
    paymentDateFormatted: formatDocDate(payment.payment_date),
    method: payment.method || '',
    methodLabel: paymentMethodLabel(payment.method),
    reference,
    notes: payment.notes?.trim() || '',
    amount,
    allocatedTotal,
    unallocated: unallocated > 0.001 ? unallocated : 0,
    balanceAfter: roundedBalance,
    accountPosition,
    allocations,
    currency,
    logoUrl: getBillingDocumentLogoUrl(),
    watermarkUrl: getWashedDocumentWatermarkUrl(),
    company: {
      name: companyName,
      addressLines: letterhead.addressLines,
      contactPhone: letterhead.contactPhone,
      email: letterhead.email,
      phone: letterhead.contactPhone,
      bankingLines: letterhead.bankingLines,
    },
    client: {
      name: client?.name || payment.clients?.name || 'Client',
      contactName: client?.is_company
        ? [client.first_name, client.middle_name, client.surname]
            .map((part) => String(part || '').trim())
            .filter(Boolean)
            .join(' ')
        : '',
      email: client?.email || '',
      communicationEmails: clientCommunicationEmails(client),
      phone: phoneDisplay,
      address: clientAddress(client),
    },
  }
}

const PRINT_STYLES = `
  @page {
    size: A4 portrait;
    margin: 10mm 11mm;
  }
  * { box-sizing: border-box; }
  html {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  body {
    margin: 0;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 10pt;
    color: #000;
    background: #fff;
  }
  .doc {
    max-width: 182mm;
    margin: 0 auto;
    padding: 8px 0 24px;
    min-height: 250mm;
    display: flex;
    flex-direction: column;
    position: relative;
    /* Watermark sits on the whole receipt body (inline background-image). */
    background-color: #fff;
    background-repeat: no-repeat;
    background-position: center 42%;
    background-size: 58% auto;
  }
  .doc > * {
    position: relative;
    z-index: 1;
  }
  .lines-stage {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: 120px;
    margin-bottom: 0;
  }
  .lines-stage-inner {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: inherit;
  }
  .lines-watermark {
    display: none;
  }
  .toolbar {
    max-width: 182mm;
    margin: 0 auto;
    padding: 12px 0 0;
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    font-family: system-ui, sans-serif;
    font-size: 13px;
  }
  .print-hint {
    flex: 1 1 100%;
    margin: 0 0 8px;
    color: #444;
    line-height: 1.4;
  }
  .toolbar button {
    font: inherit;
    cursor: pointer;
    border-radius: 6px;
    border: 1px solid #999;
    background: #fff;
    padding: 8px 14px;
    font-weight: 600;
  }
  .toolbar button.primary {
    background: #6dc03f;
    border-color: #52992e;
    color: #050608;
  }
  .head {
    margin-bottom: 10px;
  }
  .letterhead-row {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .letterhead-logo {
    width: auto;
    max-width: 260px;
    height: auto;
    max-height: 80px;
    object-fit: contain;
    display: block;
  }
  .letterhead-meta {
    font-size: 10pt;
    line-height: 1.45;
    margin: 0;
  }
  .doc-title-block {
    text-align: right;
    margin: 14px 0 18px;
    padding-bottom: 12px;
    border-bottom: 1px solid rgba(0,0,0,0.18);
  }
  .doc-type {
    font-size: 18pt;
    font-weight: 700;
    margin: 0 0 10px;
    line-height: 1.15;
  }
  .meta-table {
    border-collapse: collapse;
    margin-left: auto;
    font-size: 10pt;
  }
  .meta-table td {
    padding: 2px 0 2px 16px;
    text-align: left;
  }
  .meta-table td:first-child {
    color: #444;
    padding-left: 0;
    text-align: right;
    white-space: nowrap;
  }
  .party-row {
    display: flex;
    gap: 16px;
    margin-bottom: 18px;
  }
  .party-box {
    flex: 0 1 55%;
    max-width: 55%;
    border: none;
    padding: 0;
    min-height: 0;
  }
  .party-box .label {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #555;
    margin-bottom: 6px;
  }
  .party-box .body {
    white-space: pre-line;
    line-height: 1.45;
  }
  .amount-hero {
    width: 100%;
    margin: 4px 0 18px;
    border-collapse: collapse;
    border: none;
    background: transparent;
  }
  .amount-hero td {
    padding: 8px 0;
    vertical-align: baseline;
  }
  .amount-hero .label {
    font-size: 10pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .amount-hero .value {
    font-size: 16pt;
    font-weight: 700;
    text-align: right;
    white-space: nowrap;
  }
  table.alloc {
    width: 100%;
    border-collapse: collapse;
    font-size: 10pt;
    margin-bottom: 14px;
    position: relative;
    z-index: 1;
  }
  table.alloc th {
    text-align: left;
    font-size: 8pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    border-bottom: 1px solid rgba(0,0,0,0.2);
    padding: 8px 8px 8px 0;
  }
  table.alloc th.num,
  table.alloc td.num {
    text-align: right;
    white-space: nowrap;
    padding-right: 0;
  }
  table.alloc td {
    padding: 8px 8px 8px 0;
    border-bottom: 1px solid rgba(0,0,0,0.08);
    vertical-align: top;
  }
  .totals {
    margin-left: auto;
    width: 240px;
    border-collapse: collapse;
    font-size: 10pt;
  }
  .totals td {
    padding: 4px 0;
  }
  .totals td:last-child {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .totals tr.strong td {
    font-weight: 700;
    border-top: 1px solid rgba(0,0,0,0.2);
    padding-top: 8px;
  }
  .notes {
    margin-top: 18px;
    padding-top: 12px;
    border-top: 1px solid rgba(0,0,0,0.12);
    font-size: 10pt;
    line-height: 1.45;
    white-space: pre-line;
  }
  .notes .label {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #555;
    margin-bottom: 6px;
  }
  .portal-note {
    margin-top: auto;
    padding-top: 28px;
    font-size: 10pt;
    color: #333;
  }
  .portal-note a {
    color: #111;
    text-decoration: underline;
  }
  .thanks {
    margin-top: 10px;
    padding-top: 0;
    font-size: 10pt;
    color: #333;
  }
  @media print {
    .toolbar, .no-print { display: none !important; }
    .doc { padding: 0; }
  }
`

function renderPaymentBody(model) {
  const addressLines = model.company.addressLines.map((l) => escapeHtml(l)).join('<br/>')
  const letterheadContact = [
    addressLines,
    model.company.contactPhone
      ? `Contact: ${escapeHtml(model.company.contactPhone)}`
      : '',
    model.company.email ? escapeHtml(model.company.email) : '',
  ]
    .filter(Boolean)
    .join('<br/>')

  const clientBody = [
    model.client.name,
    model.client.contactName ? `Contact: ${model.client.contactName}` : '',
    model.client.address,
    model.client.phone,
    model.client.email,
  ]
    .filter(Boolean)
    .join('\n')

  const allocRows =
    model.allocations.length === 0
      ? `<tr><td colspan="2" style="color:#666">No invoices allocated — full amount credited to account.</td></tr>`
      : model.allocations
          .map(
            (a) => `
    <tr>
      <td>Invoice ${escapeHtml(a.invoiceNumber)}</td>
      <td class="num">${escapeHtml(formatDocMoney(a.amount, model.currency))}</td>
    </tr>`,
          )
          .join('')

  // Washed PNG already — no white overlay (email clients often drop multi-layer bg).
  const watermarkStyle = [
    `background-image:url('${escapeHtml(model.watermarkUrl)}')`,
    'background-repeat:no-repeat',
    'background-position:center 42%',
    'background-size:58% auto',
    'background-color:#ffffff',
  ].join(';')

  return `
    <div class="doc" style="${watermarkStyle}">
      <header class="head">
        <div class="letterhead">
          <div class="letterhead-row">
            <img
              class="letterhead-logo"
              src="${escapeHtml(model.logoUrl)}"
              alt="${escapeHtml(model.company.name)}"
            />
            <p class="letterhead-meta">
              ${letterheadContact || '—'}
            </p>
          </div>
        </div>
      </header>

      <div class="doc-title-block">
        <p class="doc-type">${escapeHtml(model.title)}</p>
        <table class="meta-table">
          <tr><td>Date</td><td>${escapeHtml(model.paymentDateFormatted)}</td></tr>
          <tr><td>${escapeHtml(model.numberLabel)}</td><td>${escapeHtml(model.docNumber)}</td></tr>
          <tr><td>Method</td><td>${escapeHtml(model.methodLabel)}</td></tr>
        </table>
      </div>

      <div class="party-row">
        <div class="party-box">
          <div class="label">Received from</div>
          <div class="body">${escapeHtml(clientBody) || '—'}</div>
        </div>
      </div>

      <table class="amount-hero" role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td class="label">Amount received</td>
          <td class="value">${escapeHtml(formatDocMoney(model.amount, model.currency))}</td>
        </tr>
      </table>

      <div class="lines-stage">
      <div class="lines-stage-inner">
      <table class="alloc">
        <thead>
          <tr>
            <th>Applied to</th>
            <th class="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${allocRows}
        </tbody>
      </table>
      </div>
      </div>

      <table class="totals">
        <tr class="strong">
          <td>Total received</td>
          <td>${escapeHtml(formatDocMoney(model.amount, model.currency))}</td>
        </tr>
        <tr>
          <td>Allocated</td>
          <td>${escapeHtml(formatDocMoney(model.allocatedTotal, model.currency))}</td>
        </tr>
        ${
          model.accountPosition
            ? `<tr>
          <td>${escapeHtml(model.accountPosition.label)}</td>
          <td>${escapeHtml(formatDocMoney(model.accountPosition.amount, model.currency))}</td>
        </tr>`
            : ''
        }
      </table>

      ${
        model.notes
          ? `<div class="notes"><div class="label">Notes</div>${escapeHtml(model.notes)}</div>`
          : ''
      }

      <p class="portal-note">
        Note: You can access your detailed statement at
        <a href="${PORTAL_STATEMENT_URL}">${escapeHtml(PORTAL_STATEMENT_HOST)}</a>
      </p>
      <p class="thanks">Thank you for your payment.</p>
    </div>`
}

export function getPaymentDocumentPrintPath(model) {
  const slug = String(model.docNumber || 'receipt')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
  return `/print/payment-receipt/${slug || 'receipt'}`
}

export function buildPaymentDocumentPrintPage(model, { editUrl } = {}) {
  const body = renderPaymentBody(model)
  const title = `${model.title} ${model.docNumber}`
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${PRINT_STYLES}</style>
</head>
<body>
  ${printPreviewToolbarHtml({
    title,
    editUrl,
    hintHtml:
      'Sized for <strong>A4</strong>. In the print dialog, turn off <strong>Headers and footers</strong> for a clean PDF.',
  })}
  ${body}
</body>
</html>`
}

/**
 * Gmail (esp. mobile) ignores a lot of &lt;style&gt; and flex/float. Zoho keeps
 * CSS more faithfully — match Zoho by using nested tables + inline styles only.
 */
function renderPaymentEmailBody(model) {
  const addressLines = model.company.addressLines.map((l) => escapeHtml(l)).join('<br/>')
  const letterheadContact = [
    addressLines,
    model.company.contactPhone
      ? `Contact: ${escapeHtml(model.company.contactPhone)}`
      : '',
    model.company.email
      ? `<a href="mailto:${escapeHtml(model.company.email)}" style="color:#111111;text-decoration:none;">${escapeHtml(model.company.email)}</a>`
      : '',
  ]
    .filter(Boolean)
    .join('<br/>')

  const clientLines = [
    escapeHtml(model.client.name),
    model.client.contactName
      ? `Contact: ${escapeHtml(model.client.contactName)}`
      : '',
    escapeHtml(model.client.address),
    escapeHtml(model.client.phone),
    model.client.email
      ? `<a href="mailto:${escapeHtml(model.client.email)}" style="color:#111111;text-decoration:none;">${escapeHtml(model.client.email)}</a>`
      : '',
  ]
    .filter(Boolean)
    .join('<br/>')

  const allocRows =
    model.allocations.length === 0
      ? `<tr>
          <td colspan="2" style="padding:8px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#555555;border-bottom:1px solid #e6e6e6;">
            No invoices allocated — full amount credited to account.
          </td>
        </tr>`
      : model.allocations
          .map(
            (a) => `<tr>
          <td style="padding:8px 12px 8px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;border-bottom:1px solid #eeeeee;vertical-align:top;">
            Invoice ${escapeHtml(a.invoiceNumber)}
          </td>
          <td align="right" style="padding:8px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;border-bottom:1px solid #eeeeee;white-space:nowrap;vertical-align:top;">
            ${escapeHtml(formatDocMoney(a.amount, model.currency))}
          </td>
        </tr>`,
          )
          .join('')

  const accountRow = model.accountPosition
    ? `<tr>
        <td style="padding:4px 16px 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;">
          ${escapeHtml(model.accountPosition.label)}
        </td>
        <td align="right" style="padding:4px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;white-space:nowrap;">
          ${escapeHtml(formatDocMoney(model.accountPosition.amount, model.currency))}
        </td>
      </tr>`
    : ''

  const notesBlock = model.notes
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;border-top:1px solid #dddddd;">
        <tr>
          <td style="padding:12px 0 0;font-family:Arial,Helvetica,sans-serif;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#555555;margin:0 0 6px;">Notes</div>
            <div style="font-size:13px;line-height:1.45;color:#111111;white-space:pre-line;">${escapeHtml(model.notes)}</div>
          </td>
        </tr>
      </table>`
    : ''

  // Pre-washed asset — Gmail cannot fade a full-opacity background-image.
  const watermarkStyle = [
    `background-color:#ffffff`,
    `background-image:url('${escapeHtml(model.watermarkUrl)}')`,
    'background-repeat:no-repeat',
    'background-position:center 48%',
    'background-size:52% auto',
  ].join(';')

  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0;padding:0;background-color:#ffffff;">
    <tr>
      <td align="center" style="padding:0;background-color:#ffffff;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;width:100%;margin:0 auto;background-color:#ffffff;${watermarkStyle}">
          <tr>
            <td style="padding:18px 14px 28px;font-family:Arial,Helvetica,sans-serif;color:#111111;">

              <!-- 1. Header left: logo + company -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                <tr>
                  <td align="left" valign="top" style="padding:0 0 8px;text-align:left;vertical-align:top;">
                    <img
                      src="${escapeHtml(model.logoUrl)}"
                      alt="${escapeHtml(model.company.name)}"
                      width="200"
                      style="display:block;border:0;outline:none;text-decoration:none;width:200px;max-width:100%;height:auto;"
                    />
                  </td>
                </tr>
                <tr>
                  <td align="left" style="padding:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.45;color:#222222;text-align:left;">
                    ${letterheadContact || '—'}
                  </td>
                </tr>
              </table>

              <!-- 2. Payment Receipt + meta, right, below header -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 0;border-collapse:collapse;border-bottom:1px solid #cccccc;">
                <tr>
                  <td align="right" style="padding:0 0 12px;text-align:right;">
                    <div style="font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:700;line-height:1.2;color:#111111;margin:0 0 10px;">
                      ${escapeHtml(model.title)}
                    </div>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="right" style="margin-left:auto;border-collapse:collapse;">
                      <tr>
                        <td align="right" style="padding:2px 10px 2px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#555555;white-space:nowrap;">Date</td>
                        <td align="left" style="padding:2px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;white-space:nowrap;">${escapeHtml(model.paymentDateFormatted)}</td>
                      </tr>
                      <tr>
                        <td align="right" style="padding:2px 10px 2px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#555555;white-space:nowrap;">${escapeHtml(model.numberLabel)}</td>
                        <td align="left" style="padding:2px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;white-space:nowrap;">${escapeHtml(model.docNumber)}</td>
                      </tr>
                      <tr>
                        <td align="right" style="padding:2px 10px 2px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#555555;white-space:nowrap;">Method</td>
                        <td align="left" style="padding:2px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;white-space:nowrap;">${escapeHtml(model.methodLabel)}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- 3. Received from, left, below Payment Receipt — no border -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 0;border-collapse:collapse;">
                <tr>
                  <td width="58%" align="left" valign="top" style="padding:0;text-align:left;vertical-align:top;font-family:Arial,Helvetica,sans-serif;">
                    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#555555;margin:0 0 6px;">Received from</div>
                    <div style="font-size:13px;line-height:1.45;color:#111111;">${clientLines || '—'}</div>
                  </td>
                  <td width="42%" style="padding:0;font-size:0;line-height:0;">&nbsp;</td>
                </tr>
              </table>

              <!-- Amount: no fill — watermark shows through -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 0;border-collapse:collapse;background:transparent;">
                <tr>
                  <td width="58%" valign="middle" style="padding:8px 12px 8px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#111111;background:transparent;">
                    Amount received
                  </td>
                  <td width="42%" valign="middle" align="right" style="padding:8px 0;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:700;color:#111111;white-space:nowrap;text-align:right;background:transparent;">
                    ${escapeHtml(formatDocMoney(model.amount, model.currency))}
                  </td>
                </tr>
              </table>

              <!-- Applied to -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 0;border-collapse:collapse;">
                <tr>
                  <td style="padding:0 12px 8px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#555555;border-bottom:1px solid #cccccc;">
                    Applied to
                  </td>
                  <td align="right" style="padding:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#555555;border-bottom:1px solid #cccccc;text-align:right;">
                    Amount
                  </td>
                </tr>
                ${allocRows}
              </table>

              <!-- Totals -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 0;border-collapse:collapse;">
                <tr>
                  <td align="right" style="padding:0;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;min-width:220px;width:260px;max-width:100%;">
                      <tr>
                        <td style="padding:8px 16px 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;color:#111111;border-top:1px solid #cccccc;">
                          Total received
                        </td>
                        <td align="right" style="padding:8px 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;color:#111111;white-space:nowrap;border-top:1px solid #cccccc;">
                          ${escapeHtml(formatDocMoney(model.amount, model.currency))}
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:4px 16px 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;">
                          Allocated
                        </td>
                        <td align="right" style="padding:4px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111111;white-space:nowrap;">
                          ${escapeHtml(formatDocMoney(model.allocatedTotal, model.currency))}
                        </td>
                      </tr>
                      ${accountRow}
                    </table>
                  </td>
                </tr>
              </table>

              ${notesBlock}

              <p style="margin:24px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#333333;">
                Note: You can access your detailed statement at
                <a href="${PORTAL_STATEMENT_URL}" style="color:#111111;text-decoration:underline;">${escapeHtml(PORTAL_STATEMENT_HOST)}</a>
              </p>
              <p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#333333;">
                Thank you for your payment.
              </p>

            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`
}

export function buildPaymentDocumentEmailHtml(model) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${escapeHtml(model.title)}</title>
  <style>
    :root { color-scheme: light only; }
    body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
${renderPaymentEmailBody(model)}
</body>
</html>`
}

export function buildPaymentDocumentPlainText(model) {
  const allocLines = model.allocations.length
    ? model.allocations
        .map((a) => `Invoice ${a.invoiceNumber}\t${formatDocMoney(a.amount, model.currency)}`)
        .join('\n')
    : 'No invoices allocated — full amount credited to account.'

  return `${model.title} ${model.docNumber}
Date: ${model.paymentDateFormatted}
Method: ${model.methodLabel}
${model.reference ? `Reference: ${model.reference}\n` : ''}
${model.company.name}

Received from:
${model.client.name}
${model.client.address || ''}

Amount received: ${formatDocMoney(model.amount, model.currency)}

Applied to:
${allocLines}

Total received: ${formatDocMoney(model.amount, model.currency)}
Allocated: ${formatDocMoney(model.allocatedTotal, model.currency)}
${model.accountPosition ? `${model.accountPosition.label}: ${formatDocMoney(model.accountPosition.amount, model.currency)}\n` : ''}${model.notes ? `\nNotes:\n${model.notes}` : ''}

${paymentPortalNotePlainText()}

Thank you for your payment.`
}
