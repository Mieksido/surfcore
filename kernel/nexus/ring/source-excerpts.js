// Keep prompt formatting separate from the source spans the model can cite.
// The spans stay within one judgment and are not serialized into model requests.
const spans = new WeakMap();
const omission = '\n[中段省略，信息节点保留原文]\n';

export function contextObservation(record, limit) {
  if (record.text.length <= limit) return record;
  const available = limit - omission.length;
  const headLength = Math.floor(available * 0.6);
  const parts = [record.text.slice(0, headLength), record.text.slice(-(available - headLength))];
  const clipped = {...record, text: parts.join(omission)};
  spans.set(clipped, parts);
  return clipped;
}

// Recognition quotes remain separate spans. A model may cite an excerpt, never a join or a tag.
export function attachRecognition(record, result) {
  const parts = spans.get(record) ?? [record.text];
  spans.set(record, [...parts, ...result.facts].filter(Boolean));
  record.识别结果 = {state:result.state, facts:result.facts, tags:result.tags,
    media:result.media.map(({kind,state}) => ({kind,state}))};
}

export function hasSourceQuote(record, quote) {
  if (typeof quote !== 'string' || !quote.trim() || typeof record?.text !== 'string') return false;
  const parts = spans.get(record);
  return parts ? parts.some(part => part.includes(quote)) : record.text.includes(quote);
}

export function sourceExcerpts(record) {
  const parts = spans.get(record);
  return parts ? [...parts] : record.text;
}
