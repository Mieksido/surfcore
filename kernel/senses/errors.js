/** 公共失败形状；内容归感官，不进入传输协议。 */
export const failSense = (code, message, hint, retryable = false) => ({ ok: false, error: { code: 'senses.' + code, message, hint, retryable } });
