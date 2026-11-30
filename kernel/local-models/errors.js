/** 内核内部模型工具；错误命名由能力所有者提供。 */
export const localPackageFailure = spec => (code, message, hint, retryable = false) => ({ ok: false, error: { code: spec.domain + '.' + code, message, hint, retryable } });
