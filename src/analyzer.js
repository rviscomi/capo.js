/**
 * Core DOM-agnostic analyzer for capo.js
 * Provides single-pass analysis of HTML <head> elements
 *
 * @module analyzer
 */

import * as rules from "./lib/rules.js";
import { getValidationWarnings, getCustomValidations } from "./lib/validation.js";
import { resolveEffectivePageUrl, validateHeaders } from "./lib/validations/http-headers.js";

/**
 * @typedef {import('./adapters/adapter.js').AdapterInterface} AdapterInterface
 * @typedef {import('./lib/headers.js').HeadersInput} HeadersInput
 * @typedef {import('./lib/validations/http-headers.js').HeaderValidation} HeaderValidation
 *
 * @typedef {Object} WeightInfo
 * @property {any} element - The DOM/AST element
 * @property {number} weight - Computed weight (0-10)
 */

/**
 * @typedef {Object} ValidationWarning
 * @property {string} [ruleId] - The rule identifier
 * @property {string} warning - Warning message
 * @property {any} [element] - Associated element
 * @property {Array<any>} [elements] - Associated elements array
 */

/**
 * @typedef {Object} CustomValidation
 * @property {string} [ruleId] - The primary rule identifier
 * @property {string[]} [ruleIds] - All rule identifiers when multiple rules matched the element
 * @property {any} element - The element with validation issues
 * @property {Array<string>} warnings - Validation warning messages
 * @property {any} [payload] - Extra diagnostic payload
 */

/**
 * @typedef {Object} AnalysisResult
 * @property {Array<WeightInfo>} weights - Weight information for each element
 * @property {Array<ValidationWarning>} validationWarnings - Document-level validation warnings
 * @property {Array<CustomValidation>} customValidations - Element-level validation warnings
 * @property {Array<HeaderValidation>} headerValidations - HTTP response header validation warnings
 * @property {import('./lib/headers.js').NormalizedHeaders} [responseHeaders] - Normalized HTTP response headers when provided
 * @property {any} headElement - Reference to the analyzed head element
 */

/**
 * @typedef {Object} OrderingViolation
 * @property {number} index
 * @property {any} currentElement
 * @property {any} nextElement
 * @property {number} currentWeight
 * @property {number} nextWeight
 * @property {string} currentCategory
 * @property {string} nextCategory
 * @property {string} message
 */

/**
 * @typedef {AnalysisResult & { orderingViolations: Array<OrderingViolation> }} AnalysisResultWithOrdering
 */

/**
 * @typedef {Object} AnalyzeHeadOptions
 * @property {boolean} [includeValidation=true] - Whether to include document-level validation warnings
 * @property {boolean} [includeCustomValidations=true] - Whether to include element-level custom validations
 * @property {boolean} [includeHeaderValidations] - Whether to include HTTP response header validations (defaults to includeValidation)
 * @property {string|null} [pageOrigin=undefined] - Page origin or URL for validation context (e.g., origin trial validation); pass null to disable document.location fallback
 * @property {string|null} [pageUrl=undefined] - Full document URL for relative URL resolution (takes precedence over pageOrigin for Link/Speculation-Rules headers)
 * @property {HeadersInput|null} [headers=undefined] - Optional HTTP response headers for the HTML document
 */

/**
 * Analyze the head element and return element weights, validation warnings, and custom validations.
 *
 * @param {any} headNode - The head element to analyze
 * @param {AdapterInterface} adapter - Adapter for element operations
 * @param {AnalyzeHeadOptions} [options={}] - Analysis options
 * @returns {AnalysisResult} Analysis results
 *
 * @example
 * const adapter = new BrowserAdapter();
 * const results = analyzeHead(head, adapter);
 *
 * console.log(`Found ${results.weights.length} elements`);
 * console.log(`${results.validationWarnings.length} document warnings`);
 */
export function analyzeHead(headNode, adapter, options = {}) {
  const {
    includeValidation = true,
    includeCustomValidations = true,
    includeHeaderValidations = includeValidation,
    pageOrigin = undefined,
    pageUrl = undefined,
    headers = undefined,
  } = options;

  const effectivePageUrl = resolveEffectivePageUrl(pageUrl, pageOrigin);

  // Pass 1: Compute weights for all elements
  const weights = rules.getHeadWeights(headNode, adapter);

  // Pass 2: Get document-level validation warnings
  const validationWarnings = includeValidation ? getValidationWarnings(headNode, adapter) : [];

  // Pass 3: Get element-level custom validations
  const customValidations = includeCustomValidations ? getElementValidations(headNode, adapter, effectivePageUrl) : [];

  // Pass 4: Validate HTTP response headers and cross-boundary (<head> <-> HTTP header) intersections
  /** @type {Array<HeaderValidation>} */
  let headerValidations = [];
  /** @type {import('./lib/headers.js').NormalizedHeaders | undefined} */
  let responseHeaders;
  if (includeHeaderValidations && headers) {
    const headerResult = validateHeaders(headers, headNode, adapter, {
      pageOrigin: effectivePageUrl,
      pageUrl: effectivePageUrl,
    });
    headerValidations = headerResult.headerValidations;
    if (headerResult.normalizedHeaders && Object.keys(headerResult.normalizedHeaders).length > 0) {
      responseHeaders = headerResult.normalizedHeaders;
    }

    if (includeCustomValidations && headerResult.crossValidations.length > 0) {
      for (const cross of headerResult.crossValidations) {
        const existing = customValidations.find((v) => v.element === cross.element);
        if (existing) {
          existing.warnings.push(...cross.warnings);
          const mergedIds = new Set([
            ...(existing.ruleIds || (existing.ruleId ? [existing.ruleId] : [])),
            ...(cross.ruleIds || (cross.ruleId ? [cross.ruleId] : [])),
          ]);
          if (mergedIds.size > 1) {
            existing.ruleIds = Array.from(mergedIds);
          } else if (!existing.ruleId && cross.ruleId) {
            existing.ruleId = cross.ruleId;
          }
          if (cross.payload) {
            existing.payload = { ...(existing.payload || {}), ...cross.payload };
          }
        } else {
          customValidations.push(cross);
        }
      }
    }
  }

  return {
    weights,
    validationWarnings,
    customValidations,
    headerValidations,
    ...(responseHeaders ? { responseHeaders } : {}),
    headElement: headNode,
  };
}

/**
 * Get custom validations for all elements in head
 *
 * @param {any} headNode - The <head> element
 * @param {AdapterInterface} adapter - HTMLAdapter implementation
 * @param {string|null} [pageOrigin=undefined] - Page origin for validation
 * @returns {Array<CustomValidation>}
 * @private
 */
function getElementValidations(headNode, adapter, pageOrigin = undefined) {
  /** @type {Array<CustomValidation>} */
  const customValidations = [];
  const children = adapter.getChildren(headNode);

  for (const element of children) {
    const validation = getCustomValidations(element, adapter, headNode, pageOrigin);

    if (validation && validation.warnings && validation.warnings.length > 0) {
      customValidations.push({
        ruleId: validation.ruleId,
        ...(validation.ruleIds ? { ruleIds: validation.ruleIds } : {}),
        element,
        warnings: validation.warnings,
        payload: validation.payload,
      });
    }
  }

  return customValidations;
}

/**
 * Get weight category name from weight value
 *
 * @param {number} weight - Weight value (0-10)
 * @returns {string} Category name
 *
 * @example
 * getWeightCategory(10); // 'META'
 * getWeightCategory(9);  // 'TITLE'
 * getWeightCategory(0);  // 'OTHER'
 */
export function getWeightCategory(weight) {
  // Find the category that matches this weight
  for (const [category, value] of Object.entries(rules.ElementWeights)) {
    if (value === weight) {
      return category;
    }
  }
  return "UNKNOWN";
}

/**
 * Check if elements are in optimal order
 *
 * @param {Array<WeightInfo>} weights - Weight information array
 * @returns {Array<OrderingViolation>} Array of ordering violations
 *
 * @example
 * const weights = analyzeHead(head, adapter).weights;
 * const violations = checkOrdering(weights);
 * console.log(`${violations.length} ordering issues found`);
 */
export function checkOrdering(weights) {
  /** @type {Array<OrderingViolation>} */
  const violations = [];

  for (let i = 0; i < weights.length - 1; i++) {
    const current = weights[i];
    const next = weights[i + 1];

    if (current.weight < next.weight) {
      const currentCategory = getWeightCategory(current.weight);
      const nextCategory = getWeightCategory(next.weight);

      violations.push({
        index: i + 1,
        currentElement: current.element,
        nextElement: next.element,
        currentWeight: current.weight,
        nextWeight: next.weight,
        currentCategory,
        nextCategory,
        message: `${nextCategory} element should come before ${currentCategory} element`,
      });
    }
  }

  return violations;
}

/**
 * Analyze and return both weights and ordering violations
 * Convenience function that combines analyzeHead() and checkOrdering()
 *
 * @param {any} headNode - The <head> element
 * @param {AdapterInterface} adapter - HTMLAdapter implementation
 * @param {AnalyzeHeadOptions} [options={}] - Analysis options
 * @returns {AnalysisResultWithOrdering} Combined analysis with weights, violations, and validations
 *
 * @example
 * const analysis = analyzeHeadWithOrdering(head, adapter);
 * console.log(`${analysis.orderingViolations.length} ordering issues`);
 */
export function analyzeHeadWithOrdering(headNode, adapter, options = {}) {
  const result = analyzeHead(headNode, adapter, options);
  const orderingViolations = checkOrdering(result.weights);

  return {
    ...result,
    orderingViolations,
  };
}
