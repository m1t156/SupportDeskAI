import type { OrderStatus, PolicyEligibility, RuleEvaluationDto } from '@supportdesk/contracts';
import { AppError } from './errors.js';

const HOURS_48_MS = 48 * 60 * 60 * 1000;
const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000;

export interface RuleOrderInput {
  status: OrderStatus;
  deliveredAt: Date | null;
}

export interface EvaluatePolicyInput {
  order: RuleOrderInput | null;
  firstIssueReportedAt: Date;
  itemConditionUnopened?: boolean | null;
}

export function evaluatePolicyWindows(input: EvaluatePolicyInput): RuleEvaluationDto {
  const missingFacts: string[] = [];

  if (!input.order) {
    return {
      missingOrDamaged48h: 'NEEDS_FACTS',
      changeOfMind7d: 'NEEDS_FACTS',
      elapsedHours: null,
      contradiction: null,
      missingFacts: ['linkedOrder'],
    };
  }

  if (input.order.status !== 'DELIVERED' || !input.order.deliveredAt) {
    return {
      missingOrDamaged48h: 'NEEDS_FACTS',
      changeOfMind7d: 'NEEDS_FACTS',
      elapsedHours: null,
      contradiction: null,
      missingFacts: ['orderDelivery'],
    };
  }

  const elapsedMs = input.firstIssueReportedAt.getTime() - input.order.deliveredAt.getTime();
  if (elapsedMs < 0) {
    return {
      missingOrDamaged48h: 'NEEDS_FACTS',
      changeOfMind7d: 'NEEDS_FACTS',
      elapsedHours: null,
      contradiction: 'DELIVERED_AFTER_REPORTED',
      missingFacts: ['consistentTimestamps'],
    };
  }

  const elapsedHours = Math.round((elapsedMs / (60 * 60 * 1000)) * 1000) / 1000;
  const missingOrDamaged48h: PolicyEligibility =
    elapsedMs <= HOURS_48_MS ? 'WITHIN_WINDOW' : 'OUTSIDE_WINDOW';

  let changeOfMind7d: PolicyEligibility;
  if (elapsedMs > DAYS_7_MS) {
    changeOfMind7d = 'OUTSIDE_WINDOW';
  } else if (
    input.itemConditionUnopened === null ||
    input.itemConditionUnopened === undefined
  ) {
    changeOfMind7d = 'NEEDS_FACTS';
    missingFacts.push('itemConditionUnopened');
  } else if (input.itemConditionUnopened === false) {
    changeOfMind7d = 'OUTSIDE_WINDOW';
  } else {
    changeOfMind7d = 'WITHIN_WINDOW';
  }

  return {
    missingOrDamaged48h,
    changeOfMind7d,
    elapsedHours,
    contradiction: null,
    missingFacts,
  };
}

export function calculateMissingQuantity(
  orderedQuantity: number,
  receivedQuantity: number,
): { orderedQuantity: number; receivedQuantity: number; missingQuantity: number } {
  if (!Number.isInteger(orderedQuantity) || orderedQuantity <= 0) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Ordered quantity must be a positive integer.',
    });
  }
  if (
    !Number.isInteger(receivedQuantity) ||
    receivedQuantity < 0 ||
    receivedQuantity > orderedQuantity
  ) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message:
        'Received quantity must be a non-negative integer not exceeding ordered quantity.',
    });
  }
  return {
    orderedQuantity,
    receivedQuantity,
    missingQuantity: orderedQuantity - receivedQuantity,
  };
}

export interface TicketRuleSummary {
  missingOrDamaged48h: PolicyEligibility;
  changeOfMind7d: PolicyEligibility;
  elapsedHours: number | null;
  contradiction: string | null;
  missingFacts: string[];
  claimType: 'MISSING' | 'DAMAGED' | 'CHANGE_OF_MIND' | 'ORDER_STATUS' | 'OTHER';
  statedReceivedQuantity?: number | null;
  computedMissingQuantity?: number | null;
}

function parseQuantitySignals(combinedLower: string): {
  receivedQuantity: number | null;
  missingQuantity: number | null;
} {
  let receivedQuantity: number | null = null;
  const rxNumMatch =
    /(?:đã\s*nhận|thực\s*nhận|nhận(?:\s*được)?|trong\s*(?:hộp|thùng)(?:\s*chỉ)?\s*có|chỉ\s*(?:có|thấy|còn)|đếm(?:\s*trong\s*thùng)?\s*có(?:\s*tận)?|received|got)\s*(\d+)(?!\s*(?:h\b|giờ|ngày|hours?|days?))/u.exec(
      combinedLower,
    );
  if (rxNumMatch) {
    receivedQuantity = Number(rxNumMatch[1]);
  } else if (/(?:received\s+one|got\s+one)\b/u.test(combinedLower) || /(?:nhận|chỉ\s*(?:có|thấy))\s*một\b/u.test(combinedLower)) {
    receivedQuantity = 1;
  } else if (/(?:received\s+two|got\s+two)\b/u.test(combinedLower) || /(?:nhận|chỉ\s*(?:có|thấy))\s*hai\b/u.test(combinedLower)) {
    receivedQuantity = 2;
  } else if (/(?:received\s+three|got\s+three)\b/u.test(combinedLower) || /(?:nhận|chỉ\s*(?:có|thấy))\s*ba\b/u.test(combinedLower)) {
    receivedQuantity = 3;
  } else if (/(?:received\s+zero|chưa\s+nhận\s+được|không\s+nhận\s+được)/u.test(combinedLower)) {
    receivedQuantity = 0;
  }

  let missingQuantity: number | null = null;
  const missNumMatch =
    /(?:bị\s*thiếu|thiếu|missing|short(?:\s*of)?)\s*(\d+)(?!\s*(?:h\b|giờ|ngày|hours?|days?))/u.exec(
      combinedLower,
    );
  if (missNumMatch) {
    missingQuantity = Number(missNumMatch[1]);
  } else if (
    /\b(?:one|a)\s+(?:[a-z0-9_-]+\s+){0,2}(?:is\s+|are\s+|was\s+)?missing\b/u.test(combinedLower) ||
    /(?:bị\s*thiếu|thiếu|missing)\s+(?:one|một)\b/u.test(combinedLower)
  ) {
    missingQuantity = 1;
  } else if (
    /\btwo\s+(?:[a-z0-9_-]+\s+){0,2}(?:are\s+|were\s+|is\s+)?missing\b/u.test(combinedLower) ||
    /(?:bị\s*thiếu|thiếu|missing)\s+(?:two|hai)\b/u.test(combinedLower)
  ) {
    missingQuantity = 2;
  } else if (
    /\bthree\s+(?:[a-z0-9_-]+\s+){0,2}(?:are\s+|were\s+|is\s+)?missing\b/u.test(combinedLower) ||
    /(?:bị\s*thiếu|thiếu|missing)\s+(?:three|ba)\b/u.test(combinedLower)
  ) {
    missingQuantity = 3;
  }

  return { receivedQuantity, missingQuantity };
}

export function detectTicketRuleSummary(input: {
  order: (RuleOrderInput & { items?: Array<{ sku: string; quantity: number }> }) | null;
  firstIssueReportedAt: Date;
  customerTexts: string[];
  itemConditionUnopened?: boolean | null;
}): TicketRuleSummary {
  const combined = input.customerTexts.join('\n').toLowerCase().normalize('NFC');
  let itemCondition = input.itemConditionUnopened ?? null;
  if (itemCondition === null) {
    if (
      combined.includes('đã mở') ||
      combined.includes('đã dùng') ||
      combined.includes('used') ||
      combined.includes('opened')
    ) {
      itemCondition = false;
    } else if (
      combined.includes('chưa mở') ||
      combined.includes('nguyên tem') ||
      combined.includes('nguyên seal') ||
      combined.includes('unopened') ||
      combined.includes('chưa sử dụng')
    ) {
      itemCondition = true;
    }
  }

  const baseEval = evaluatePolicyWindows({
    order: input.order,
    firstIssueReportedAt: input.firstIssueReportedAt,
    itemConditionUnopened: itemCondition,
  });

  const missingFacts = new Set(baseEval.missingFacts);
  let contradiction = baseEval.contradiction;
  const qtySignals = parseQuantitySignals(combined);
  let statedReceivedQuantity = qtySignals.receivedQuantity;
  let computedMissingQuantity: number | null = null;

  let claimType: TicketRuleSummary['claimType'] = 'OTHER';
  if (
    combined.includes('vỡ') ||
    combined.includes('hỏng') ||
    combined.includes('nứt') ||
    combined.includes('sứt') ||
    combined.includes('móp') ||
    combined.includes('mẻ') ||
    combined.includes('broken') ||
    combined.includes('damaged') ||
    combined.includes('cracked') ||
    combined.includes('chipped')
  ) {
    claimType = 'DAMAGED';
    missingFacts.delete('itemConditionUnopened');
    missingFacts.add('damageDescriptionAndPhoto');
  } else if (
    combined.includes('thiếu') ||
    combined.includes('missing') ||
    combined.includes('nhận1') ||
    combined.includes('nhận 1') ||
    combined.includes('received') ||
    qtySignals.receivedQuantity !== null ||
    qtySignals.missingQuantity !== null
  ) {
    claimType = 'MISSING';
    missingFacts.delete('itemConditionUnopened');
    if (input.order?.items && input.order.items.length > 0) {
      const matchedItems = input.order.items.filter((i) =>
        combined.includes(i.sku.toLowerCase()),
      );
      const mentionsSku = matchedItems.length > 0;
      const singleOrderItem = input.order.items.length === 1 ? input.order.items[0]! : null;
      if (!mentionsSku && input.order.items.length > 1) {
        missingFacts.add('missingItemSku');
      }
      const targetOrdered =
        matchedItems.length === 1
          ? matchedItems[0]!.quantity
          : singleOrderItem
            ? singleOrderItem.quantity
            : Math.max(...input.order.items.map((i) => i.quantity));

      if (statedReceivedQuantity !== null) {
        if (statedReceivedQuantity > targetOrdered) {
          contradiction = contradiction ?? 'RECEIVED_EXCEEDS_ORDERED';
          missingFacts.add('consistentReceivedQuantity');
        } else if (statedReceivedQuantity >= 0) {
          computedMissingQuantity = targetOrdered - statedReceivedQuantity;
        }
      } else if (qtySignals.missingQuantity !== null && (singleOrderItem !== null || matchedItems.length === 1)) {
        if (qtySignals.missingQuantity > targetOrdered) {
          contradiction = contradiction ?? 'MISSING_EXCEEDS_ORDERED';
          missingFacts.add('consistentReceivedQuantity');
        } else if (qtySignals.missingQuantity >= 0) {
          statedReceivedQuantity = targetOrdered - qtySignals.missingQuantity;
          computedMissingQuantity = qtySignals.missingQuantity;
        }
      } else {
        missingFacts.add('receivedQuantity');
      }
    }
  } else if (
    combined.includes('đổi ý') ||
    combined.includes('không thích') ||
    combined.includes('trả') ||
    combined.includes('change of mind') ||
    combined.includes('return')
  ) {
    claimType = 'CHANGE_OF_MIND';
  } else if (
    combined.includes('giao chưa') ||
    combined.includes('trạng thái') ||
    combined.includes('bao giờ giao') ||
    combined.includes('khi nào giao') ||
    combined.includes('đến chưa') ||
    combined.includes('giao tới') ||
    combined.includes('status') ||
    combined.includes('delivered') ||
    combined.includes('shipped') ||
    combined.includes('arrive') ||
    combined.includes('eta')
  ) {
    claimType = 'ORDER_STATUS';
    missingFacts.delete('itemConditionUnopened');
  }

  return {
    missingOrDamaged48h: baseEval.missingOrDamaged48h,
    changeOfMind7d: baseEval.changeOfMind7d,
    elapsedHours: baseEval.elapsedHours,
    contradiction,
    missingFacts: Array.from(missingFacts),
    claimType,
    statedReceivedQuantity,
    computedMissingQuantity,
  };
}

