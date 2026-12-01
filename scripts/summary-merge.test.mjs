import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConversationWindow } from '../kernel/conversation/index.js';
import { mergeSummary } from '../kernel/conversation/summary.js';

test('mergeSummary avoids duplicating previous summary when addition already contains it', () => {
  const previous = '用户叫小明，喜欢猫，昨天在画一幅海景画。';
  const addition = `${previous}今天他把灯塔移到了右边，约好周末继续聊。`;
  const merged = mergeSummary(previous, addition, { maxChars: 120 });

  assert.equal(merged, addition);
  assert.equal(merged.indexOf(previous), merged.lastIndexOf(previous));
});

test('mergeSummary keeps new facts in old-before-new order when combined length exceeds maxChars', () => {
  const previous = '旧'.repeat(70) + '最近旧事';
  const addition = '新事实：约好明天见面。';
  const merged = mergeSummary(previous, addition, { maxChars: 80 });

  assert.ok(merged.length <= 80);
  assert.ok(merged.endsWith(addition), 'new summary should be preserved at the end');
  assert.ok(merged.includes('最近旧事'), 'available room before new summary should hold old facts');
  assert.ok(merged.indexOf('最近旧事') < merged.indexOf(addition), 'old facts should precede new facts');
});

test('conversation applySummary does not freeze when stored summary is already at cap', () => {
  const win = createConversationWindow({ maxTurns: 1, maxChars: 600 });
  win.append({ channel: 'c1', role: 'user', text: 'turn-1' });
  win.append({ channel: 'c1', role: 'user', text: 'turn-2' });
  win.applySummary('c1', { text: '旧'.repeat(80), count: 1, maxChars: 80 });

  win.append({ channel: 'c1', role: 'user', text: 'turn-3' });
  win.applySummary('c1', { text: '新事实：周日去海边', count: 1, maxChars: 80 });

  assert.equal(win.pendingOf('c1').length, 0);
  assert.ok(win.summaryOf('c1').includes('新事实：周日去海边'));
});

test('mergeSummary does not split surrogate pairs at maxChars boundary', () => {
  const emptyOld = mergeSummary('', `${'x'.repeat(79)}🐋tail`, { maxChars: 80 });
  assert.ok(emptyOld.length <= 80);
  assert.equal(emptyOld.isWellFormed(), true, 'empty previous path should not leave lone surrogate');
  assert.equal(emptyOld, 'x'.repeat(79));

  const containsOld = mergeSummary('旧事', `旧事${'x'.repeat(77)}🐋tail`, { maxChars: 80 });
  assert.ok(containsOld.length <= 80);
  assert.equal(containsOld.isWellFormed(), true, 'addition-includes-previous path should not leave lone surrogate');
  assert.equal(containsOld, `旧事${'x'.repeat(77)}`);

  const overflowMerge = mergeSummary('a'.repeat(80), `${'x'.repeat(79)}🐋tail`, { maxChars: 80 });
  assert.ok(overflowMerge.length <= 80);
  assert.equal(overflowMerge.isWellFormed(), true, 'overflow merge path should not leave lone surrogate');
  assert.equal(overflowMerge, 'x'.repeat(79));
});

test('mergeSummary keeps truncated addition when addition alone exceeds maxChars', () => {
  const merged = mergeSummary('旧摘要内容', '新'.repeat(100), { maxChars: 80 });
  assert.ok(merged.length <= 80);
  assert.equal(merged.isWellFormed(), true);
  assert.equal(merged, '新'.repeat(80));
});
