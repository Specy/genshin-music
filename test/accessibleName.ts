/**
 * The accessible name of a control as a screen reader announces it, for the cases the App's menus
 * have (the accname rules, cut down): its aria-label when it has one, else the words it holds,
 * leaving out what is aria-hidden, and a list inside it by the option it shows.
 */
export function accessibleName(element: Element): string {
    const label = element.getAttribute('aria-label')
    if (label !== null && label.trim() !== '') return label.trim()
    return wordsOf(element).replace(/\s+/g, ' ').trim()
}

function wordsOf(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
    if (!(node instanceof Element)) return ''
    if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')) return ''
    const label = node.getAttribute('aria-label')
    if (label !== null && label.trim() !== '') return ` ${label} `
    if (node instanceof HTMLSelectElement) return ` ${node.selectedOptions[0]?.textContent ?? ''} `
    // The App's select (AppSelect): the option it shows.
    if (node.getAttribute('role') === 'combobox') {
        return ` ${node.querySelector('.app-select-value')?.textContent ?? ''} `
    }
    return [...node.childNodes].map(wordsOf).join(' ')
}
