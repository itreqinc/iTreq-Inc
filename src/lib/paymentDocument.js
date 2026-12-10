import { documentRecipients } from './clientEmails'
import {
  openBillingDocumentPrintWindow,
  closeBillingDocumentPrintWindow,
  fillPrintWindowWithHtml,
} from './billingDocument'
import {
  buildPaymentDocumentEmailHtml,
  buildPaymentDocumentModel,
  buildPaymentDocumentPlainText,
  buildPaymentDocumentPrintPage,
  getPaymentDocumentPrintPath,
} from './paymentDocumentHtml'

export {
  openBillingDocumentPrintWindow as openPaymentDocumentPrintWindow,
  closeBillingDocumentPrintWindow as closePaymentDocumentPrintWindow,
}

export function fillPaymentDocumentPrintWindow(win, model, { editUrl } = {}) {
  return fillPrintWindowWithHtml(win, {
    html: buildPaymentDocumentPrintPage(model, { editUrl }),
    title: `${model.title} ${model.docNumber}`,
    path: getPaymentDocumentPrintPath(model),
  })
}

export function preparePaymentDocumentBundle({ payment, client, settings, balanceAfter }) {
  const model = buildPaymentDocumentModel({ payment, client, settings, balanceAfter })
  return {
    model,
    printPageHtml: buildPaymentDocumentPrintPage(model),
    emailHtml: buildPaymentDocumentEmailHtml(model),
    plainText: buildPaymentDocumentPlainText(model),
  }
}

export function buildMailtoForPaymentDocument(model) {
  const recipients = documentRecipients(model.client)
  if (!recipients.length) {
    return { ok: false, message: 'This client has no email address on file.' }
  }
  const subject = encodeURIComponent(`${model.title} ${model.docNumber} — ${model.company.name}`)
  const body = encodeURIComponent(
    `${buildPaymentDocumentPlainText(model)}\n\n—\n${model.company.name}\n${model.company.email}`,
  )
  return { ok: true, href: `mailto:${encodeURIComponent(recipients.join(','))}?subject=${subject}&body=${body}` }
}
