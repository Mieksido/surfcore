/** 生图包契约保持兼容；共用工具不决定能力语义。 */
export const imageModelSpec = Object.freeze({ domain: 'image', label: '生图', modelPrefix: 'imi_', operationPrefix: 'imop_', manifestFile: 'image-model.json', format: 'surfcore-image-model', endpointField: 'imagePath', envPrefix: 'SURFCORE_IMAGE', required: {}, healthIdentity: {}, connectionFields: { protocol: 'images', taskBase: '' } });
