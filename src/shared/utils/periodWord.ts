/** How far back, in the same words on every page: "7 days", "30 days", "90 days", "1 year". */
export const periodWord = (days: number): string => {
  if (days === 1) return 'Today'
  if (days % 365 === 0) return days === 365 ? '1 year' : `${days / 365} years`
  return `${days} days`
}
