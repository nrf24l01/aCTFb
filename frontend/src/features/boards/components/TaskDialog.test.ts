import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import TaskDialog from '@/features/boards/components/TaskDialog.vue'

/**
 * The dialog is chrome around the real reader. These tests use a stub reader so
 * they assert only overlay behaviour: the dialog contract, the single
 * close/submit wiring and the exposed draft state the module guard reads.
 * The discard confirmation itself belongs to the route-level guard.
 */
const ReaderStub = defineComponent({
  props: ['taskUuid', 'variant'],
  emits: ['submitted'],
  setup(_props, { expose }) {
    const dirty = ref(false)
    expose({ dirty })
    return { dirty }
  },
  template: `
    <div data-test="reader" :data-variant="variant" :data-task-uuid="taskUuid">
      <button data-test="make-dirty" @click="dirty = true">Type</button>
      <button data-test="submit" @click="$emit('submitted')">Submit</button>
    </div>
  `,
})

function mountDialog() {
  return mount(TaskDialog, {
    props: { boardUuid: 'board-1', moduleUuid: 'module-1', taskUuid: 'task-1' },
    attachTo: document.body,
    global: { stubs: { TaskPage: ReaderStub } },
  })
}

function query<T extends Element>(selector: string): T {
  const element = document.body.querySelector<T>(selector)
  if (!element) throw new Error(`missing element: ${selector}`)
  return element
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('TaskDialog', () => {
  it('renders the shared reader inside an accessible dialog', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const dialog = query('[data-slot="dialog-content"]')
    expect(dialog.getAttribute('role')).toBe('dialog')
    const reader = query('[data-test="reader"]')
    expect(reader.getAttribute('data-variant')).toBe('dialog')
    expect(reader.getAttribute('data-task-uuid')).toBe('task-1')
    // The close control is dialog chrome, so it survives loading and errors.
    expect(query('[aria-label="Close task"]')).toBeTruthy()
    wrapper.unmount()
  })

  it('asking to close simply reports the request; the route guard decides', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    query<HTMLButtonElement>('[aria-label="Close task"]').click()
    await flushPromises()

    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('Escape requests exactly one close, not one per Reka event', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(escape)
    await flushPromises()
    await flushPromises()

    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('a real pointer-down outside requests exactly one close', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    // Reka's DismissableLayer emits `pointerDownOutside` and then `dismiss`.
    // Handling both paths would emit two close requests, and each becomes a
    // `router.back()` in the workspace, skipping a history entry.
    const outside = document.createElement('div')
    document.body.appendChild(outside)
    const pointerDown = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.assign(pointerDown, { button: 0, ctrlKey: false })
    outside.dispatchEvent(pointerDown)
    await flushPromises()
    await flushPromises()

    expect(wrapper.emitted('close')).toHaveLength(1)
    outside.remove()
    wrapper.unmount()
  })

  it('exposes the reader draft state so the module guard can protect it', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const exposed = wrapper.vm as unknown as { isDirty: () => boolean; dirty: boolean }
    expect(exposed.isDirty()).toBe(false)
    expect(exposed.dirty).toBe(false)

    query<HTMLButtonElement>('[data-test="make-dirty"]').click()
    await flushPromises()

    expect(exposed.isDirty()).toBe(true)
    expect(exposed.dirty).toBe(true)
    wrapper.unmount()
  })

  it('keeps dialog box geometry on an unscoped hook, because the primitive teleports', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const content = query('[data-slot="dialog-content"]')
    // The shared primitive has a Teleport fragment root, so Vue never stamps the
    // parent scope id on the teleported element: a `scoped` .task-dialog rule
    // cannot ever match (this is the actual 448px regression cause).
    const scopeAttributes = [...content.attributes].filter((attribute) => attribute.name.startsWith('data-v-'))
    expect(scopeAttributes).toEqual([])
    // The hook class is still forwarded, and the primitive's own cap is what
    // would otherwise win at >=640px.
    expect(content.classList.contains('task-dialog')).toBe(true)
    expect(content.classList.contains('sm:max-w-md')).toBe(true)
    wrapper.unmount()
  })

  it('declares the 680-800px desktop box and the full-screen phone sheet', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/features/boards/components/TaskDialog.vue'), 'utf8')
    const unscoped = source.slice(source.indexOf('<style>'), source.indexOf('<style scoped>'))
    const scoped = source.slice(source.indexOf('<style scoped>'))

    // Unlayered rules beat the primitive's @layer utilities (w-full/sm:max-w-md/p-6).
    // 0-2-0 so it wins over `.sm\:max-w-md` regardless of stylesheet order.
    expect(unscoped).toContain('.task-dialog.task-dialog {')
    expect(unscoped).toContain('width: min(760px, calc(100dvw - 2rem))')
    expect(unscoped).toContain('max-width: none')
    expect(unscoped).toContain('max-height: min(85dvh, 900px)')
    expect(unscoped).toContain('padding: 0')
    expect(unscoped).toContain('display: flex')
    // Phone: full-screen sheet, transform neutralised, safe-area padding.
    expect(unscoped).toMatch(/@media \(max-width: 639px\)[\s\S]*width: 100dvw;[\s\S]*height: 100dvh;[\s\S]*transform: none;[\s\S]*env\(safe-area-inset-bottom\)/)
    // 760px sits inside the 680-800px requirement and is narrower than 85dvh/900.
    expect(760).toBeGreaterThanOrEqual(680)
    expect(760).toBeLessThanOrEqual(800)
    // The close control is a real element of this template, so scoped is correct there.
    expect(scoped).toContain('.task-dialog__close {')
    expect(scoped).not.toContain('.task-dialog.task-dialog')
  })

  it('forwards the canonical submit event to the workspace', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    query<HTMLButtonElement>('[data-test="submit"]').click()
    await flushPromises()

    expect(wrapper.emitted('submitted')).toHaveLength(1)
    wrapper.unmount()
  })
})