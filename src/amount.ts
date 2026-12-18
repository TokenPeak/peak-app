// USDT 金额：输入保持字符串，换算成整数“分”（bigint，2 位小数）后再比较，不用浮点数。

/** 输入过程中允许的形态：最多 7 位整数、2 位小数，可为空或以小数点结尾。 */
export function isAmountDraft(text: string) {
  return /^\d{0,7}(\.\d{0,2})?$/.test(text)
}

/** 完整金额转为分；不是有效金额时返回 null。 */
export function toCents(text: string): bigint | null {
  const match = /^(\d{1,7})(?:\.(\d{0,2}))?$/.exec(text)
  if (!match) return null
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'))
}

/** 分转为两位小数展示，例如 10000n → "100.00"。 */
export function formatCents(cents: bigint) {
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`
}
