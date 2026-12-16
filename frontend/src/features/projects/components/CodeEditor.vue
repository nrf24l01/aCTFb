<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

// CodeMirror 6 is loaded lazily with the workspace route; the component keeps
// one editor instance per mount and emits plain text updates.
const props = defineProps<{ modelValue: string; path: string; readOnly?: boolean }>()
const emit = defineEmits<{ 'update:model-value': [value: string] }>()

const host = ref<HTMLDivElement | null>(null)

type EditorBundle = {
  view: import('@codemirror/view').EditorView
  setDoc: (text: string) => void
  getText: () => string
}

let bundle: EditorBundle | null = null

async function languageExtensionFor(path: string): Promise<import('@codemirror/language').StreamLanguage<unknown> | null> {
  // Language support loads on demand from individual mode modules; plain text
  // stays the safe fallback for unknown extensions.
  const { StreamLanguage } = await import('@codemirror/language')
  const lower = path.toLowerCase()
  if (lower.endsWith('.py')) {
    const mod = await import('@codemirror/legacy-modes/mode/python')
    return StreamLanguage.define(mod.python)
  }
  if (lower.endsWith('.go')) {
    const mod = await import('@codemirror/legacy-modes/mode/go')
    return StreamLanguage.define(mod.go)
  }
  if (lower.endsWith('.sh') || lower.endsWith('dockerfile')) {
    const mod = await import('@codemirror/legacy-modes/mode/shell')
    return StreamLanguage.define(mod.shell)
  }
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
    const mod = await import('@codemirror/legacy-modes/mode/yaml')
    return StreamLanguage.define(mod.yaml)
  }
  if (lower.endsWith('.json')) {
    const mod = await import('@codemirror/legacy-modes/mode/javascript')
    return StreamLanguage.define(mod.json)
  }
  if (lower.endsWith('.c') || lower.endsWith('.h') || lower.endsWith('.cpp')) {
    const mod = await import('@codemirror/legacy-modes/mode/clike')
    return StreamLanguage.define(mod.c)
  }
  if (lower.endsWith('.js') || lower.endsWith('.ts')) {
    const mod = await import('@codemirror/legacy-modes/mode/javascript')
    return StreamLanguage.define(mod.javascript)
  }
  return null
}

onMounted(async () => {
  if (!host.value) return
  const [{ EditorView }, { basicSetup }] = await Promise.all([
    import('@codemirror/view'),
    import('codemirror'),
  ])
  const language = await languageExtensionFor(props.path)
  const { EditorView: View } = await import('@codemirror/view')
  const updateListener = View.updateListener.of((update) => {
    if (update.docChanged) {
      emit('update:model-value', update.state.doc.toString())
    }
  })
  bundle = {
    view: new EditorView({
      doc: props.modelValue,
      extensions: [basicSetup, ...(language ? [language] : []), updateListener, EditorView.editable.of(!props.readOnly)],
      parent: host.value,
    }),
    setDoc: (text: string) => {
      if (!bundle) return
      const view = bundle.view
      const current = view.state.doc.toString()
      if (current === text) return
      view.dispatch({ changes: { from: 0, to: current.length, insert: text } })
    },
    getText: () => (bundle ? bundle.view.state.doc.toString() : ''),
  }
})

watch(
  () => props.modelValue,
  (text) => {
    if (bundle && bundle.getText() !== text) bundle.setDoc(text)
  },
)

onBeforeUnmount(() => {
  bundle?.view.destroy()
  bundle = null
})
</script>

<template>
  <div
    ref="host"
    class="min-h-64 overflow-auto rounded-md border border-border bg-background text-sm"
    data-testid="code-editor"
  ></div>
</template>
