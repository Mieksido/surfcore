import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStickerBook, STICKER_EMOTIONS } from '../kernel/sticker/index.js';
import { EMOTION_LABELS } from '../kernel/sticker/semantics.js';

test('STICKER_EMOTIONS stays frozen and matches semantics EMOTION_LABELS', () => {
  assert.equal(Object.isFrozen(STICKER_EMOTIONS), true);
  assert.deepEqual(STICKER_EMOTIONS, EMOTION_LABELS);
});

test('createStickerBook preserves and picks all emotions defined in semantics', () => {
  const book = createStickerBook();
  for (const label of ['傲娇', '害羞', '难过', '生气', '馋饿', '害怕']) {
    const added = book.add({ id: `s_${label}`, emotion: label });
    assert.equal(added.emotion, label);
    const picked = book.pick({ emotion: label });
    assert.ok(picked.length >= 1);
    assert.equal(picked[0].id, `s_${label}`);
  }
  const byText = book.pick({ text: '好难过啊破防了' });
  assert.equal(byText[0]?.id, 's_难过');

  const fallback = book.add({ id: 's_unknown', emotion: '不存在的情绪' });
  assert.equal(fallback.emotion, '平淡');
});
