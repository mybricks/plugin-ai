import { useSyncExternalStore } from 'react'

export type WorkspaceTools = {
  source: 'indexeddb' | 'file'
  isImporting: boolean
  isClearing: boolean
  replayRunning: boolean
  transferToFile: () => void
  importProject: () => void
  importRxAI: () => void
  importReplay: () => void
  clear: () => void
}

type WorkspaceToolsStore = {
  getSnapshot: () => WorkspaceTools | null
  subscribe: (listener: () => void) => () => void
  update: (tools: WorkspaceTools) => void
}

export function createWorkspaceToolsStore(): WorkspaceToolsStore {
  let current: WorkspaceTools | null = null
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    update: (tools) => { current = tools; listeners.forEach((listener) => listener()) },
  }
}

function WorkspaceToolsPanel({ store }: { store: WorkspaceToolsStore }) {
  const tools = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  if (!tools) return null

  return (
    <div className="workspace-tools">
      <p className="workspace-tools-source">当前保存位置：{tools.source === 'file' ? '本地 .ui' : 'IndexedDB'}</p>
      <section>
        <h3>工作区文件</h3>
        <button type="button" onClick={tools.transferToFile}>转存 .ui</button>
        <button type="button" disabled={tools.isImporting} onClick={tools.importProject}>
          {tools.isImporting ? '导入中…' : '导入 .ui / JSON'}
        </button>
        <button type="button" disabled={tools.isClearing} onClick={tools.clear}>
          {tools.isClearing ? '清空中…' : '清空工作区'}
        </button>
      </section>
      <section>
        <h3>对话</h3>
        <button type="button" onClick={tools.importRxAI}>导入 .rxai 对话</button>
      </section>
      <section>
        <h3>问题排查</h3>
        <button type="button" disabled={tools.replayRunning} onClick={tools.importReplay}>复现 .rxai</button>
      </section>
    </div>
  )
}

/** Register a custom editor without rebuilding the designer configuration on state changes. */
export function createWorkspaceEditView(store: WorkspaceToolsStore) {
  return {
    editorAppender(editConfig: { type?: string }) {
      if (editConfig.type === 'showcaseWorkspaceTools') return <WorkspaceToolsPanel store={store} />
    },
    items(_props: unknown, category: { title?: string; items?: unknown[] }) {
      category.title = ''
      category.items = [{ items: [{
        title: '工作区工具',
        type: 'showcaseWorkspaceTools',
        value: { get() {}, set() {} },
      }] }]
    },
  }
}
