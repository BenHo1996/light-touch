export const CLIPBOARD_LIMIT = 4096;
export function newerClipboardRevision(current, next) {
  if (typeof next !== 'string' || !/^\d{1,10}$/.test(next) || Number(next) > 4294967295) return false;
  if (!current) return true;
  const difference = (Number(next) - Number(current) + 4294967296) % 4294967296;
  return difference > 0 && difference < 2147483648;
}
export function validClipboardText(text) {
  return typeof text === 'string' && text.length > 0 && text.length <= CLIPBOARD_LIMIT && text.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text);
}
