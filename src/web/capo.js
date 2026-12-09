import { analyzeHead } from "../index.js";
import { BrowserAdapter } from "../adapters/browser.js";
import { IO } from "../lib/io.js";
import { Options } from "../lib/options.js";

const FORCED_OPTIONS = {
  preferredAssessmentMode: Options.AssessmentMode.DYNAMIC,
};

/**
 * Interface for the capo.js web client.
 *
 * For configuration options see:
 * https://rviscomi.github.io/capo.js/user/config/
 *
 * @param {string} input HTML string
 * @param {any} output Mock console implementation
 * @param {import("../lib/options.js").OptionsInit & { pageOrigin?: string | null, pageUrl?: string | null, headers?: import("../lib/headers.js").HeadersInput | null }} [userOptions={}] Capo options
 */
export function run(input, output, userOptions = {}) {
  const pageOrigin = userOptions.pageOrigin || null;
  const pageUrl = userOptions.pageUrl || pageOrigin;
  const headers = userOptions.headers || null;
  userOptions = Object.assign({}, userOptions, FORCED_OPTIONS);

  const options = new Options(userOptions);
  const io = new IO(null, options, output);
  io.initFromHTML(input);

  const headElement = io.getHead();
  const adapter = new BrowserAdapter();
  const result = analyzeHead(headElement, adapter, {
    includeValidation: options.isValidationEnabled(),
    includeCustomValidations: options.isValidationEnabled(),
    includeHeaderValidations: options.isValidationEnabled(),
    pageOrigin,
    pageUrl,
    headers,
  });

  io.logAnalysis(result);
}
