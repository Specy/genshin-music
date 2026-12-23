import {flushSync} from 'svelte'

/**
 * Driving the App's select (AppSelect) the way a person does: a press opens its list, a press on
 * an option picks it. Its options are drawn only while the list is open, so reading them opens it
 * and closes it again.
 */

/** The App's selects inside `root`, in document order. */
export function appSelects(root: ParentNode): HTMLButtonElement[] {
    return [...root.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')]
}

/** What the select shows: the picked option's words, or its placeholder. */
export function shownValue(select: Element): string {
    return select.querySelector('.app-select-value')?.textContent?.trim() ?? ''
}

function listOf(select: Element): HTMLElement {
    const id = select.getAttribute('aria-controls')
    const list = id === null ? null : document.getElementById(id)
    if (list === null) throw new Error('the select has no list')
    return list
}

function press(element: Element) {
    element.dispatchEvent(new MouseEvent('click', {bubbles: true}))
    flushSync()
}

export function openSelect(select: Element) {
    if (select.getAttribute('aria-expanded') !== 'true') press(select)
}

export function closeSelect(select: Element) {
    if (select.getAttribute('aria-expanded') === 'true') press(select)
}

/** The options' values (as their `data-value`, a string), opening the list to read them. */
export function optionValues(select: Element): string[] {
    const wasOpen = select.getAttribute('aria-expanded') === 'true'
    openSelect(select)
    const values = [...listOf(select).querySelectorAll<HTMLElement>('[role="option"]')]
        .map(option => option.dataset.value ?? '')
    if (!wasOpen) closeSelect(select)
    return values
}

/** The value of the picked option, as its `data-value`; null where none is picked. */
export function pickedValue(select: Element): string | null {
    const wasOpen = select.getAttribute('aria-expanded') === 'true'
    openSelect(select)
    const picked = listOf(select).querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
    const value = picked?.dataset.value ?? null
    if (!wasOpen) closeSelect(select)
    return value
}

/** Opens the select and presses the option whose value is `value`. */
export function pick(select: Element, value: string) {
    openSelect(select)
    const option = [...listOf(select).querySelectorAll<HTMLElement>('[role="option"]')]
        .find(candidate => candidate.dataset.value === value)
    if (option === undefined) throw new Error(`the select offers no ${value}`)
    press(option)
}

/** The first select inside `root` that offers `value`. */
export function selectOffering(root: ParentNode, value: string): HTMLButtonElement | undefined {
    return appSelects(root).find(select => optionValues(select).includes(value))
}
