/** Plain text to the clipboard: the browser's own way, else a hidden text box (an older iPhone). Answers whether it is there. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const box = document.createElement('textarea')
      box.value = text
      box.setAttribute('readonly', '')
      box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
      document.body.appendChild(box)
      box.select()
      box.setSelectionRange(0, text.length)
      const done = document.execCommand('copy')
      box.remove()
      return done
    } catch { return false }
  }
}
