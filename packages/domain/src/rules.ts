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

