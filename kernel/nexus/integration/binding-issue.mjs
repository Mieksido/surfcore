const bindingIssues = new Map([
  ['nexus.kernel.stopped', {message:'内核未启动',hint:'在内核页点击启动，再查看当前人格的行为环。'}],
  ['nexus.kernel.memory-unavailable', {message:'内核记忆未就绪',hint:'在内核页查看记忆启动结果，处理后重试启动。'}],
  ['nexus.card.missing', {message:'缺少人格核心，请在自主意识内注入人格',hint:'注入完成后返回内核页启动。'}],
  ['nexus.card.unreadable', {message:'无法校验当前人格卡',hint:'请核对或恢复该人格的本机存档。'}],
  ['nexus.persona.unavailable', {message:'尚未取得当前人格卡',hint:'请在宿主选择人格，并核对其标识和人格卡正文。'}],
  ['nexus.memory.scope.unknown', {message:'记忆读取范围未知',hint:'请在宿主核对当前人格的会话范围和读取身份。'}],
  ['nexus.memory.permission.unknown', {message:'记忆的云端使用权限未知',hint:'请在宿主核对哪些记忆可交给当前人格的云会话。'}],
  ['nexus.model.route.unknown', {message:'模型运行位置未知',hint:'请在大脑中核对该会话的模型分配。'}],
  ['nexus.session.unbound', {message:'人格会话尚未连接',hint:'请在宿主连接当前人格会话，再刷新状态。'}],
  ['nexus.grant.missing', {message:'自主意识缺少运行授权',hint:'点击「授权自主意识运行」，在本机窗口确认一次。'}],
  ['nexus.grant.unreadable', {message:'宿主暂时读不到人格授权',hint:'请检查本机授权文件的读取权限，宿主会重新读取。'}],
  ['nexus.grant.invalid', {message:'人格授权文件格式有误',hint:'请按人格授权示例核对必填项，并使用 256000 字节以内的 UTF-8 JSON 普通文件。'}],
  ['nexus.grant.expired', {message:'人格授权已到期',hint:'需要继续运行时，请主人核对授权内容并续期，然后刷新。'}],
  ['nexus.grant.model-unavailable', {message:'获准的云模型暂不可用',hint:'请在宿主检查供应商、模型和凭据。宿主会重新核对这条授权。'}],
  ['nexus.binding.unavailable', {message:'宿主授权状态不可用',hint:'检查宿主授权服务后刷新行为环。'}],
]);

export function bindingIssue(code) {
  const issue = bindingIssues.get(code);
  return issue ? {code, ...issue, retryable:true} : null;
}

export function bindingError(code) {
  return Object.assign(new Error(bindingIssues.get(code).message), {code});
}
