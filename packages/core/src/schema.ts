import type { TableName } from './types';

/**
 * Columns of each synced table, in camelCase. D1 uses the same names in
 * snake_case (see apps/api/migrations). A test checks the two stay in step.
 */
export const COLUMNS: { readonly [T in TableName]: readonly string[] } = {
  app_user: ['id', 'name', 'role', 'disabledAt', 'createdAt'],
  farmer: ['id', 'name', 'barangay', 'phone', 'createdBy', 'createdAt', 'removedAt', 'removedBy'],
  buyer: ['id', 'name', 'truckloadKg', 'createdBy', 'createdAt'],
  worker: ['id', 'name', 'kind', 'createdBy', 'createdAt', 'removedAt', 'removedBy'],
  worker_rate: [
    'id', 'workerId', 'payType', 'rateCents', 'status', 'setBy', 'setAt', 'decidedBy', 'acceptedAt',
    'acceptanceSignature', 'createdAt',
  ],
  price_change: ['id', 'type', 'buyerId', 'farmerId', 'mode', 'centsPerKg', 'effectiveAt', 'changedBy', 'requestId', 'createdAt'],
  purchase: [
    'id', 'ticketNo', 'farmerId', 'mode', 'sacks', 'grossG', 'moistureTenths', 'deductionBp', 'deductionG', 'netG',
    'priceCentsPerKg', 'amountCents', 'advanceDeductedCents', 'cashPaidCents', 'paidBy', 'haulerId', 'haulCents', 'createdBy', 'createdAt',
    'syncedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  delivery: [
    'id', 'ticketNo', 'buyerId', 'status', 'plannedDate', 'targetKg', 'truck', 'loadedG', 'sacks', 'loadedAt',
    'loadedBy', 'haulingCents', 'buyerGrossG', 'buyerMoistureTenths', 'buyerDeductionBp', 'buyerNetG',
    'priceCentsPerKg', 'expectedCents', 'receivedCents', 'receivedBy', 'settledAt', 'settledBy', 'createdBy',
    'createdAt', 'syncedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  money_entry: [
    'id', 'date', 'category', 'amountCents', 'fromHolder', 'toHolder', 'linkType', 'linkId', 'note', 'createdBy',
    'createdAt', 'syncedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  advance: [
    'id', 'partyType', 'partyId', 'amountCents', 'purpose', 'dueDate', 'repayment', 'status', 'requestedBy',
    'requestedAt', 'decidedBy', 'decidedAt', 'decisionNote', 'givenBy', 'termsText', 'borrowerSignature',
    'ownerSignature', 'signedBy', 'signedAt', 'signedDevice', 'docHash', 'interestType', 'interestRateBp',
    'interestStart', 'interestCents', 'createdAt', 'syncedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  advance_repayment: [
    'id', 'advanceId', 'amountCents', 'purchaseId', 'moneyEntryId', 'date', 'createdBy', 'createdAt', 'voidedAt',
    'voidedBy', 'voidReason',
  ],
  request: [
    'id', 'type', 'refId', 'centsPerKg', 'note', 'status', 'requestedBy', 'requestedAt', 'decidedBy', 'decidedAt',
  ],
  cash_count: ['id', 'holderId', 'countedCents', 'expectedCents', 'countedAt', 'createdBy', 'syncedAt'],
  setting: ['key', 'value', 'updatedBy', 'updatedAt'],
  time_log: ['id', 'workerId', 'type', 'at', 'addedBy', 'note', 'createdBy', 'createdAt', 'syncedAt', 'voidedAt', 'voidedBy', 'voidReason'],
  loading_job: ['id', 'date', 'description', 'deliveryId', 'targetKg', 'sacks', 'createdBy', 'createdAt', 'voidedAt', 'voidedBy', 'voidReason'],
  loading_job_crew: ['id', 'jobId', 'workerId', 'doneAt', 'createdBy', 'createdAt'],
  payslip: [
    'id', 'workerId', 'weekStart', 'weekEnd', 'days', 'hauledG', 'grossCents', 'advanceCents', 'netCents', 'paidBy',
    'createdBy', 'createdAt', 'syncedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  pin: ['id', 'kind', 'salt', 'hash', 'setBy', 'setAt'],
  drying: [
    'id', 'startedAt', 'inG', 'inMoistureTenths', 'outG', 'outMoistureTenths', 'doneAt', 'doneBy', 'createdBy', 'createdAt',
    'syncedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  stock_count: [
    'id', 'countedAt', 'countedG', 'systemG', 'note', 'acceptedAt', 'acceptedBy', 'createdBy', 'createdAt', 'syncedAt',
    'voidedAt', 'voidedBy', 'voidReason',
  ],
  pay_adjustment: [
    'id', 'workerId', 'date', 'amountCents', 'reason', 'estimateKg', 'actualKg', 'status', 'createdBy', 'createdAt',
    'decidedBy', 'decidedAt', 'voidedAt', 'voidedBy', 'voidReason',
  ],
  shareholder: ['id', 'name', 'createdBy', 'createdAt'],
  share_rule: ['id', 'planId', 'shareholderId', 'kind', 'percentBp', 'fixedCents', 'effectiveAt', 'setBy', 'createdAt'],
  share_choice: ['id', 'deliveryId', 'payFixed', 'decidedBy', 'decidedAt'],
  deletion_log: ['id', 'tableName', 'kind', 'summary', 'amountCents', 'entryAt', 'reason', 'deletedBy', 'deletedAt'],
};

/** Primary key column of each table. */
export function keyOf(table: TableName): 'id' | 'key' {
  return table === 'setting' ? 'key' : 'id';
}

export function toSnake(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function toCamel(name: string): string {
  return name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}
