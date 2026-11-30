/** 包小适配器的加载约定；不定义新运输协议，也不执行包代码。 */
export function validExtensionEntry(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(k => ['schema','factory','nativeEntries'].includes(k))
    && (!Object.hasOwn(value,'nativeEntries') || (Array.isArray(value.nativeEntries)
      && value.nativeEntries.every(id => typeof id === 'string' && /^[a-z][a-z0-9._-]{0,95}$/.test(id))
      && new Set(value.nativeEntries).size === value.nativeEntries.length)) && value.schema === 'surfcore.extension-entry/1'
    && value.factory === 'createExtension';
}
