import AppException from '#exceptions/app_exception'

/**
 * What a rule refuses with: the AppException's code (or its message when it
 * has none), or undefined when it passes. Any other error is a bug in the
 * rule, not a refusal, so it is thrown again and the test fails.
 */
export function refusalOf(run: () => unknown) {
  try {
    run()
  } catch (error) {
    if (!(error instanceof AppException)) throw error
    return error.code ?? error.message
  }
}
